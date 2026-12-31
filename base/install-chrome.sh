#!/bin/bash
# Puts Chrome in the container: the version and the exact bytes that the image
# was built and tried with (/etc/chrome-pin), straight from Google.
#
# Chrome is not in the image, because Google's terms do not let others pass it
# on. So the first start downloads it (about 150 MB). The package is kept on
# /data, so the next container starts without a download, until an image with a
# newer Chrome.
#
# The checksum is looked at before every use, also of the kept package.
set -euo pipefail

read -r VERSION SHA256 < /etc/chrome-pin
KEEP="${CHROME_KEEP:-/data/chrome}"
APP=/opt/google/chrome
DEB="$KEEP/google-chrome-stable_${VERSION}_amd64.deb"
URL="${CHROME_URL:-https://dl.google.com/linux/chrome/deb/pool/main/g/google-chrome-stable/google-chrome-stable_${VERSION}_amd64.deb}"

if [ -x "$APP/chrome" ] && [ "$(cat "$APP/.pin" 2> /dev/null)" = "$VERSION $SHA256" ]; then
  exit 0
fi

right() { [ -f "$1" ] && [ ! -L "$1" ] && echo "$SHA256  $1" | sha256sum -c --status -; }

# Root's alone: nobody may swap the package between the check and its use.
[ -L "$KEEP" ] && rm -f "$KEEP"
install -d -o root -g root -m 700 "$KEEP"

if ! right "$DEB"; then
  echo "[Chrome] Downloading Google Chrome $VERSION from Google. By using it you agree to Google's terms: https://www.google.com/chrome/terms/"
  rm -f "$KEEP"/*.deb "$KEEP"/*.part
  if ! curl -fsSL --retry 3 --connect-timeout 20 --max-time 900 -o "$DEB.part" "$URL"; then
    echo "[FATAL] Chrome could not be downloaded from dl.google.com. The container needs the internet for its first start."
    exit 1
  fi
  if ! right "$DEB.part"; then
    rm -f "$DEB.part"
    echo "[FATAL] What dl.google.com sent is not the Chrome this image was made for (its checksum differs), so it is not used."
    exit 1
  fi
  mv -f "$DEB.part" "$DEB"
fi

# Earlier versions go.
find "$KEEP" -mindepth 1 -maxdepth 1 ! -path "$DEB" -exec rm -rf {} +

files=$(mktemp -d /opt/chrome.XXXXXX)
trap 'rm -rf "$files"' EXIT
dpkg-deb -x "$DEB" "$files"
rm -rf "$APP"
mkdir -p "$(dirname "$APP")"
mv "$files/opt/google/chrome" "$APP"
echo "$VERSION $SHA256" > "$APP/.pin"
echo "[Chrome] $(google-chrome-stable --version) is in place"
