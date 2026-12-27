#!/usr/bin/env node
// Takes VS Code out of what people see and click: its name, and links to its documentation.
//
//   node scripts/rebrand.mjs <vscode-folder>          rebrand (prepare.sh and setup run it)
//   node scripts/rebrand.mjs --undo <vscode-folder>   put VS Code's text back
//   node scripts/rebrand.mjs --check <vscode-folder>  list what is left; exit 1 if anything is
//
// The name: "VS Code" and "Visual Studio Code" become "Quill IDE" in text people read:
// - the message arguments of localize(), localize2() and l10n.t() in src/ and extensions/*/src;
// - every string in extensions/*/package.nls.json, and the built-in extensions' README.md;
// - every string in a few files that show text without localize() (WHOLE_FILE).
//
// Links: a link to VS Code's documentation (aka.ms/vscode..., code.visualstudio.com,
// go.microsoft.com/fwlink, marketplace.visualstudio.com, github.com/microsoft/vscode):
// - in text, "[Learn more](link)"-style links are dropped and other links keep their words but stop
//   being links, unless the topic has a home outside VS Code (Git, glob patterns): then they point there;
// - in code (the "Learn More" buttons, help commands, URLs passed to messages), they open Quill IDE's
//   own documentation instead;
// - in the built-in extensions' package.json (repository, bugs, homepage), they point at Quill IDE.
//
// Keys, identifiers, comments, comparisons and settings ids are never touched: the TypeScript parser
// finds the literals. Each changed file is backed up in <vscode>/.quill-rebrand/, so --undo restores it
// exactly; prepare.sh undoes before patching, so the patches always meet VS Code's own text. Undo skips
// a file edited after rebranding, and says so. Run --undo before regenerating patches from the folder.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const mode = args.includes("--undo") ? "undo" : args.includes("--check") ? "check" : "apply";
const VS = path.resolve(args.find((a) => !a.startsWith("--")) || "vscode");
const BACKUP = path.join(VS, ".quill-rebrand");
const NAME = "Quill IDE";
const QUILL_REPO = "https://github.com/aaryanbindage/Quill-IDE";
const QUILL_HELP = QUILL_REPO + "#readme";
const GIT_DOCS = "https://git-scm.com/doc";

// ---- what counts as VS Code ----
const MENTION = /(?:Microsoft )?Visual Studio Code|VS Code/g;
const VSCODE_URL = /https?:\/\/(?:aka\.ms\/(?:vscode|VSCode|vs-code|vscodedocs)|code\.visualstudio\.com|go\.microsoft\.com\/fwlink|marketplace\.visualstudio\.com|github\.com\/microsoft\/vscode(?![-\w]))[^\s)'"`<>\]]*/g;
const hasVsCode = (s) => /Visual Studio Code|VS Code/.test(s) || new RegExp(VSCODE_URL.source).test(s);

// Where a link goes instead, by topic; anything else opens Quill IDE's documentation.
function replacementUrl(url) {
  if (/scm|\bgit\b|-git|git-/i.test(url)) return GIT_DOCS;
  if (/glob/i.test(url)) return "https://en.wikipedia.org/wiki/Glob_(programming)";
  if (/github\.com\/microsoft\/vscode\/blob\/[^/]+\/LICENSE/i.test(url)) return QUILL_REPO + "/blob/main/LICENSE";
  if (/github\.com\/microsoft\/vscode/i.test(url)) return QUILL_REPO;
  return QUILL_HELP;
}
const hasTopic = (url) => replacementUrl(url) !== QUILL_HELP && !/github\.com\/microsoft/.test(url);

// Whole-message rewrites, by nls key, where a plain replacement reads badly.
const OVERRIDES = {
  "extensions/git/package.nls.json": {
    "view.workbench.scm.missing": `Install Git, a popular source control system, to track code changes and collaborate with others. Learn more in the [Git documentation](${GIT_DOCS}).`,
    "view.workbench.scm.disabled": `If you would like to use Git features, please enable Git in your [settings](command:workbench.action.openSettings?%5B%22git.enabled%22%5D).\nTo learn more about Git, [read the Git documentation](${GIT_DOCS}).`,
    "view.workbench.scm.empty": `In order to use Git features, you can open a folder containing a Git repository or clone from a URL.\n[Open Folder](command:vscode.openFolder)\n[Clone Repository](command:git.cloneRecursive)\nTo learn more about Git, [read the Git documentation](${GIT_DOCS}).`,
    "view.workbench.scm.folder": `The folder currently open doesn't have a Git repository. You can initialize a repository which will enable source control features powered by Git.\n[Initialize Repository](command:git.init?%5Btrue%5D)\nTo learn more about Git, [read the Git documentation](${GIT_DOCS}).`,
    "view.workbench.scm.workspace": `The workspace currently open doesn't have any folders containing Git repositories. You can initialize a repository on a folder which will enable source control features powered by Git.\n[Initialize Repository](command:git.init)\nTo learn more about Git, [read the Git documentation](${GIT_DOCS}).`,
    "view.workbench.scm.emptyWorkspace": `The workspace currently open doesn't have any folders containing Git repositories.\n[Add Folder to Workspace](command:workbench.action.addRootFolder)\nTo learn more about Git, [read the Git documentation](${GIT_DOCS}).`,
  },
};

// Files whose text reaches the screen without going through localize(): every string in them is
// treated as text (except imports, property names and comparisons).
const WHOLE_FILE = new Set([
  "src/vs/workbench/contrib/welcomeWalkthrough/browser/editor/vs_code_editor_walkthrough.ts", // Editor Playground
  "src/vs/workbench/contrib/welcomeGettingStarted/common/gettingStartedContent.ts",           // image descriptions
  "src/vs/workbench/contrib/issue/browser/issueReporterOverlay.ts",
  "src/vs/workbench/contrib/issue/browser/issueReporterModel.ts",
  "src/vs/workbench/contrib/extensions/browser/extensionsWorkbenchService.ts",
  "src/vs/workbench/contrib/extensions/browser/extensions.contribution.ts",
  "src/vs/workbench/contrib/extensions/electron-browser/extensionsSlowActions.ts",
  "extensions/microsoft-authentication/src/node/loopbackTemplate.ts",                          // sign-in page
  "src/vs/workbench/api/node/loopbackServer.ts",                                               // sign-in page
  "extensions/copilot/src/extension/completions-core/vscode-node/extension/src/statusBar.ts",
]);

// ---- the transforms ----
const LEARN_MORE = /^(?:learn more|read more|more info(?:rmation)?|more|details|documentation|docs|read (?:our|the) docs|our docs|here|this guide|the docs|see (?:the )?docs?|see more|learn how|read about it|this link)$/i;

/** Text people read: the name, and links to VS Code's docs. */
function rebrandText(s) {
  if (!hasVsCode(s)) return s;
  // Markdown links: [words](vscode-url "title")
  s = s.replace(/\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/g, (m, words, url) => {
    if (!new RegExp(`^${VSCODE_URL.source}$`).test(url)) return m;
    if (/Visual Studio Code|VS Code/.test(words)) return "\u0001";           // "[Download VS Code Insiders](...)": gone
    if (hasTopic(url)) return `[${words.replace(/\bour\b/i, "the")}](${replacementUrl(url)})`;
    return LEARN_MORE.test(words.trim()) ? "\u0000" : words;
  });
  // A dropped "Learn more" leaves its surroundings: "(\0)", "\0.", " - \0", "See \0 for details."
  s = s.replace(/\s*\((?:see\s+)?\u0000\)/gi, "")
    .replace(/\s*(?:[-–—:]\s*)?(?:(?:to\s+)?(?:see|read|visit|check out|refer to|for more (?:information|details),?)\s+)?\u0000(?:\s+(?:for (?:more )?(?:details|information|more)))?\s*([.!]?)/gi, "$1")
    .replace(/\u0000/g, "");
  // Bare links in text open Quill IDE's documentation (or the topic's home).
  s = s.replace(VSCODE_URL, (url) => replacementUrl(url));
  s = s.replace(/,? or (?:try|use|switch to) (?:VS Code|Visual Studio Code) Insiders/g, "");   // Quill IDE has no Insiders
  s = s.replace(/(?:VS Code|Visual Studio Code)( -)? Insiders/g, NAME);
  s = s.replace(MENTION, NAME);
  s = s.replace(/(?<![.])([.!?])\.(?![.])/g, "$1");                        // "access. [Learn more]." left "access.."
  s = s.replace(/\n\n\u0001/g, "").replace(/\u0001/g, "");
  return s.replace(/ {2,}(?=\S)/g, (sp, i) => (i === 0 ? sp : " ")).replace(/ +([.,;:])(?=\s|$)/g, "$1");
}

/** A URL in code: an address to open, never shown as text. */
const rebrandUrls = (s) => s.replace(VSCODE_URL, (url) => replacementUrl(url));

const require = createRequire(path.join(VS, "package.json"));
let ts;
const loadTs = () => (ts ??= require("typescript"));

function walk(dir, ok, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (["node_modules", "test", "tests", "out", "dist", ".git", "fixtures", "testWorkspace", ".quill-rebrand"].includes(e.name)) continue;
      walk(p, ok, out);
    } else if (ok(p)) out.push(p);
  }
  return out;
}

// ---- TypeScript ----
function calleeName(expr) {
  const T = loadTs();
  if (T.isIdentifier(expr)) return expr.text;
  if (T.isPropertyAccessExpression(expr)) {
    const left = T.isIdentifier(expr.expression) ? expr.expression.text
      : T.isPropertyAccessExpression(expr.expression) ? expr.expression.name.text : "";
    return left + "." + expr.name.text;
  }
  return "";
}

const isLiteral = (n) => {
  const T = loadTs();
  return T.isStringLiteral(n) || T.isNoSubstitutionTemplateLiteral(n) || T.isTemplateExpression(n);
};

function messageNodes(call) {
  const T = loadTs();
  const name = calleeName(call.expression);
  const base = name.split(".").pop();
  if (base === "localize" || base === "localize2") {
    if (name !== base && !/^(nls|NLS)\./.test(name)) return [];
    return call.arguments.slice(1, 2).filter(isLiteral);           // (key, message, ...args)
  }
  if (name === "l10n.t" || name === "vscode.l10n.t") {
    const first = call.arguments[0];
    if (first && isLiteral(first)) return [first];
    if (first && T.isObjectLiteralExpression(first)) {             // l10n.t({ message, args, comment })
      const m = first.properties.find((p) => T.isPropertyAssignment(p) && p.name.getText() === "message");
      if (m && isLiteral(m.initializer)) return [m.initializer];
    }
  }
  return [];
}

/** A literal that is code rather than text or an address: an import, a key, a comparison, a type. */
function isCodeLiteral(n) {
  const T = loadTs();
  const p = n.parent;
  if (!p) return false;
  if (T.isImportDeclaration(p) || T.isExportDeclaration(p) || T.isExternalModuleReference(p)) return true;
  if ((T.isPropertyAssignment(p) || T.isPropertyDeclaration(p) || T.isMethodDeclaration(p)) && p.name === n) return true;
  if (T.isCaseClause(p) || T.isElementAccessExpression(p) || T.isLiteralTypeNode(p)) return true;
  if (T.isBinaryExpression(p) && [T.SyntaxKind.EqualsEqualsEqualsToken, T.SyntaxKind.ExclamationEqualsEqualsToken,
      T.SyntaxKind.EqualsEqualsToken, T.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)) return true;
  if (T.isCallExpression(p) && /(?:^|\.)(?:startsWith|endsWith|includes|indexOf|test|match)$/.test(calleeName(p.expression))) return true;
  return false;
}

function textSpans(node) {
  // The editable pieces of a literal, as [start, end] offsets into the file (quotes excluded).
  const T = loadTs();
  if (T.isStringLiteral(node) || T.isNoSubstitutionTemplateLiteral(node)) return [[node.getStart() + 1, node.getEnd() - 1]];
  const spans = [[node.head.getStart() + 1, node.head.getEnd() - 2]];
  for (const s of node.templateSpans) {
    const lit = s.literal;
    spans.push([lit.getStart() + 1, lit.getEnd() - (T.isTemplateTail(lit) ? 1 : 2)]);
  }
  return spans;
}

/** [start, end, kind]: "text" pieces get rebrandText, "url" pieces get rebrandUrls. */
function tsEdits(file, text) {
  if (!hasVsCode(text)) return [];
  const T = loadTs();
  const rel = path.relative(VS, file).split(path.sep).join("/");
  const whole = WHOLE_FILE.has(rel);
  const sf = T.createSourceFile(file, text, T.ScriptTarget.Latest, true, file.endsWith("x") ? T.ScriptKind.TSX : T.ScriptKind.TS);
  const edits = [];
  const messages = new Set();
  const visit = (n) => {
    if (T.isCallExpression(n)) for (const m of messageNodes(n)) messages.add(m);
    if (T.isTaggedTemplateExpression(n) && /^(vscode\.)?l10n\.t$/.test(calleeName(n.tag))) messages.add(n.template);
    if (isLiteral(n) && !isCodeLiteral(n)) {
      const kind = whole || messages.has(n) ? "text" : "url";
      for (const [a, b] of textSpans(n)) edits.push([a, b, kind]);
      if (T.isTemplateExpression(n)) { for (const s of n.templateSpans) visit(s.expression); return; }
      return;
    }
    T.forEachChild(n, visit);
  };
  visit(sf);
  return edits.filter(([a, b, kind]) => {
    const piece = text.slice(a, b);
    return (kind === "text" ? rebrandText(piece) : rebrandUrls(piece)) !== piece;
  });
}

function rebrandTs(file, text) {
  for (const [a, b, kind] of tsEdits(file, text).sort((x, y) => y[0] - x[0])) {
    const piece = text.slice(a, b);
    text = text.slice(0, a) + (kind === "text" ? rebrandText(piece) : rebrandUrls(piece)) + text.slice(b);
  }
  return text;
}

// ---- JSON and Markdown ----
function rebrandNls(rel, text) {
  const data = JSON.parse(text);
  const over = OVERRIDES[rel] || {};
  let changed = false;
  for (const [k, v] of Object.entries(data)) {
    const msg = typeof v === "string" ? v : v && typeof v.message === "string" ? v.message : null;
    if (msg === null) continue;
    const out = k in over ? over[k] : rebrandText(msg);
    if (out === msg) continue;
    if (typeof v === "string") data[k] = out; else v.message = out;
    changed = true;
  }
  return changed ? JSON.stringify(data, null, "\t") + "\n" : text;
}

function rebrandManifest(text) {
  const data = JSON.parse(text);
  let changed = false;
  const visit = (o, key) => {
    if (typeof o === "string") {
      const out = key === "displayName" || key === "description" || /^markdown/i.test(key || "")
        ? (o.startsWith("%") ? o : rebrandText(o)) : rebrandUrls(o);
      if (out !== o) changed = true;
      return out;
    }
    if (Array.isArray(o)) return o.map((x) => visit(x, key));
    if (o && typeof o === "object") { for (const k of Object.keys(o)) o[k] = visit(o[k], k); return o; }
    return o;
  };
  const out = visit(data);
  return changed ? JSON.stringify(out, null, "\t") + "\n" : text;
}

// ---- files ----
function targets() {
  const isTs = (p) => /\.tsx?$/.test(p) && !p.endsWith(".d.ts") && !/\.test\.tsx?$/.test(p);
  const files = walk(path.join(VS, "src", "vs"), isTs);
  files.push(path.join(VS, "product.json"));                      // licenseUrl and friends
  const extRoot = path.join(VS, "extensions");
  for (const ext of fs.readdirSync(extRoot, { withFileTypes: true })) {
    if (!ext.isDirectory() || ext.name === "quill") continue;
    const dir = path.join(extRoot, ext.name);
    for (const f of ["package.nls.json", "package.json", "README.md"]) if (fs.existsSync(path.join(dir, f))) files.push(path.join(dir, f));
    files.push(...walk(path.join(dir, "src"), isTs));
  }
  return files;
}

const relOf = (file) => path.relative(VS, file).split(path.sep).join("/");

function transform(file, text) {
  const rel = relOf(file);
  if (rel.endsWith("package.nls.json")) return rebrandNls(rel, text);
  if (rel.endsWith("package.json") || rel === "product.json") return rebrandManifest(text);
  if (rel.endsWith(".md")) return rebrandText(text);
  return rebrandTs(file, text);
}

const backupPath = (rel) => path.join(BACKUP, "files", rel);
const manifestPath = path.join(BACKUP, "manifest.json");
const count = (s) => (s.match(/Visual Studio Code|VS Code/g) || []).length + (s.match(VSCODE_URL) || []).length;

function undo() {
  if (!fs.existsSync(manifestPath)) { console.log("rebrand: nothing to undo"); return; }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  let restored = 0, skipped = 0;
  for (const [rel, branded] of Object.entries(manifest)) {
    const file = path.join(VS, rel);
    let now = null;
    try { now = fs.readFileSync(file, "utf8"); } catch {}
    if (now !== null && now !== branded) { console.warn(`rebrand: ${rel} changed since rebranding; left as it is`); skipped++; continue; }
    fs.writeFileSync(file, fs.readFileSync(backupPath(rel), "utf8"));
    restored++;
  }
  fs.rmSync(BACKUP, { recursive: true, force: true });
  console.log(`rebrand: restored ${restored} files` + (skipped ? `, skipped ${skipped}` : ""));
}

function apply() {
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {};
  let files = 0, changes = 0;
  for (const file of targets()) {
    const text = fs.readFileSync(file, "utf8");
    const rel = relOf(file);
    if (!hasVsCode(text) && !OVERRIDES[rel]) continue;
    const out = transform(file, text);
    if (out === text) continue;
    if (!(rel in manifest)) {
      fs.mkdirSync(path.dirname(backupPath(rel)), { recursive: true });
      fs.writeFileSync(backupPath(rel), text);
    }
    changes += Math.max(0, count(text) - count(out));
    fs.writeFileSync(file, out);
    manifest[rel] = out;
    files++;
  }
  fs.mkdirSync(BACKUP, { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  console.log(`rebrand: took out ${changes} mentions of and links to VS Code in ${files} files`);
}

function check() {
  const left = [];
  for (const file of targets()) {
    const text = fs.readFileSync(file, "utf8");
    if (!hasVsCode(text)) continue;
    const rel = relOf(file);
    if (/\.(json|md)$/.test(rel)) { if (transform(file, text) !== text) left.push(rel); }
    else for (const [a] of tsEdits(file, text)) left.push(`${rel}:${text.slice(0, a).split("\n").length}`);
  }
  for (const l of left) console.log(l);
  console.log(`rebrand: ${left.length} places that still mention or link to VS Code`);
  process.exit(left.length ? 1 : 0);
}

({ apply, undo, check })[mode]();
