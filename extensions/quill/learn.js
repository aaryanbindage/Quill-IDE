// The Learn Quill tab: opening it shows the LearnQuill course (81 lessons, 6 projects, a live
// compiler in the page) in an editor tab. The side bar keeps a short panel with buttons.
const vscode = require('vscode');

const SITE = 'https://aaryanbindage.github.io/LearnQuill/';
const ORIGIN = 'https://aaryanbindage.github.io';

let panel;

function nonce() {
	return [...Array(24)].map(() => Math.floor(Math.random() * 36).toString(36)).join('');
}

function coursePage() {
	return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${ORIGIN}; style-src 'unsafe-inline';">
<style>html, body, iframe { margin: 0; padding: 0; width: 100%; height: 100%; border: 0; overflow: hidden; background: #fff; }</style>
</head><body><iframe src="${SITE}" title="LearnQuill" allow="clipboard-read; clipboard-write; fullscreen"></iframe></body></html>`;
}

function open(context) {
	if (panel) {
		panel.reveal(panel.viewColumn ?? vscode.ViewColumn.Active);
		return;
	}
	panel = vscode.window.createWebviewPanel('quill.learnCourse', 'LearnQuill', vscode.ViewColumn.Active, {
		enableScripts: true,
		retainContextWhenHidden: true, // keep the lesson and its code when switching tabs
	});
	panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'icons', 'learn.svg');
	panel.webview.html = coursePage();
	panel.onDidDispose(() => { panel = undefined; });
}

function sidePanel(webview) {
	const n = nonce();
	return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${n}';">
<style>
  body { padding: 12px 14px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
  h2 { font-size: 1.15em; margin: 0 0 6px; }
  p { color: var(--vscode-descriptionForeground); line-height: 1.45; margin: 0 0 14px; }
  button { display: block; width: 100%; padding: 6px 10px; margin-bottom: 8px; border: 0; border-radius: 4px; cursor: pointer;
    font: inherit; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
</style></head><body>
  <h2>LearnQuill</h2>
  <p>The interactive Quill course: 81 lessons and 6 projects, from your first program to building a language, with a live compiler in every lesson.</p>
  <button id="open">Open LearnQuill</button>
  <button id="browser" class="secondary">Open in Browser</button>
  <p>Tip: paste a lesson's code into a <code>.ql</code> file and press Run to try it on your own computer.</p>
<script nonce="${n}">
  const vscode = acquireVsCodeApi();
  document.getElementById('open').onclick = () => vscode.postMessage('open');
  document.getElementById('browser').onclick = () => vscode.postMessage('browser');
</script></body></html>`;
}

function register(context) {
	const openBrowser = () => vscode.env.openExternal(vscode.Uri.parse(SITE));
	context.subscriptions.push(
		vscode.commands.registerCommand('quill.learn.open', () => open(context)),
		vscode.commands.registerCommand('quill.learn.browser', openBrowser),
		vscode.window.registerWebviewViewProvider('quill.learn', {
			resolveWebviewView(view) {
				view.webview.options = { enableScripts: true };
				view.webview.html = sidePanel(view.webview);
				view.webview.onDidReceiveMessage(m => m === 'browser' ? openBrowser() : open(context));
				// Going to the tab opens the course, the first time and every time after.
				open(context);
				view.onDidChangeVisibility(() => { if (view.visible) { open(context); } });
			}
		}),
		{ dispose: () => panel?.dispose() }
	);
}

module.exports = { register, open, SITE };
