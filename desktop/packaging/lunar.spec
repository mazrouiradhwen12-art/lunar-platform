Name:           lunar
Version:        2.0.0
Release:        1%{?dist}
Summary:        Lunar Software Center
License:        LicenseRef-Proprietary
URL:            https://github.com/mazrouiradhwen12-art/lunar-platform
Source0:        lunar-2.0.0.tar.gz
BuildArch:      x86_64

Requires:       glibc >= 2.28
Requires:       libX11
Requires:       libX11-xcb
Requires:       libxcb
Requires:       libxkbcommon
Requires:       libXrandr
Requires:       libXcursor
Requires:       libXi
Requires:       libXext
Requires:       libICE
Requires:       libSM
Requires:       libXrender
Requires:       fontconfig
Requires:       mesa-libGL

%description
Lunar is a desktop software center for discovering, downloading and managing
software packages on supported desktop operating systems.

%prep

%build

%install
mkdir -p %{buildroot}/opt/lunar
tar -xzf %{SOURCE0} -C %{buildroot}/opt/lunar

# These are optional .NET diagnostics/debugger components, not application runtime
# dependencies. In particular, the tracing provider would add an unnecessary
# liblttng-ust.so.0 RPM requirement on Fedora/Nobara.
rm -f \
  %{buildroot}/opt/lunar/libcoreclrtraceptprovider.so \
  %{buildroot}/opt/lunar/createdump \
  %{buildroot}/opt/lunar/libmscordbi.so \
  %{buildroot}/opt/lunar/libmscordaccore.so

# The linux-x64 publish is the only payload packaged here. Remove Windows-only
# Avalonia/System.Windows assemblies if present; keep Microsoft.Win32.Primitives,
# which is a cross-platform .NET base-library assembly.
find %{buildroot}/opt/lunar -type f \\( \
  -name 'Avalonia.Win32*.dll' -o \
  -name 'System.Windows.*.dll' -o \
  -name 'Microsoft.Win32.*.dll' ! -name 'Microsoft.Win32.Primitives.dll' \
\\) -delete

chmod 0755 %{buildroot}/opt/lunar/Lunar
mkdir -p %{buildroot}/usr/bin
ln -s /opt/lunar/Lunar %{buildroot}/usr/bin/lunar
mkdir -p %{buildroot}/usr/share/applications
install -m 0644 %{_sourcedir}/lunar.desktop %{buildroot}/usr/share/applications/lunar.desktop
mkdir -p %{buildroot}/usr/share/icons/hicolor/scalable/apps
install -m 0644 %{_sourcedir}/lunar.svg %{buildroot}/usr/share/icons/hicolor/scalable/apps/lunar.svg

%files
/opt/lunar
/usr/bin/lunar
/usr/share/applications/lunar.desktop
/usr/share/icons/hicolor/scalable/apps/lunar.svg

%post
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || :
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || :
fi

%postun
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || :
fi

%changelog
* Fri Dec 18 2026 Lunar Project <noreply@example.invalid> - 2.0.0-1
- Initial RPM package for Lunar Desktop.
