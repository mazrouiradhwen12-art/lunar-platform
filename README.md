# Lunar

Lunar is a compact Windows launcher built with C# and .NET 10.

## What it does

When opened, Lunar launches the official Lunar website in the user's default browser and then exits. The website displays a short installation thank-you screen when opened through the desktop app.

The launcher does not collect device information, use telemetry, or upload data.

## Windows installer

The installer is one file named Lunar-Setup.exe. It installs Lunar for the current Windows user, creates a Start menu shortcut, offers an optional desktop shortcut, and registers an uninstaller.

The app is published as a self-contained, trimmed, compressed single-file application for Windows x64 and x86. The .NET runtime is bundled.

## Build and release

Pushing to main runs the Windows packaging workflow. It publishes both architectures, builds the installer with Inno Setup, and attaches Lunar-Setup.exe to GitHub release v1.1.0.

Latest installer URL:
https://github.com/mazrouiradhwen12-art/lunar-platform/releases/latest/download/Lunar-Setup.exe

## Website

website/index.html is the public download page. It can be deployed to the existing Cloudflare Worker using Wrangler. The app opens the same site with the query parameter ?source=lunar-app to display the installation welcome screen.
