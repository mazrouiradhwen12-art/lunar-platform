# Lunar

Lunar is a compact Windows x64 launcher for the official Lunar website.

## Windows installer

The installer is named `Lunar-Setup.exe`. It installs Lunar for the current Windows user, creates a Start menu shortcut, offers an optional desktop shortcut, and registers an uninstaller.

When launched, Lunar opens the official website in the default browser and shows the welcome screen.

The launcher is published as a native Windows x64 executable using .NET Native AOT. It does not bundle or require the .NET runtime. The app is intentionally x64-only to keep the installer small.

## Protected uninstall

The welcome screen includes an uninstall link. Windows launches the local Lunar executable through the `lunar://uninstall` protocol. The app displays two separate confirmation dialogs, then starts only the official Inno Setup uninstaller registered under Lunar's fixed product ID for the current Windows account.

The procedure checks both 64-bit and 32-bit per-user uninstall registry views, removes legacy .NET/WPF files during upgrades, and never searches for or deletes arbitrary folders. Repeated installations using the same installer ID are treated as one Inno Setup installation and are updated in place. Portable copies or installations belonging to other Windows accounts are not removed.

## Build and release

Pushing a normal commit to `main` builds the Windows installer and uploads it as an Actions artifact. A commit message containing `[release]` also publishes the versioned GitHub release.

Latest installer:
https://github.com/mazrouiradhwen12-art/lunar-platform/releases/latest/download/Lunar-Setup.exe

## Website

https://quiet-pine-4913.mazroui-radhwen12.workers.dev/

The special welcome screen is selected by the `?source=lunar-app` query parameter. This is a convenience view, not secure proof of installation: anyone can copy the URL.

## Privacy

The launcher only opens the website unless the user explicitly activates the uninstall protocol. It does not collect telemetry or upload device information.
