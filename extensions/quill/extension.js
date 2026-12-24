const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { startLanguageServer } = require('./client');

const cp = require('child_process');

let pythonCache;

// The interpreter that runs the compiler and language server. Honours the quill.python
// setting; otherwise tries python3, python and (Windows) py -3 and keeps the first that works.
// -B stops Python writing __pycache__ next to the bundled compiler: inside the macOS app
// that would break the code signature, and macOS then asks for the keychain password
// on every launch.
function detectPython() {
	const configured = vscode.workspace.getConfiguration('quill').get('python');
	if (configured) { return { cmd: configured, args: ['-B'] }; }
	if (pythonCache) { return pythonCache; }
	const candidates = process.platform === 'win32'
		? [['py', '-3'], ['python'], ['python3']]
		: [['python3'], ['python']];
	for (const [cmd, ...args] of candidates) {
		const r = cp.spawnSync(cmd, [...args, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'], { timeout: 8000 });
		if (r.status === 0) { return (pythonCache = { cmd, args: [...args, '-B'] }); }
	}
	return { cmd: candidates[0][0], args: [...candidates[0].slice(1), '-B'] };
}

function compiler(context) {
	const configured = vscode.workspace.getConfiguration('quill').get('compilerPath');
	if (configured && fs.existsSync(configured)) { return configured; }
	return path.join(context.extensionPath, 'compiler', 'quill.py');
}

const runConsole = require('./runConsole');
const learn = require('./learn');

// The file to act on: the one the main toolbar passes, otherwise the active editor's.
async function resolveQuillFile(uri) {
	if (uri && uri.path) {
		const file = vscode.Uri.from(uri);
		const open = vscode.workspace.textDocuments.find(d => d.uri.toString() === file.toString());
		if (open) { await open.save(); }
		return file.fsPath;
	}
	const ed = vscode.window.activeTextEditor;
	if (!ed || ed.document.languageId !== 'quill') {
		vscode.window.showWarningMessage('Open a .ql file first.');
		return undefined;
	}
	await ed.document.save();
	return ed.document.fileName;
}

// The Quill project (folder with quill.pkg) of the active file, else of the first workspace folder.
function findProject() {
	const starts = [];
	const ed = vscode.window.activeTextEditor;
	if (ed && ed.document.uri.scheme === 'file') { starts.push(path.dirname(ed.document.fileName)); }
	for (const f of vscode.workspace.workspaceFolders || []) { starts.push(f.uri.fsPath); }
	for (const start of starts) {
		for (let dir = start; ; dir = path.dirname(dir)) {
			if (fs.existsSync(path.join(dir, 'quill.pkg'))) { return dir; }
			if (path.dirname(dir) === dir) { break; }
		}
	}
	vscode.window.showWarningMessage('Open a Quill website project first (a folder with quill.pkg). Create one with "Quill: New Website".');
	return undefined;
}

function freePort() {
	return new Promise(resolve => {
		const srv = require('net').createServer();
		srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)); });
		srv.on('error', () => resolve(8000));
	});
}

// Resolves once the preview server answers, or after about 60 seconds.
function waitForServer(port) {
	const http = require('http');
	return new Promise(resolve => {
		let tries = 0;
		const poll = () => {
			const req = http.get({ host: '127.0.0.1', port, path: '/__quill/status', timeout: 1000 }, res => { res.resume(); resolve(true); });
			req.on('error', () => (++tries > 120 ? resolve(false) : setTimeout(poll, 500)));
			req.on('timeout', () => req.destroy());
		};
		poll();
	});
}

function activate(context) {
	learn.register(context);
	// Each command gets its own tab in the Run console, named like IDEA's run tabs.
	const quill = (label, icon, sub, extra = []) => async uri => {
		const file = await resolveQuillFile(uri);
		if (!file) { return; }
		const py = detectPython();
		const name = label.replace('{0}', path.basename(file, '.ql'));
		runConsole.run(name, icon, py.cmd, [...py.args, compiler(context), sub, file, ...extra], path.dirname(file));
	};

	const py0 = detectPython();
	startLanguageServer(context, py0);

	context.subscriptions.push(
		vscode.commands.registerCommand('quill.run', quill('{0}', 'play', 'run')),
		vscode.commands.registerCommand('quill.runChecked', quill('{0} (memory check)', 'shield', 'run', ['--check'])),
		vscode.commands.registerCommand('quill.emit', quill('LLVM IR: {0}', 'file-code', 'emit')),
		vscode.commands.registerCommand('quill.hood', quill('hood: {0}', 'eye', 'hood')),
		vscode.commands.registerCommand('quill.build', async uri => {
			const file = await resolveQuillFile(uri);
			if (!file) { return; }
			const out = file.replace(/\.ql$/, process.platform === 'win32' ? '.exe' : '');
			const py = detectPython();
			runConsole.run(`Build: ${path.basename(file, '.ql')}`, 'tools', py.cmd, [...py.args, compiler(context), 'build', file, '-o', out], path.dirname(file));
		}),
		vscode.commands.registerCommand('quill.newProject', async () => {
			const name = await vscode.window.showInputBox({ prompt: 'Project name' });
			if (!name) { return; }
			const dir = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Create here' });
			if (!dir || !dir[0]) { return; }
			const py = detectPython();
			runConsole.run(`New project: ${name}`, 'new-folder', py.cmd, [...py.args, compiler(context), 'new', name], dir[0].fsPath);
		}),
		vscode.commands.registerCommand('quill.web.new', async () => {
			const name = await vscode.window.showInputBox({
				prompt: 'Website name (letters, digits and _)',
				validateInput: v => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v) ? undefined : 'Use letters, digits and _, not starting with a digit',
			});
			if (!name) { return; }
			const dir = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Create here' });
			if (!dir || !dir[0]) { return; }
			const py = detectPython();
			const r = cp.spawnSync(py.cmd, [...py.args, compiler(context), 'web', 'new', name], { cwd: dir[0].fsPath, encoding: 'utf8' });
			if (r.status !== 0) {
				vscode.window.showErrorMessage(`Could not create the website: ${(r.stderr || r.stdout || String(r.error)).trim()}`);
				return;
			}
			await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(path.join(dir[0].fsPath, name)));
		}),
		vscode.commands.registerCommand('quill.web.serve', async () => {
			const root = findProject();
			if (!root) { return; }
			await vscode.workspace.saveAll(false);
			const port = await freePort();
			const py = detectPython();
			runConsole.run(`Website: ${path.basename(root)}`, 'globe', py.cmd, [...py.args, compiler(context), 'web', 'serve', '--port', String(port)], root);
			if (await waitForServer(port)) {
				await vscode.commands.executeCommand('simpleBrowser.show', `http://localhost:${port}/`);
			}
		}),
		vscode.commands.registerCommand('quill.web.build', async () => {
			const root = findProject();
			if (!root) { return; }
			await vscode.workspace.saveAll(false);
			const py = detectPython();
			runConsole.run(`Build website: ${path.basename(root)}`, 'tools', py.cmd, [...py.args, compiler(context), 'web', 'build'], root);
		}),
		vscode.commands.registerCommand('quill.web.app', async () => {
			const root = findProject();
			if (!root) { return; }
			const host = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
			const picks = [
				{ label: 'macOS app', target: 'mac', description: 'Name.app with a native window' },
				{ label: 'Windows app', target: 'windows', description: 'Name.exe that opens an Edge app window' },
				{ label: 'Linux app', target: 'linux', description: 'launcher script and .desktop file' },
			].sort((a, b) => (b.target === host) - (a.target === host));
			picks[0].description += ' (this computer)';
			const pick = await vscode.window.showQuickPick(picks, { placeHolder: 'Bundle the website as a desktop app for' });
			if (!pick) { return; }
			await vscode.workspace.saveAll(false);
			const py = detectPython();
			runConsole.run(`App: ${path.basename(root)}`, 'package', py.cmd, [...py.args, compiler(context), 'web', 'app', '--target', pick.target], root);
		}),
		vscode.commands.registerCommand('quill.stop', () => runConsole.stop()),
		{ dispose: () => runConsole.dispose() }
	);
}

function deactivate() {}
module.exports = { activate, deactivate };
