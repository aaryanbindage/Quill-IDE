"""quill web: websites written in Quill, and desktop apps made from them.

  quill web new mysite       a site project: src/site.ql, src/layout.ql, static/
  quill web build            compile and run the site, write HTML into dist/
  quill web serve            build, serve on http://localhost:8000, rebuild and reload on save
  quill web app              bundle dist/ as a desktop app in build/app/

A site is a Quill program that adds pages to a `Site` (bring std.web) and calls
publish(). Everything in static/ (CSS, JavaScript, images) is copied into dist/ as it is.

`quill web app` makes, for the platform it runs on (or --target):
  mac      Name.app with a native WebKit window, plus a zip
  windows  a folder with Name.exe, which opens the site in an Edge app window
           (built with MinGW gcc, on Windows or with x86_64-w64-mingw32-gcc elsewhere)
  linux    a folder with a launcher script and a .desktop file (Chromium, Chrome or
           Edge in app mode, else the default browser)
"""

import argparse
import http.server
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time

DIST = "dist"
STATIC = "static"
MARK_SITE = b"@@quill-web-site@@ "
MARK_FILE = b"@@quill-web-file@@ "
MARK_END = b"@@quill-web-end@@"


class WebError(Exception):
    pass


def add_parser(sub):
    sp = sub.add_parser("web", help="build websites in Quill and bundle them as desktop apps",
                        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ws = sp.add_subparsers(dest="web_cmd", required=True, metavar="command")
    p = ws.add_parser("new", help="create a site project in a new folder")
    p.add_argument("name")
    p = ws.add_parser("build", help="write the site into dist/")
    p.add_argument("file", nargs="?", help="the site's .ql file (default: the project's start module)")
    p.add_argument("-o", "--out", help=f"output folder (default: {DIST}/ in the project)")
    p = ws.add_parser("serve", help="preview the site, rebuilding and reloading on every save")
    p.add_argument("file", nargs="?")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--open", action="store_true", help="open the site in the browser")
    p = ws.add_parser("app", help="bundle the site as a desktop app")
    p.add_argument("file", nargs="?")
    p.add_argument("--target", choices=["mac", "windows", "linux"], default=host_target())
    p.add_argument("--name", help="app name (default: the name given to Site)")
    p.add_argument("--id", help="bundle identifier (default: dev.quill.<name>)")
    p.add_argument("--version", default=None, help="app version (default: the project's version)")
    p.add_argument("--icon", help="a square PNG, 512x512 or larger (default: static/icon.png if present)")
    p.add_argument("--size", default="1100x750", help="window size, WIDTHxHEIGHT")
    p.add_argument("-o", "--out", help="output folder (default: build/app in the project)")
    return sp


def version_text(v):
    if not v:
        return None
    return ".".join(str(x) for x in v) if isinstance(v, (tuple, list)) else str(v)


def host_target():
    if sys.platform == "darwin":
        return "mac"
    if sys.platform == "win32":
        return "windows"
    return "linux"


# ───────────────────────────── project ─────────────────────────────

class Project:
    def __init__(self, file):
        import quillpkg
        self.version = "1.0.0"
        if file:
            self.entry = os.path.abspath(file)
            root = quillpkg.find_project(os.path.dirname(self.entry))
            self.root = root or os.path.dirname(self.entry)
            if root:
                self.version = version_text(quillpkg.load_manifest(root).version) or self.version
        else:
            try:
                self.entry, m = quillpkg.default_entry()
            except quillpkg.PackageError as e:
                raise WebError(str(e))
            self.root, self.version = m.dir, version_text(m.version) or self.version
        self.static = os.path.join(self.root, STATIC)
        self.dist = os.path.join(self.root, DIST)

    def watched(self):
        """Every file whose change means the site must be rebuilt."""
        out = {}
        for d, dirs, files in os.walk(self.root):
            dirs[:] = [x for x in dirs if not x.startswith(".") and x not in (DIST, "build", "node_modules")]
            in_static = os.path.relpath(d, self.root).split(os.sep)[0] == STATIC
            for f in files:
                if in_static or f.endswith(".ql") or f == "quill.pkg":
                    p = os.path.join(d, f)
                    try:
                        out[p] = os.stat(p).st_mtime_ns
                    except OSError:
                        pass
        return out


def run_site(entry):
    """Compile and run the site program; return (site name, [(path, bytes)], other output)."""
    import quill
    with tempfile.TemporaryDirectory() as d:
        try:
            exe = quill.build(entry, os.path.join(d, "site"))
        except SystemExit:
            raise WebError("the site did not compile (see the error above)")
        r = subprocess.run([exe], capture_output=True)
    if r.returncode:
        sys.stderr.write(r.stderr.decode("utf-8", "replace"))
        raise WebError(f"the site program stopped with exit code {r.returncode}")
    sys.stderr.write(r.stderr.decode("utf-8", "replace"))
    return parse_output(r.stdout)


def parse_output(out):
    name, files, other, i = None, [], [], 0
    while i < len(out):
        nl = out.find(b"\n", i)
        line = out[i:] if nl < 0 else out[i:nl]
        nxt = len(out) if nl < 0 else nl + 1
        if line.startswith(MARK_SITE):
            name = line[len(MARK_SITE):].decode("utf-8", "replace").strip()
        elif line.startswith(MARK_FILE):
            size, _, path = line[len(MARK_FILE):].decode("utf-8").partition(" ")
            n = int(size)
            files.append((path, out[nxt:nxt + n]))
            nxt += n + 1          # print() adds a newline after the content
        elif line == MARK_END:
            pass
        else:
            other.append(line.decode("utf-8", "replace"))
        i = nxt
    if name is None:
        raise WebError("the program did not publish a site: create a Site, add pages and call site.publish()")
    for path, _ in files:
        parts = path.split("/")
        if not path or path.startswith("/") or ".." in parts or "\\" in path or ":" in path:
            raise WebError(f"bad page path {path!r}")
    return name, files, other


def build(project, out=None, quiet=False):
    """Writes the site into out (default dist/). Returns the site's name."""
    out = os.path.abspath(out or project.dist)
    name, files, other = run_site(project.entry)
    for line in other:
        print(line)
    tmp = out + ".tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    if os.path.isdir(project.static):
        shutil.copytree(project.static, tmp, ignore=shutil.ignore_patterns(".*"))
    else:
        os.makedirs(tmp)
    for path, data in files:
        dest = os.path.join(tmp, *path.split("/"))
        if os.path.exists(dest) and not quiet:
            print(f"note: {path} from the program replaces static/{path}")
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as f:
            f.write(data)
    if not os.path.exists(os.path.join(tmp, "index.html")):
        shutil.rmtree(tmp, ignore_errors=True)
        raise WebError("the site has no index.html: add site.page(\"index.html\", ...)")
    shutil.rmtree(out, ignore_errors=True)
    os.replace(tmp, out)
    if not quiet:
        print(f"built {name}: {len(files)} page(s) into {os.path.relpath(out)}")
    return name


# ───────────────────────────── new ─────────────────────────────

SITE_TEMPLATE = '''bring std.web
bring layout

class Main:
    static def main():
        site = new Site("{title}")

        features = ["Pages are Quill code", "Text is escaped for you", "One command makes a desktop app"]
        home = Html.div().cls("hero")
        home.add(Html.h1("{title}"))
        home.add(Html.p("A website written in Quill."))
        home.add(Html.ul(features))
        home.add(Html.button("Clicked 0 times").id("counter"))
        site.page("index.html", Layout.page("Home", home))

        about = Html.div()
        about.add(Html.h1("About"))
        about.add(Html.p("Edit src/site.ql and save: quill web serve rebuilds and reloads the page."))
        about.add(Html.p("Put CSS, JavaScript and images in static/."))
        site.page("about.html", Layout.page("About", about))

        site.publish()
'''

LAYOUT_TEMPLATE = '''bring std.web

class Layout:
    # the frame every page shares: head, navigation and footer
    static def page(title: str, content: Element) -> str:
        nav = Html.el("nav")
        nav.add(Html.a("index.html", "Home"))
        nav.add(Html.a("about.html", "About"))
        main = Html.el("main").add(content)
        footer = Html.el("footer").text("Made with Quill")
        head = Html.stylesheet("style.css") + Html.script("app.js")
        return Html.document(title + " - {title}", head, nav.render() + main.render() + footer.render())
'''

STYLE_TEMPLATE = '''*, *::before, *::after { box-sizing: border-box; }
:root { color-scheme: light dark; --accent: #3574f0; }
body {
  margin: 0; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif;
  display: flex; flex-direction: column; min-height: 100vh;
}
nav { display: flex; gap: 20px; padding: 14px 28px; border-bottom: 1px solid #8884; }
nav a { color: inherit; text-decoration: none; font-weight: 600; }
nav a:hover { color: var(--accent); }
main { flex: 1; width: min(760px, 100% - 48px); margin: 40px auto; }
.hero h1 { font-size: 44px; margin: 0 0 8px; }
button {
  font: inherit; padding: 8px 18px; border: 0; border-radius: 8px;
  background: var(--accent); color: white; cursor: pointer;
}
button:hover { filter: brightness(1.1); }
footer { padding: 14px 28px; opacity: .6; font-size: 14px; }
'''

SCRIPT_TEMPLATE = '''// Plain JavaScript for the browser. Quill builds the pages; this runs in them.
document.addEventListener("DOMContentLoaded", () => {
  const button = document.getElementById("counter");
  if (!button) return;
  let clicks = 0;
  button.addEventListener("click", () => {
    clicks += 1;
    button.textContent = `Clicked ${clicks} time${clicks === 1 ? "" : "s"}`;
  });
});
'''


def cmd_new(name):
    import quillpkg
    dest = quillpkg.cmd_new(name)
    os.remove(os.path.join(dest, "src", "main.ql"))
    with open(os.path.join(dest, "quill.pkg"), encoding="utf-8") as f:
        manifest = f.read().replace("start main", "start site")
    title = name.replace("_", " ").title()
    files = {
        "quill.pkg": manifest,
        "src/site.ql": SITE_TEMPLATE.format(title=title),
        "src/layout.ql": LAYOUT_TEMPLATE.format(title=title),
        "static/style.css": STYLE_TEMPLATE,
        "static/app.js": SCRIPT_TEMPLATE,
        ".gitignore": ".quill/\nbuild/\ndist/\n",
    }
    for rel, text in files.items():
        p = os.path.join(dest, *rel.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    print(f"created {os.path.relpath(dest)}")
    print(f"  cd {os.path.relpath(dest)}")
    print("  quill web serve     # preview at http://localhost:8000")
    print("  quill web app       # bundle as a desktop app")
    return 0


# ───────────────────────────── serve ─────────────────────────────

RELOAD_SCRIPT = b'''<script>(() => {
  let seen = null;
  const box = document.createElement("pre");
  box.style.cssText = "position:fixed;inset:auto 16px 16px 16px;margin:0;padding:14px;max-height:50vh;overflow:auto;"
    + "background:#2b1d1d;color:#ffb4b4;font:13px/1.5 ui-monospace,monospace;border-radius:8px;z-index:2147483647;"
    + "white-space:pre-wrap;box-shadow:0 8px 30px #0006;display:none";
  addEventListener("DOMContentLoaded", () => document.body.appendChild(box));
  async function poll() {
    try {
      const s = await (await fetch("/__quill/status", {cache: "no-store"})).json();
      if (seen !== null && s.version !== seen) return location.reload();
      seen = s.version;
      box.textContent = s.error ? "quill web: the site did not build\\n\\n" + s.error : "";
      box.style.display = s.error ? "block" : "none";
    } catch (e) {}
    setTimeout(poll, 600);
  }
  poll();
})();</script>'''


class DevState:
    def __init__(self):
        self.version = 0
        self.error = ""
        self.lock = threading.Lock()


def rebuild(project, state):
    import io
    import contextlib
    err = io.StringIO()
    t0 = time.time()
    try:
        with contextlib.redirect_stderr(err):
            name = build(project, quiet=True)
        with state.lock:
            state.version += 1
            state.error = ""
        msg = err.getvalue().strip()
        if msg:
            print(msg, file=sys.stderr)
        print(f"[{time.strftime('%H:%M:%S')}] rebuilt {name} in {time.time() - t0:.1f}s", flush=True)
    except WebError as e:
        detail = (err.getvalue().strip() + "\n" + str(e)).strip()
        with state.lock:
            state.error = detail
        print(f"[{time.strftime('%H:%M:%S')}] build failed:\n{detail}", file=sys.stderr)


def make_handler(project, state):
    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=project.dist, **kw)

        def log_message(self, *a):
            pass

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def do_GET(self):
            if self.path.startswith("/__quill/status"):
                with state.lock:
                    body = json.dumps({"version": state.version, "error": state.error}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            path = self.translate_path(self.path)
            if os.path.isdir(path):
                path = os.path.join(path, "index.html")
            if path.endswith((".html", ".htm")) and os.path.isfile(path):
                with open(path, "rb") as f:
                    data = f.read()
                at = data.lower().rfind(b"</body>")
                data = data[:at] + RELOAD_SCRIPT + data[at:] if at >= 0 else data + RELOAD_SCRIPT
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            super().do_GET()
    return Handler


def cmd_serve(project, port, open_browser):
    state = DevState()
    rebuild(project, state)
    if not os.path.isdir(project.dist):
        os.makedirs(project.dist)
    try:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), make_handler(project, state))
    except OSError as e:
        raise WebError(f"cannot listen on port {port} ({e.strerror}); try --port {port + 1}")
    url = f"http://localhost:{port}/"
    print(f"serving {url}  (Ctrl+C to stop)", flush=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    if open_browser:
        import webbrowser
        webbrowser.open(url)
    seen = project.watched()
    try:
        while True:
            time.sleep(0.4)
            now = project.watched()
            if now != seen:
                time.sleep(0.15)          # let the editor finish writing
                seen = project.watched()
                rebuild(project, state)
    except KeyboardInterrupt:
        print()
    finally:
        server.shutdown()
    return 0


# ───────────────────────────── app ─────────────────────────────

MAC_LAUNCHER = r'''
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

@interface QuillApp : NSObject <NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate>
@property (strong) NSWindow *window;
@property (strong) WKWebView *web;
@end

@implementation QuillApp
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    NSString *name = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleName"];
    NSURL *site = [[[NSBundle mainBundle] resourceURL] URLByAppendingPathComponent:@"site" isDirectory:YES];
    NSURL *index = [site URLByAppendingPathComponent:@"index.html"];

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    [cfg.preferences setValue:@YES forKey:@"allowFileAccessFromFileURLs"];
    self.web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, QUILL_W, QUILL_H) configuration:cfg];
    self.web.navigationDelegate = self;
    self.web.UIDelegate = self;
    self.web.allowsBackForwardNavigationGestures = YES;
    if (@available(macOS 13.3, *)) { self.web.inspectable = YES; }

    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, QUILL_W, QUILL_H)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = name;
    self.window.contentView = self.web;
    self.window.minSize = NSMakeSize(360, 240);
    [self.window center];
    [self.window setFrameAutosaveName:@"main"];
    [self.window makeKeyAndOrderFront:nil];
    [self.web loadFileURL:index allowingReadAccessToURL:site];
    [NSApp activateIgnoringOtherApps:YES];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }

// the page's title becomes the window title
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)nav {
    if (web.title.length) self.window.title = web.title;
}

// links to the web open in the browser; the site's own pages stay in the window
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *url = action.request.URL;
    if (![url.scheme isEqualToString:@"file"] && ![url.scheme isEqualToString:@"about"] && ![url.scheme isEqualToString:@"data"]) {
        [[NSWorkspace sharedWorkspace] openURL:url];
        decide(WKNavigationActionPolicyCancel);
        return;
    }
    decide(WKNavigationActionPolicyAllow);
}

// target="_blank" and window.open
- (WKWebView *)webView:(WKWebView *)web createWebViewWithConfiguration:(WKWebViewConfiguration *)cfg
    forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    NSURL *url = action.request.URL;
    if ([url.scheme isEqualToString:@"file"]) [web loadRequest:action.request];
    else if (url) [[NSWorkspace sharedWorkspace] openURL:url];
    return nil;
}

- (void)webView:(WKWebView *)web runJavaScriptAlertPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))done {
    NSAlert *a = [[NSAlert alloc] init];
    a.messageText = message;
    [a beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) { done(); }];
}

- (void)webView:(WKWebView *)web runJavaScriptConfirmPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))done {
    NSAlert *a = [[NSAlert alloc] init];
    a.messageText = message;
    [a addButtonWithTitle:@"OK"];
    [a addButtonWithTitle:@"Cancel"];
    [a beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse r) { done(r == NSAlertFirstButtonReturn); }];
}

- (void)reload:(id)sender { [self.web reload]; }
- (void)goBack:(id)sender { [self.web goBack]; }
- (void)goForward:(id)sender { [self.web goForward]; }
@end

static NSMenuItem *item(NSString *title, SEL action, NSString *key) {
    return [[NSMenuItem alloc] initWithTitle:title action:action keyEquivalent:key];
}

static void addMenu(NSMenu *bar, NSString *title, NSArray<NSMenuItem *> *items) {
    NSMenuItem *top = [[NSMenuItem alloc] init];
    NSMenu *menu = [[NSMenu alloc] initWithTitle:title];
    for (NSMenuItem *i in items) [menu addItem:i];
    top.submenu = menu;
    [bar addItem:top];
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        app.activationPolicy = NSApplicationActivationPolicyRegular;
        QuillApp *delegate = [[QuillApp alloc] init];
        app.delegate = delegate;

        NSString *name = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleName"];
        NSMenu *bar = [[NSMenu alloc] init];
        NSMenuItem *hideOthers = item(@"Hide Others", @selector(hideOtherApplications:), @"h");
        hideOthers.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
        addMenu(bar, name, @[
            item([@"About " stringByAppendingString:name], @selector(orderFrontStandardAboutPanel:), @""),
            [NSMenuItem separatorItem],
            item([@"Hide " stringByAppendingString:name], @selector(hide:), @"h"),
            hideOthers,
            item(@"Show All", @selector(unhideAllApplications:), @""),
            [NSMenuItem separatorItem],
            item([@"Quit " stringByAppendingString:name], @selector(terminate:), @"q")]);
        NSMenuItem *redo = item(@"Redo", @selector(redo:), @"z");
        redo.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
        addMenu(bar, @"Edit", @[
            item(@"Undo", @selector(undo:), @"z"), redo, [NSMenuItem separatorItem],
            item(@"Cut", @selector(cut:), @"x"), item(@"Copy", @selector(copy:), @"c"),
            item(@"Paste", @selector(paste:), @"v"), item(@"Select All", @selector(selectAll:), @"a")]);
        NSMenuItem *full = item(@"Enter Full Screen", @selector(toggleFullScreen:), @"f");
        full.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagControl;
        addMenu(bar, @"View", @[
            item(@"Reload", @selector(reload:), @"r"), item(@"Back", @selector(goBack:), @"["),
            item(@"Forward", @selector(goForward:), @"]"), [NSMenuItem separatorItem], full]);
        NSMenu *windowMenu = [[NSMenu alloc] initWithTitle:@"Window"];
        [windowMenu addItem:item(@"Minimize", @selector(performMiniaturize:), @"m")];
        [windowMenu addItem:item(@"Zoom", @selector(performZoom:), @"")];
        [windowMenu addItem:item(@"Close", @selector(performClose:), @"w")];
        NSMenuItem *windowTop = [[NSMenuItem alloc] init];
        windowTop.submenu = windowMenu;
        [bar addItem:windowTop];
        app.windowsMenu = windowMenu;
        app.mainMenu = bar;
        [app run];
    }
    return 0;
}
'''

WIN_LAUNCHER = r'''
// Opens the bundled site in a Microsoft Edge app window (Edge ships with Windows 10 and 11).
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <wchar.h>

static const wchar_t *APP_NAME = L"QUILL_NAME";

static int exists(const wchar_t *p) {
    DWORD a = GetFileAttributesW(p);
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

static int find_edge(wchar_t *out, DWORD n) {
    const wchar_t *key = L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe";
    HKEY roots[2] = {HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    for (int i = 0; i < 2; i++) {
        DWORD size = n * sizeof(wchar_t);
        if (RegGetValueW(roots[i], key, NULL, RRF_RT_REG_SZ, NULL, out, &size) == ERROR_SUCCESS && exists(out)) return 1;
    }
    const wchar_t *envs[3] = {L"ProgramFiles(x86)", L"ProgramFiles", L"LOCALAPPDATA"};
    for (int i = 0; i < 3; i++) {
        wchar_t base[MAX_PATH];
        if (!GetEnvironmentVariableW(envs[i], base, MAX_PATH)) continue;
        _snwprintf(out, n, L"%ls\\Microsoft\\Edge\\Application\\msedge.exe", base);
        if (exists(out)) return 1;
    }
    return 0;
}

// file:///C:/path/with%20spaces/site/index.html
static void file_url(const wchar_t *path, wchar_t *out, size_t n) {
    size_t k = (size_t)_snwprintf(out, n, L"file:///");
    for (const wchar_t *p = path; *p && k + 4 < n; p++) {
        wchar_t c = *p;
        if (c == L'\\') out[k++] = L'/';
        else if (c == L' ' || c == L'#' || c == L'%' || c == L'?') k += (size_t)_snwprintf(out + k, n - k, L"%%%02X", (unsigned)c);
        else out[k++] = c;
    }
    out[k] = 0;
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR cmd, int show) {
    wchar_t exe[MAX_PATH], index[MAX_PATH], url[4 * MAX_PATH], edge[MAX_PATH], data[MAX_PATH], args[8 * MAX_PATH];
    GetModuleFileNameW(NULL, exe, MAX_PATH);
    wchar_t *slash = wcsrchr(exe, L'\\');
    if (slash) *slash = 0;
    _snwprintf(index, MAX_PATH, L"%ls\\site\\index.html", exe);
    if (!exists(index)) {
        MessageBoxW(NULL, L"The site folder is missing. Keep the site folder next to this program.", APP_NAME, MB_ICONERROR);
        return 1;
    }
    file_url(index, url, sizeof url / sizeof *url);
    if (!find_edge(edge, MAX_PATH)) {
        ShellExecuteW(NULL, L"open", url, NULL, NULL, SW_SHOWNORMAL);
        return 0;
    }
    wchar_t local[MAX_PATH];
    if (SHGetFolderPathW(NULL, CSIDL_LOCAL_APPDATA, NULL, 0, local) != S_OK) wcscpy(local, exe);
    _snwprintf(data, MAX_PATH, L"%ls\\QUILL_ID\\WebView", local);
    _snwprintf(args, sizeof args / sizeof *args,
        L"\"%ls\" --app=\"%ls\" --user-data-dir=\"%ls\" --window-size=QUILL_W,QUILL_H "
        L"--no-first-run --no-default-browser-check --allow-file-access-from-files", edge, url, data);
    STARTUPINFOW si = {sizeof si};
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(edge, args, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) {
        ShellExecuteW(NULL, L"open", url, NULL, NULL, SW_SHOWNORMAL);
        return 0;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 0;
}
'''

LINUX_LAUNCHER = '''#!/bin/sh
# Opens the bundled site in a browser app window.
here="$(cd "$(dirname "$0")" && pwd)"
url="file://$here/site/index.html"
data="${XDG_DATA_HOME:-$HOME/.local/share}/QUILL_ID"
for b in chromium chromium-browser google-chrome google-chrome-stable microsoft-edge brave-browser; do
  if command -v "$b" >/dev/null 2>&1; then
    exec "$b" --app="$url" --user-data-dir="$data" --window-size=QUILL_W,QUILL_H --no-first-run --allow-file-access-from-files
  fi
done
exec xdg-open "$url"
'''


def file_name(name):
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name).strip(" .")
    return clean or "Site"


def make_icns(png, dest_dir):
    """A .icns from a PNG with sips and iconutil (both ship with macOS)."""
    iconset = os.path.join(dest_dir, "AppIcon.iconset")
    os.makedirs(iconset)
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            px = size * scale
            suffix = "" if scale == 1 else "@2x"
            out = os.path.join(iconset, f"icon_{size}x{size}{suffix}.png")
            r = subprocess.run(["sips", "-z", str(px), str(px), png, "--out", out], capture_output=True)
            if r.returncode:
                raise WebError(f"cannot read the icon {png}: {r.stderr.decode().strip()}")
    icns = os.path.join(dest_dir, "AppIcon.icns")
    r = subprocess.run(["iconutil", "-c", "icns", iconset, "-o", icns], capture_output=True)
    shutil.rmtree(iconset)
    if r.returncode:
        raise WebError(f"iconutil failed: {r.stderr.decode().strip()}")
    return icns


def bundle_mac(o):
    if sys.platform != "darwin":
        raise WebError("a Mac app can only be built on macOS (it needs clang with the macOS SDK)")
    app = os.path.join(o.out, o.file_name + ".app")
    shutil.rmtree(app, ignore_errors=True)
    contents = os.path.join(app, "Contents")
    os.makedirs(os.path.join(contents, "MacOS"))
    res = os.path.join(contents, "Resources")
    shutil.copytree(o.site, os.path.join(res, "site"))
    exe_name = re.sub(r"[^A-Za-z0-9_-]", "", o.file_name) or "site"
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "main.m")
        with open(src, "w") as f:
            f.write(MAC_LAUNCHER.replace("QUILL_W", str(o.width)).replace("QUILL_H", str(o.height)))
        exe = os.path.join(contents, "MacOS", exe_name)
        r = subprocess.run(["clang", "-fobjc-arc", "-O2", "-mmacosx-version-min=11.0", "-arch", "arm64", "-arch", "x86_64",
                            src, "-o", exe, "-framework", "Cocoa", "-framework", "WebKit"], capture_output=True, text=True)
        if r.returncode:
            raise WebError("clang could not build the app window:\n" + r.stderr)
        icon = None
        if o.icon:
            icon = make_icns(o.icon, d)
            shutil.copy(icon, os.path.join(res, "AppIcon.icns"))
    info = {
        "CFBundleName": o.name, "CFBundleDisplayName": o.name, "CFBundleIdentifier": o.id,
        "CFBundleExecutable": exe_name, "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": o.version, "CFBundleVersion": o.version,
        "CFBundleInfoDictionaryVersion": "6.0", "LSMinimumSystemVersion": "11.0",
        "NSHighResolutionCapable": True, "NSPrincipalClass": "NSApplication",
        "LSApplicationCategoryType": "public.app-category.productivity",
    }
    if icon:
        info["CFBundleIconFile"] = "AppIcon"
    with open(os.path.join(contents, "Info.plist"), "wb") as f:
        plistlib.dump(info, f)
    # an ad-hoc signature, so the app runs on Apple Silicon and keeps its permissions
    subprocess.run(["codesign", "--force", "--deep", "--sign", "-", app], capture_output=True)
    zip_path = os.path.join(o.out, f"{o.file_name}-macos.zip")
    if os.path.exists(zip_path):
        os.remove(zip_path)
    subprocess.run(["ditto", "-c", "-k", "--keepParent", app, zip_path], check=True)
    return [app, zip_path]


def windows_compiler():
    if sys.platform == "win32":
        return shutil.which("gcc")
    return shutil.which("x86_64-w64-mingw32-gcc")


def bundle_windows(o):
    cc = windows_compiler()
    if not cc:
        hint = ("install MinGW-w64 gcc (the toolchain Quill already uses on Windows) and put it on PATH"
                if sys.platform == "win32" else
                "install a MinGW-w64 cross compiler (brew install mingw-w64, or apt install gcc-mingw-w64-x86-64)")
        raise WebError(f"building the Windows launcher needs gcc for Windows: {hint}")
    folder = os.path.join(o.out, o.file_name)
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    shutil.copytree(o.site, os.path.join(folder, "site"))
    c_name = o.name.replace("\\", "\\\\").replace('"', '\\"')
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "launcher.c")
        with open(src, "w", encoding="utf-8") as f:
            f.write(WIN_LAUNCHER.replace("QUILL_NAME", c_name).replace("QUILL_ID", o.id)
                    .replace("QUILL_W", str(o.width)).replace("QUILL_H", str(o.height)))
        objs = []
        windres = shutil.which("windres" if sys.platform == "win32" else "x86_64-w64-mingw32-windres")
        if o.icon and windres:
            ico = os.path.join(d, "app.ico")
            png_to_ico(o.icon, ico)
            rc = os.path.join(d, "app.rc")
            with open(rc, "w") as f:
                f.write('1 ICON "app.ico"\n')
            res = os.path.join(d, "app.o")
            r = subprocess.run([windres, rc, "-O", "coff", "-o", res], capture_output=True, text=True, cwd=d)
            if r.returncode == 0:
                objs.append(res)
        exe = os.path.join(folder, o.file_name + ".exe")
        r = subprocess.run([cc, "-municode", "-mwindows", "-O2", "-s", src, *objs, "-o", exe,
                            "-lshell32", "-ladvapi32"], capture_output=True, text=True)
        if r.returncode:
            raise WebError("gcc could not build the Windows launcher:\n" + r.stderr)
    zip_path = shutil.make_archive(os.path.join(o.out, f"{o.file_name}-windows"), "zip", o.out, o.file_name)
    return [folder, zip_path]


def png_to_ico(png, ico):
    """A .ico that holds the PNG as it is (Windows Vista and later read PNG icons)."""
    import struct
    with open(png, "rb") as f:
        data = f.read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise WebError(f"{png} is not a PNG")
    w, h = struct.unpack(">II", data[16:24])
    with open(ico, "wb") as f:
        f.write(struct.pack("<HHH", 0, 1, 1))
        f.write(struct.pack("<BBBBHHII", w if w < 256 else 0, h if h < 256 else 0, 0, 0, 1, 32, len(data), 22))
        f.write(data)


def bundle_linux(o):
    folder = os.path.join(o.out, o.file_name)
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    shutil.copytree(o.site, os.path.join(folder, "site"))
    script_name = re.sub(r"[^A-Za-z0-9_-]", "-", o.file_name).lower()
    launcher = os.path.join(folder, script_name)
    with open(launcher, "w", newline="\n") as f:
        f.write(LINUX_LAUNCHER.replace("QUILL_ID", o.id).replace("QUILL_W", str(o.width)).replace("QUILL_H", str(o.height)))
    os.chmod(launcher, 0o755)
    icon_line = ""
    if o.icon:
        shutil.copy(o.icon, os.path.join(folder, "icon.png"))
        icon_line = "Icon=icon.png\n"
    with open(os.path.join(folder, script_name + ".desktop"), "w", newline="\n") as f:
        f.write(f"[Desktop Entry]\nType=Application\nName={o.name}\nExec=sh -c '\"$(dirname \"%k\")/{script_name}\"'\n"
                f"{icon_line}Terminal=false\nCategories=Utility;\n")
    archive = shutil.make_archive(os.path.join(o.out, f"{o.file_name}-linux"), "gztar", o.out, o.file_name)
    return [folder, archive]


def cmd_app(project, a):
    m = re.fullmatch(r"(\d+)x(\d+)", a.size)
    if not m:
        raise WebError("--size must look like 1100x750")
    with tempfile.TemporaryDirectory() as d:
        site = os.path.join(d, "site")
        name = build(project, site, quiet=True)
        o = argparse.Namespace()
        o.site = site
        o.name = a.name or name
        o.file_name = file_name(o.name)
        o.id = a.id or "dev.quill." + (re.sub(r"[^A-Za-z0-9]", "", o.name).lower() or "site")
        if not re.fullmatch(r"[A-Za-z0-9.-]+", o.id):
            raise WebError("--id may only contain letters, digits, dots and hyphens")
        o.version = a.version or project.version
        o.width, o.height = int(m.group(1)), int(m.group(2))
        icon = a.icon or os.path.join(project.static, "icon.png")
        o.icon = os.path.abspath(icon) if os.path.isfile(icon) else None
        if a.icon and not o.icon:
            raise WebError(f"no icon at {a.icon}")
        o.out = os.path.abspath(a.out or os.path.join(project.root, "build", "app"))
        os.makedirs(o.out, exist_ok=True)
        made = {"mac": bundle_mac, "windows": bundle_windows, "linux": bundle_linux}[a.target](o)
    print(f"bundled {o.name} for {a.target}:")
    for p in made:
        print("  " + os.path.relpath(p))
    return 0


def run(a):
    try:
        if a.web_cmd == "new":
            return cmd_new(a.name)
        project = Project(a.file)
        if a.web_cmd == "build":
            build(project, a.out)
            return 0
        if a.web_cmd == "serve":
            return cmd_serve(project, a.port, a.open)
        return cmd_app(project, a)
    except WebError as e:
        print(f"quill web: {e}", file=sys.stderr)
        return 1
    except Exception as e:
        import quillpkg
        if isinstance(e, quillpkg.PackageError):
            print(f"quill web: {e}", file=sys.stderr)
            return 1
        raise
