#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

command -v dotnet >/dev/null || { echo "ERRORE: installa .NET 10 SDK."; exit 1; }
command -v rpmbuild >/dev/null || { echo "ERRORE: installa rpm-build."; exit 1; }

VERSION="2.0.0"
RID="linux-x64"
PUBLISH="$ROOT/artifacts/$RID"
TOP="$HOME/rpmbuild"

echo "=== Lunar Desktop: pubblicazione Linux ==="
dotnet publish desktop/Lunar.Desktop.csproj -c Release -r "$RID" --self-contained true -o "$PUBLISH"
test -x "$PUBLISH/Lunar"

echo "=== Preparazione RPM ==="
mkdir -p "$TOP"/{BUILD,BUILDROOT,RPMS,SOURCES,SPECS,SRPMS}
tar -czf "$TOP/SOURCES/lunar-$VERSION.tar.gz" -C "$PUBLISH" .
install -m 0644 desktop/packaging/lunar.desktop "$TOP/SOURCES/lunar.desktop"
install -m 0644 desktop/packaging/lunar.svg "$TOP/SOURCES/lunar.svg"
rpmbuild -bb --define "_topdir $TOP" desktop/packaging/lunar.spec

mkdir -p "$ROOT/release"
find "$TOP/RPMS" -type f -name "lunar-$VERSION-*.rpm" -exec cp -f {} "$ROOT/release/" \;
echo "=== Pacchetto creato ==="
find "$ROOT/release" -maxdepth 1 -type f -name "*.rpm" -printf '%p (%s byte)\n'
sha256sum "$ROOT"/release/*.rpm > "$ROOT/release/SHA256SUMS"
