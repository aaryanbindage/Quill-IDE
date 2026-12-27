#!/usr/bin/env bash
# Fetch VS Code (Code-OSS) at the pinned commit and apply the Quill changes.
# Works on macOS, Linux and Windows (Git Bash).
# Usage: scripts/prepare.sh [vscode-dir]
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
VS="${1:-$HERE/vscode}"

# The patches are made against this commit. To move to a newer VS Code, change it and
# regenerate the patches (see README).
VSCODE_COMMIT=a12f9b4ace7c6f1050023bdad733c2460bf8a555

if [ ! -d "$VS/.git" ]; then
  rm -rf "$VS"
  git init -q "$VS"
  git -C "$VS" config core.autocrlf false
  git -C "$VS" remote add origin https://github.com/microsoft/vscode.git
  git -C "$VS" fetch --depth 1 origin "$VSCODE_COMMIT" ||
    git -C "$VS" fetch --depth 1 git@github.com:microsoft/vscode.git "$VSCODE_COMMIT"
  # a shallow checkout can stumble on git-lfs; skip the filter
  git -C "$VS" -c filter.lfs.process= -c filter.lfs.smudge= -c filter.lfs.required=false \
      checkout -q --detach FETCH_HEAD
elif [ "$(git -C "$VS" rev-parse HEAD)" != "$VSCODE_COMMIT" ]; then
  echo "warning: $VS is at $(git -C "$VS" rev-parse --short HEAD), not the pinned ${VSCODE_COMMIT:0:12}" >&2
fi

# Quill's own files: the built-in extension, and new workbench source files.
rm -rf "$VS/extensions/quill"
cp -R "$HERE/extensions/quill" "$VS/extensions/quill"
rm -rf "$VS/extensions/quill/compiler/__pycache__" "$VS/extensions/quill/server/__pycache__"
cp -R "$HERE/overlay/." "$VS/"

# Put VS Code's own wording back before patching (a no-op on a fresh checkout), so the
# patches below always meet the text they were made against.
node "$HERE/scripts/rebrand.mjs" --undo "$VS"

# Changes to VS Code's own files.
for PATCH in "$HERE"/patches/*.patch; do
  NAME="$(basename "$PATCH")"
  if git -C "$VS" apply --check "$PATCH" 2>/dev/null; then
    git -C "$VS" apply "$PATCH"
    echo "applied $NAME"
  elif git -C "$VS" apply --reverse --check "$PATCH" 2>/dev/null; then
    echo "$NAME already applied"
  else
    echo "error: $NAME does not apply to $VS" >&2
    git -C "$VS" apply --check "$PATCH" || true
    exit 1
  fi
done
# Quill IDE's name in place of "VS Code" in everything people read. It parses TypeScript with
# VS Code's own copy, so on a fresh checkout it runs after `pnpm install` instead (setup.sh does).
if [ -d "$VS/node_modules/typescript" ]; then
  node "$HERE/scripts/rebrand.mjs" "$VS"
else
  echo "rebrand: runs after pnpm install"
fi
echo "Prepared $VS"
