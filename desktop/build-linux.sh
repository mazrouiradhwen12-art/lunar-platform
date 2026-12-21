#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

command -v dotnet >/dev/null || { echo "ERRORE: installa .NET 10 SDK."; exit 1; }
command -v rpmbuild >/dev/null || { echo "ERRORE: installa rpm-build."; exit 1; }

VERSION="$(dotnet msbuild desktop/Lunar.Desktop.csproj -getProperty:Version | tail -n 1 | tr -d '\r')"
if [[ ! "$VERSION" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "ERRORE: versione progetto non SemVer: $VERSION"
  exit 1
fi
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
SPEC="$TOP/SPECS/lunar.spec"
sed "s/^Version:.*/Version:        $VERSION/; s#^Source0:.*#Source0:        lunar-$VERSION.tar.gz#" desktop/packaging/lunar.spec > "$SPEC"
rpmbuild -bb --define "_topdir $TOP" "$SPEC"

mkdir -p "$ROOT/release"
find "$TOP/RPMS" -type f -name "lunar-$VERSION-*.rpm" -exec cp -f {} "$ROOT/release/" \;
echo "=== Pacchetto creato ==="
find "$ROOT/release" -maxdepth 1 -type f -name "*.rpm" -printf '%p (%s byte)\n'
(cd "$ROOT/release" && sha256sum ./*.rpm > SHA256SUMS)
