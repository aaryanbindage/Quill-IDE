#!/bin/sh
# Ad-hoc signs a built Quill IDE.app so its signature covers the whole bundle.
# The Electron binary arrives only linker-signed, so `codesign --verify` fails with
# "code has no resources but signature indicates they must be present".
# Usage: scripts/sign-mac.sh "path/to/Quill IDE.app"
set -eu
APP="${1:?usage: sign-mac.sh path/to/Quill\ IDE.app}"
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
echo "Signed $APP"
