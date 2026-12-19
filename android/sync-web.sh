#!/bin/sh
# Copies the LaserPrint interface (../leyprint) into the app's assets.
set -e
cd "$(dirname "$0")"
SRC=${SRC:-../web}
DEST=app/src/main/assets/www
rm -rf "$DEST" && mkdir -p "$DEST/icons"
cp "$SRC/index.html" "$DEST/"
cp -r "$SRC/css" "$SRC/js" "$SRC/lib" "$DEST/"
cp "$SRC/icons/icon.svg" "$DEST/icons/"
echo "Interface copiée dans $DEST"
