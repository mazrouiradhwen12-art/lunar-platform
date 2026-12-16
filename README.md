# Lunar

Lunar is a native Windows desktop app built with C# and WPF.

## Windows installer

The installer is one file named Lunar-Setup.exe. It installs Lunar for the current Windows user, creates a Start menu shortcut, offers an optional desktop shortcut, and registers an uninstaller.

The app is published as a self-contained application for Windows x64 and x86. The .NET runtime is bundled, so users do not need to install .NET separately.

## Build and release

Pushing to main runs the Windows packaging workflow. It publishes both architectures, builds the installer with Inno Setup, and attaches Lunar-Setup.exe to the GitHub release v1.0.0.

Latest installer URL:
https://github.com/mazrouiradhwen12-art/lunar-platform/releases/latest/download/Lunar-Setup.exe

## Website

website/index.html is the public download page intended to be mounted at a download route on the existing Cloudflare Worker. It is not deployed to the live Worker automatically: the live Worker source is not present in this repository.

## Privacy

Info Me reads only the Windows PC name, PC model, Windows edition/version, and 32-bit/64-bit architecture. Those values are read locally and are not sent over the network. The app has no telemetry or account access.
