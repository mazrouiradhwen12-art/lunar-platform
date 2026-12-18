# Lunar Desktop 2.0

## Build locally

Requires the .NET 10 SDK.

### Windows
```powershell
dotnet restore .\Lunar.Desktop.csproj
dotnet run --project .\Lunar.Desktop.csproj
dotnet publish .\Lunar.Desktop.csproj -c Release -r win-x64 --self-contained true -o ..\artifacts\win-x64
```

### Fedora / Nobara
Install the .NET 10 SDK and RPM build tools, then run:

```bash
dotnet restore ./Lunar.Desktop.csproj
dotnet run --project ./Lunar.Desktop.csproj
./build-linux.sh
```

The build produces a self-contained client. Package size and native dependencies must be measured on each release candidate.

## Local data

Settings, favorites, download history, installed-version records and catalog cache live under the per-user Lunar application data directory. They are not uploaded to the catalog service.

## Installation behavior

- Downloads require HTTPS, a file name, and a 64-character SHA-256 digest.
- The downloaded package is verified before it is opened.
- Windows packages start the Windows setup.
- RPM packages are installed by the system package manager after user authorization.
- A Windows EXE selected on Linux can be started with Wine when Wine is already installed.
- Lunar does not install Wine or silently install updates.

Automatic update mode checks the catalog every six hours while Lunar is open and shows an in-app notification. It never downloads or installs an update without the user's confirmation.

The current implementation is a development build. Test upgrades, cancellation, package rollback, and real installs on disposable Windows and Fedora/Nobara test environments before publishing a stable release.
