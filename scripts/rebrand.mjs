#!/usr/bin/env node
// Replaces "VS Code" and "Visual Studio Code" in the text people see with "Quill IDE".
//
//   node scripts/rebrand.mjs <vscode-folder>          rebrand (run by prepare.sh, after the patches)
//   node scripts/rebrand.mjs --undo <vscode-folder>   put the original text back
//   node scripts/rebrand.mjs --check <vscode-folder>  list user-facing mentions that are left; exit 1 if any
//
// What counts as text people see:
// - the message arguments of localize(), localize2() and l10n.t() in src/ and extensions/*/src;
// - every string in extensions/*/package.nls.json, and displayName/description in their package.json.
// Keys, identifiers, comments, URLs, settings ids and code are never touched. A few messages that read
// badly after a plain replacement are rewritten as a whole (OVERRIDES).
//
// Each changed file is backed up in <vscode>/.quill-rebrand/, so --undo restores it exactly (and
// prepare.sh undoes before patching, so patches always see VS Code's own text). Undo skips a file you
// edited after rebranding, and says so. Run --undo before regenerating patches from the folder.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const mode = args.includes("--undo") ? "undo" : args.includes("--check") ? "check" : "apply";
const VS = path.resolve(args.find((a) => !a.startsWith("--")) || "vscode");
const BACKUP = path.join(VS, ".quill-rebrand");
const NAME = "Quill IDE";

// Whole-message rewrites, by nls key, where the replacement alone would point at VS Code's own docs.
const GIT_DOCS = "https://git-scm.com/doc";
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
// rebranded (except imports, property names and comparisons).
const WHOLE_FILE = new Set([
  "src/vs/workbench/contrib/welcomeWalkthrough/browser/editor/vs_code_editor_walkthrough.ts", // Editor Playground
  "src/vs/workbench/contrib/welcomeGettingStarted/common/gettingStartedContent.ts",           // image descriptions
  "src/vs/workbench/contrib/issue/browser/issueReporterOverlay.ts",
  "src/vs/workbench/contrib/issue/browser/issueReporterModel.ts",
  "src/vs/workbench/contrib/extensions/browser/extensionsWorkbenchService.ts",
  "src/vs/workbench/contrib/extensions/browser/extensions.contribution.ts",
  "src/vs/workbench/contrib/extensions/electron-browser/extensionsSlowActions.ts",
  "extensions/microsoft-authentication/src/node/loopbackTemplate.ts",                          // sign-in page
  "extensions/copilot/src/extension/completions-core/vscode-node/extension/src/statusBar.ts",
]);

const MENTION = /(?:Microsoft )?Visual Studio Code|VS Code/g;
const rebrand = (s) => s.replace(MENTION, NAME);
const hasMention = (s) => /Visual Studio Code|VS Code/.test(s);

const require = createRequire(path.join(VS, "package.json"));
let ts;
const loadTs = () => (ts ??= require("typescript"));

function walk(dir, ok, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (["node_modules", "test", "tests", "out", "dist", ".git", "fixtures", "testWorkspace"].includes(e.name)) continue;
      walk(p, ok, out);
    } else if (ok(p)) out.push(p);
  }
  return out;
}

// ---- TypeScript: message arguments of localize / localize2 / l10n.t ----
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

function messageNodes(call) {
  const T = loadTs();
  const name = calleeName(call.expression);
  const base = name.split(".").pop();
  const literal = (n) => n && (T.isStringLiteral(n) || T.isNoSubstitutionTemplateLiteral(n) || T.isTemplateExpression(n));
  if (base === "localize" || base === "localize2") {
    if (name !== base && !/^(nls|NLS)\./.test(name)) return [];
    return call.arguments.slice(1, 2).filter(literal);          // (key, message, ...args)
  }
  if (name === "l10n.t" || name === "vscode.l10n.t") {
    const first = call.arguments[0];
    if (literal(first)) return [first];
    if (first && T.isObjectLiteralExpression(first)) {           // l10n.t({ message, args, comment })
      const m = first.properties.find((p) => T.isPropertyAssignment(p) && p.name.getText() === "message");
      if (m && literal(m.initializer)) return [m.initializer];
    }
  }
  return [];
}

function textSpans(node) {
  // The editable text pieces of a literal, as [start, end] offsets into the file (quotes excluded).
  const T = loadTs();
  if (T.isStringLiteral(node) || T.isNoSubstitutionTemplateLiteral(node)) return [[node.getStart() + 1, node.getEnd() - 1]];
  const spans = [[node.head.getStart() + 1, node.head.getEnd() - 2]];
  for (const s of node.templateSpans) {
    const lit = s.literal;
    spans.push([lit.getStart() + 1, lit.getEnd() - (T.isTemplateTail(lit) ? 1 : 2)]);
  }
  return spans;
}

function isLiteral(n) {
  const T = loadTs();
  return T.isStringLiteral(n) || T.isNoSubstitutionTemplateLiteral(n) || T.isTemplateExpression(n);
}

// In WHOLE_FILE files: a literal that is code rather than text (an import, a key, a comparison).
function isCodeLiteral(n) {
  const T = loadTs();
  const p = n.parent;
  if (!p) return false;
  if (T.isImportDeclaration(p) || T.isExportDeclaration(p) || T.isExternalModuleReference(p)) return true;
  if ((T.isPropertyAssignment(p) || T.isPropertyDeclaration(p) || T.isMethodDeclaration(p)) && p.name === n) return true;
  if (T.isCaseClause(p) || T.isElementAccessExpression(p)) return true;
  if (T.isBinaryExpression(p) && [T.SyntaxKind.EqualsEqualsEqualsToken, T.SyntaxKind.ExclamationEqualsEqualsToken,
      T.SyntaxKind.EqualsEqualsToken, T.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)) return true;
  if (T.isLiteralTypeNode(p)) return true;
  return false;
}

function tsMentions(file, text) {
  if (!hasMention(text)) return [];
  const T = loadTs();
  const rel = path.relative(VS, file).split(path.sep).join("/");
  const whole = WHOLE_FILE.has(rel);
  const sf = T.createSourceFile(file, text, T.ScriptTarget.Latest, true, file.endsWith("x") ? T.ScriptKind.TSX : T.ScriptKind.TS);
  const spans = [];
  const visit = (n) => {
    if (whole) {
      if (isLiteral(n) && !isCodeLiteral(n)) spans.push(...textSpans(n));
    } else if (T.isCallExpression(n)) {
      for (const m of messageNodes(n)) spans.push(...textSpans(m));
    } else if (T.isTaggedTemplateExpression(n) && /^(vscode\.)?l10n\.t$/.test(calleeName(n.tag))) {
      spans.push(...textSpans(n.template));                       // l10n.t`Searching ${x}`
    }
    if (whole && T.isTemplateExpression(n)) {                     // its pieces are already covered
      for (const s of n.templateSpans) visit(s.expression);
      return;
    }
    T.forEachChild(n, visit);
  };
  visit(sf);
  return spans.filter(([a, b]) => hasMention(text.slice(a, b)));
}

function rebrandTs(file, text) {
  const spans = tsMentions(file, text).sort((x, y) => y[0] - x[0]);
  for (const [a, b] of spans) text = text.slice(0, a) + rebrand(text.slice(a, b)) + text.slice(b);
  return text;
}

// ---- JSON: package.nls.json values; package.json displayName / description ----
function rebrandNls(rel, text) {
  const data = JSON.parse(text);
  const over = OVERRIDES[rel] || {};
  let changed = false;
  for (const [k, v] of Object.entries(data)) {
    if (k in over) {
      if (typeof v === "string" ? v !== over[k] : v.message !== over[k]) {
        if (typeof v === "string") data[k] = over[k]; else v.message = over[k];
        changed = true;
      }
      continue;
    }
    if (typeof v === "string" && hasMention(v)) { data[k] = rebrand(v); changed = true; }
    else if (v && typeof v.message === "string" && hasMention(v.message)) { v.message = rebrand(v.message); changed = true; }
  }
  return changed ? JSON.stringify(data, null, "\t") + "\n" : text;
}

function rebrandManifest(text) {
  const data = JSON.parse(text);
  let changed = false;
  for (const k of ["displayName", "description"]) {
    if (typeof data[k] === "string" && !data[k].startsWith("%") && hasMention(data[k])) { data[k] = rebrand(data[k]); changed = true; }
  }
  return changed ? JSON.stringify(data, null, "\t") + "\n" : text;
}

function targets() {
  const isTs = (p) => /\.tsx?$/.test(p) && !p.endsWith(".d.ts") && !/\.test\.tsx?$/.test(p);
  const files = walk(path.join(VS, "src", "vs"), isTs);
  const extRoot = path.join(VS, "extensions");
  for (const ext of fs.readdirSync(extRoot, { withFileTypes: true })) {
    if (!ext.isDirectory()) continue;
    const dir = path.join(extRoot, ext.name);
    for (const f of ["package.nls.json", "package.json"]) if (fs.existsSync(path.join(dir, f))) files.push(path.join(dir, f));
    files.push(...walk(path.join(dir, "src"), isTs));
  }
  return files;
}

function transform(file, text) {
  const rel = path.relative(VS, file).split(path.sep).join("/");
  if (rel.endsWith("package.nls.json")) return rebrandNls(rel, text);
  if (rel.endsWith("package.json")) return rebrandManifest(text);
  return rebrandTs(file, text);
}

const backupPath = (rel) => path.join(BACKUP, "files", rel);
const manifestPath = path.join(BACKUP, "manifest.json");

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
  let files = 0, mentions = 0;
  for (const file of targets()) {
    const text = fs.readFileSync(file, "utf8");
    if (!hasMention(text) && !OVERRIDES[path.relative(VS, file).split(path.sep).join("/")]) continue;
    const out = transform(file, text);
    if (out === text) continue;
    const rel = path.relative(VS, file).split(path.sep).join("/");
    if (!(rel in manifest)) {
      fs.mkdirSync(path.dirname(backupPath(rel)), { recursive: true });
      fs.writeFileSync(backupPath(rel), text);
    }
    mentions += (text.match(/Visual Studio Code|VS Code/g) || []).length - (out.match(/Visual Studio Code|VS Code/g) || []).length;
    fs.writeFileSync(file, out);
    manifest[rel] = out;
    files++;
  }
  fs.mkdirSync(BACKUP, { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  console.log(`rebrand: replaced ${mentions} mentions of VS Code in ${files} files`);
}

function check() {
  const left = [];
  for (const file of targets()) {
    const text = fs.readFileSync(file, "utf8");
    if (!hasMention(text)) continue;
    const rel = path.relative(VS, file).split(path.sep).join("/");
    if (rel.endsWith(".json")) {
      if (transform(file, text) !== text) left.push(rel);
    } else for (const [a] of tsMentions(file, text)) left.push(`${rel}:${text.slice(0, a).split("\n").length}`);
  }
  for (const l of left) console.log(l);
  console.log(`rebrand: ${left.length} user-facing mentions of VS Code left`);
  process.exit(left.length ? 1 : 0);
}

({ apply, undo, check })[mode]();
