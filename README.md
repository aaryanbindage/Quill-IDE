# Quill IDE

An IDE for the [Quill language](https://github.com/aaryanbindage/Quill), built as a fork of
VS Code (Code-OSS) with a JetBrains-style look.

This repository holds only what Quill IDE changes. `scripts/setup.sh` fetches VS Code at a pinned
commit, applies these changes, and builds it.

| Path | What it is |
|---|---|
| `extensions/quill` | Built-in extension: `.ql` syntax, snippets, Quill Dark / Quill Light / Quill Darcula themes, Quill file icons, Run/Build commands, bundled compiler |
| `overlay/` | New workbench source files, copied into VS Code: main toolbar widgets, tool window stripe, default settings, styles, fonts and icons |
| `patches/workbench.patch` | Changes to VS Code's own workbench files to fit the toolbar and stripe in |
| `patches/product.json.patch` | Branding (name, data folder, bundle id) |
| `patches/installer.patch` | Windows installer branding |
| `patches/trust.patch` | Quill's own wording for workspace trust and Preview Mode |
| `scripts/rebrand.mjs` | Run by `prepare.sh`: takes VS Code out of what you read and click. It says Quill IDE in every message, setting description and welcome text; drops links to VS Code's documentation from text; sends Learn More buttons and help links to Quill IDE's own docs (Git topics go to the Git documentation) |
| `scripts/setup.sh` | Clone, patch, install, compile |

## Look

Quill IDE follows the layout of JetBrains IDEs (the "New UI" with Islands):

- **Main toolbar** across the top: project switcher, VCS branch menu, run configuration
  (*Current File* or any `.ql` file), Run, Memory Check, Stop, Build, Search Everywhere and Settings.
  On Windows and Linux the menus sit behind the ☰ button at the left of the toolbar.
- **Tool window stripe** on the left: Project, Search, Commit, Structure, Run and Debug and
  Plugins at the top; Output, Terminal and Problems at the bottom. Click a button to open or close
  its tool window.
- **Buttons** in IDEA's shape: rounded, as wide as their label, outlined when secondary, and lined up on the left in empty tool windows.
- **Islands**: the editor and tool windows are rounded panels on a darker window background.
  Pill-shaped editor tabs, and the file path is in the status bar instead of breadcrumbs.
- Themes **Quill Dark** (default), **Quill Light** and the classic **Quill Darcula**, plus the
  **Quill Icons** file icon theme. JetBrains Mono (editor) and Inter (interface) are bundled; both
  are under the SIL Open Font License (see `overlay/.../quill/browser/media/*.OFL.txt`). The icons
  are Quill's own drawings.
- **Editor**: green run icons in the gutter next to a program's entry point, the inspection widget in the top right corner (a check mark, or error and warning counts that jump to the next problem), underlined editor tabs, and `19:25 · 4 spaces · UTF-8 · LF` in the status bar.
- **Run console**: programs run in their own tab and end with `Process finished with exit code N`, as in IDEA. Errors print in red; you can type input; Stop (or Ctrl+C in the console) ends the program and anything it started.
- **Search Everywhere** (<kbd>Shift</kbd> twice) with All, Symbols, Actions and Text tabs; press <kbd>Tab</kbd> to switch.
- IDEA shortcuts: Run is <kbd>⌃R</kbd> on macOS and <kbd>Ctrl+Shift+F10</kbd> elsewhere, Recent Files is <kbd>⌘E</kbd> / <kbd>Ctrl+E</kbd>, Stop is <kbd>⌘F2</kbd> / <kbd>Ctrl+F2</kbd>.

The defaults are set in `overlay/src/vs/workbench/contrib/quill/browser/quillDefaults.ts` and can all
be changed in Settings. AI chat features are off by default; to turn them on, set
`"chat.disableAIFeatures": false`.

## Learn Quill

The **Learn Quill** tab in the left tool strip opens the [LearnQuill](https://aaryanbindage.github.io/LearnQuill/) course (81 lessons and 6 projects, with a live compiler in each lesson) in an editor tab. **Quill: Open LearnQuill** does the same from the command palette, and the tab's side panel can open the course in your browser instead.

## Websites and raw memory

The IDE includes the Quill compiler's `quill web` tool and `bring unsafe` header:

- **Quill: New Quill Website** creates a site project and opens it. **Quill: Preview Website** builds it, serves it and shows it in an editor tab, rebuilding and reloading on every save. Compile errors appear in the page.
- **Quill: Build Website** writes plain HTML to `dist/`. **Quill: Bundle Website as Desktop App** makes a macOS app, a Windows launcher or a Linux launcher.
- `bring` completes standard library modules, `unsafe` and the files next to the current one. `bring unsafe` is highlighted, `Mem.` completes after it, and using `Mem` without it is underlined as an error.

## Preview Mode

When you open a folder Quill IDE hasn't seen before, it asks whether to open it as a **trusted project**. A trusted project can run code from its own files as soon as it opens: tasks, debug launches, workspace settings and extensions all act on it. If you didn't write the folder and don't know where it came from, choose **Open in Preview Mode** instead.

In Preview Mode you can still read, edit and search every file, and the Quill language server still checks your code. Quill's Run, Build and website commands still work, but only when you choose them. What stays off:

- tasks and debugging;
- workspace settings that need trust;
- extensions that don't support untrusted folders.

To trust the project later, click **Preview Mode** in the status bar and choose **Trust Project**. The same page lists every folder you trust and lets you remove them.

## Updating VS Code

`scripts/prepare.sh` pins the VS Code commit in `VSCODE_COMMIT`. To move to a newer one: change it,
run `scripts/prepare.sh` into a fresh folder, fix any patch that does not apply, run
`node scripts/rebrand.mjs --undo <folder>` so the rebranding stays out of the patches, then regenerate the
patches from that folder with `git diff -- src ':!src/vs/workbench/contrib/workspace' > patches/workbench.patch`,
`git diff -- src/vs/workbench/contrib/workspace > patches/trust.patch`, and likewise for
`product.json` and `build/win32/code.iss`. The script stops with an error when a patch does not
apply, rather than building an IDE without it.

## Platforms

macOS (Apple Silicon) and Windows (x64). Releases are built by `.github/workflows/release.yml` on
macOS and Windows runners when a `v*` tag is pushed. Python 3 must be installed (the extension
detects `python3`, `python` or `py -3`; override with the `quill.python` setting).

## Install

- **Windows:** download `QuillIDE-Setup-<version>-x64.exe` from Releases and run it (per-user, no
  administrator needed). `QuillIDE-Setup-<version>-x64-system.exe` installs for all users.
  There is also a portable `QuillIDE-windows-x64.zip`. Installers are unsigned, so SmartScreen
  shows "Windows protected your PC": choose *More info*, then *Run anyway*.
- **macOS (Apple Silicon):** unzip `QuillIDE-macos-arm64.zip`. If macOS blocks it, right-click > Open.

Install [Python 3](https://www.python.org/downloads/) first (tick *Add python.exe to PATH* on Windows).
Building programs needs `clang`; on Windows it also needs `gcc` from a MinGW-w64 toolchain (such as w64devkit or winlibs) on `PATH`, which links the program.

## Privacy

Quill IDE sends nothing to its publisher, and telemetry is off. Some editor features contact third-party services such as npm; the [privacy policy](PRIVACY.md) lists them and how to turn them off.

## Build

Requires Node 24 (see VS Code's `.nvmrc`), pnpm 12, Python 3 and clang.

    scripts/setup.sh          # macOS / Linux / Git Bash
    scripts/setup.ps1         # Windows PowerShell (needs Git for Windows, VS C++ build tools)
    vscode/scripts/code.sh path/to/project      # Windows: vscode\scripts\code.bat

On macOS, sign the built app before running or zipping it, so `codesign --verify` passes (the Electron binary arrives only linker-signed):

    scripts/sign-mac.sh "../VSCode-darwin-arm64/Quill IDE.app"

The app icons in `overlay/resources/` (macOS `.icns`, Windows `.ico` and installer images, Linux `.png`) and the in-app logo are generated from `branding/logo.svg`. After changing the logo, run `node scripts/icons.mjs` on macOS, with Playwright's Chromium installed.

## Language server

`extensions/quill/server/quill_lsp.py` is a dependency-free LSP server that imports the bundled
Quill compiler, so its errors are the compiler's own. It provides diagnostics (syntax and type
errors as you type), completion (members through `self.`, variables, class names, generics such
as `List[int]`), hover, go to definition, signature help, document and workspace symbols.
`extensions/quill/client.js` is a small client that connects it to the editor.

Tests:

    python3 tests/test_lsp.py
    NODE_PATH=vscode/node_modules node tests/test_grammar.js

