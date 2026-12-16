# Lunar

Lunar is a compact Windows launcher for the official Lunar website.

## Windows installer

The installer is named `Lunar-Setup.exe`. It installs Lunar for the current Windows user, creates a Start menu shortcut, offers an optional desktop shortcut, and registers an uninstaller.

When launched, Lunar opens the official website in the default browser and shows the welcome screen. The launcher does not collect or transmit device information.

The app is published as a self-contained Windows x64 and x86 application. The .NET runtime is bundled.

## Build and release

Pushing to `main` runs the Windows packaging workflow. It publishes both architectures, builds the installer with Inno Setup, and attaches the installer to the GitHub release.

Latest installer:
https://github.com/mazrouiradhwen12-art/lunar-platform/releases/latest/download/Lunar-Setup.exe

## Website

https://quiet-pine-4913.mazroui-radhwen12.workers.dev/

The special welcome screen is selected by the `?source=lunar-app` query parameter. This is a convenience view, not secure proof of installation: anyone can copy the URL.

## Privacy

The launcher only opens the website. It does not read hardware details, collect telemetry, or upload device information.
