const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { startLanguageServer } = require('./client');

const cp = require('child_process');

let pythonCache;

// The interpreter that runs the compiler and language server. Honours the quill.python
// setting; otherwise tries python3, python and (Windows) py -3 and keeps the first that works.
function detectPython() {
	const configured = vscode.workspace.getConfiguration('quill').get('python');
	if (configured) { return { cmd: configured, args: [] }; }
	if (pythonCache) { return pythonCache; }
	const candidates = process.platform === 'win32'
		? [['py', '-3'], ['python'], ['python3']]
		: [['python3'], ['python']];
	for (const [cmd, ...args] of candidates) {
		const r = cp.spawnSync(cmd, [...args, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'], { timeout: 8000 });
		if (r.status === 0) { return (pythonCache = { cmd, args }); }
	}
	return { cmd: candidates[0][0], args: candidates[0].slice(1) };
}

function compiler(context) {
	const configured = vscode.workspace.getConfiguration('quill').get('compilerPath');
	if (configured && fs.existsSync(configured)) { return configured; }
	return path.join(context.extensionPath, 'compiler', 'quill.py');
}

const runConsole = require('./runConsole');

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

function activate(context) {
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
		vscode.commands.registerCommand('quill.stop', () => runConsole.stop()),
		{ dispose: () => runConsole.dispose() }
	);
}

function deactivate() {}
module.exports = { activate, deactivate };
