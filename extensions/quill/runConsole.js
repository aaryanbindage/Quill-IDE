// The Run console: runs a program in a terminal tab of its own and prints what IntelliJ IDEA
// prints: the command line, the program's output (errors in red), and the exit code.
const vscode = require('vscode');
const cp = require('child_process');
const os = require('os');
const { StringDecoder } = require('string_decoder');

const consoles = new Map(); // tab name -> console

function setRunning() {
	const running = [...consoles.values()].some(c => c.child);
	vscode.commands.executeCommand('setContext', 'quill.running', running);
}

function displayArg(a) {
	return /[\s"'$`\\]/.test(a) ? JSON.stringify(a) : a;
}

function killTree(child) {
	if (!child || child.exitCode !== null) { return; }
	if (process.platform === 'win32') {
		cp.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
	} else {
		try { process.kill(-child.pid, 'SIGINT'); } catch { child.kill('SIGINT'); }
		// Programs that ignore Ctrl+C are stopped for good after a moment.
		setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } } }, 1500);
	}
}

function exitText(code, signal) {
	if (code !== null && code !== undefined) { return String(code); }
	const n = os.constants.signals[signal];
	return n ? `${128 + n} (interrupted by signal ${n}:${signal})` : `1 (${signal})`;
}

class RunConsole {
	constructor(name, icon) {
		this.name = name;
		this.writer = new vscode.EventEmitter();
		this.child = undefined;
		this.input = '';
		this.pending = undefined;
		this.opened = false;
		const pty = {
			onDidWrite: this.writer.event,
			open: () => { this.opened = true; if (this.pending) { const p = this.pending; this.pending = undefined; this.start(...p); } },
			close: () => { killTree(this.child); this.child = undefined; consoles.delete(this.name); setRunning(); },
			handleInput: data => this.onInput(data),
		};
		this.terminal = vscode.window.createTerminal({ name, pty, iconPath: new vscode.ThemeIcon(icon), isTransient: true });
	}

	write(text, color) {
		const body = text.replace(/\r?\n/g, '\r\n');
		this.writer.fire(color ? `\x1b[${color}m${body}\x1b[0m` : body);
	}

	run(command, args, cwd) {
		if (this.child) {
			const old = this.child;
			this.child = undefined;
			killTree(old);
		}
		if (this.opened) {
			this.writer.fire('\x1b[2J\x1b[3J\x1b[H');
			this.start(command, args, cwd);
		} else {
			this.pending = [command, args, cwd];
		}
		this.terminal.show(true);
	}

	start(command, args, cwd) {
		this.input = '';
		this.write([command, ...args].map(displayArg).join(' ') + '\n', '90');
		let child;
		try {
			child = cp.spawn(command, args, {
				cwd,
				detached: process.platform !== 'win32', // its own process group, so Stop reaches the program it starts
				windowsHide: true,
				env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
			});
		} catch (e) {
			this.write(`${e.message}\n`, '31');
			return;
		}
		this.child = child;
		setRunning();
		const out = new StringDecoder('utf8');
		const err = new StringDecoder('utf8');
		child.stdout.on('data', d => this.write(out.write(d)));
		child.stderr.on('data', d => this.write(err.write(d), '31'));
		child.on('error', e => this.write(`${e.message}\n`, '31'));
		child.on('close', (code, signal) => {
			this.write(out.end());
			this.write(err.end(), '31');
			if (this.child === child) {
				this.child = undefined;
				setRunning();
			}
			this.write(`\nProcess finished with exit code ${exitText(code, signal)}\n`);
		});
	}

	// The program reads whole lines; type-ahead is echoed in green, as in IDEA.
	onInput(data) {
		if (!this.child) { return; }
		for (const ch of data) {
			if (ch === '\r') {
				this.writer.fire('\r\n');
				this.child.stdin.write(this.input + '\n');
				this.input = '';
			} else if (ch === '\x7f' || ch === '\b') {
				if (this.input) { this.input = this.input.slice(0, -1); this.writer.fire('\b \b'); }
			} else if (ch === '\x03') {
				stop();
				return;
			} else if (ch === '\x04') {
				this.child.stdin.end();
			} else if (ch >= ' ') {
				this.input += ch;
				this.write(ch, '32');
			}
		}
	}
}

function run(name, icon, command, args, cwd) {
	let c = consoles.get(name);
	if (!c) {
		c = new RunConsole(name, icon);
		consoles.set(name, c);
	}
	c.run(command, args, cwd);
}

function stop() {
	for (const c of consoles.values()) {
		if (c.child) { killTree(c.child); }
	}
}

function dispose() {
	stop();
}

module.exports = { run, stop, dispose };
