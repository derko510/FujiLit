# FujiLit

A Windows app for Fujifilm film simulation recipes. Browse them by photo, search for a look ("snowboarding", "night city"), and load the ones you like onto your camera's custom slots over USB.

[Try the demo in your browser](https://derko510.github.io/demo/fujilit/) or [download FujiLit for Windows](https://github.com/derko510/FujiLit/releases/latest/download/FujiLit.exe).

## Install

1. Download `FujiLit.exe` (about 86 MB). There is nothing to install: it's one file.
2. Open it. The app isn't code-signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.

It needs 64-bit Windows 10 (version 2004) or 11, and Microsoft's WebView2 Runtime, which Windows 11 already has. You need an internet connection to see photos.

## Connect your camera

On the camera, set the USB connection mode to **USB RAW CONV./BACKUP RESTORE**, then plug it in. FujiLit shows what each slot will become before it writes anything, and backs up your slots first.

**FujiLit has only been used to write to an X-E5 (firmware 1.12).** Other X-Trans IV, X-Trans V and newer GFX models should work based on what other tools and owners report, and FujiLit tells you when yours hasn't been tried. Older models such as the X-T3, X-T30 and X-T20 can't take recipes this way. Use it at your own risk, and keep the backup.

You don't need a camera to browse. To try everything with a simulated one, run `FujiLit.exe --mock`.

## Credits

The recipes and their photos come from [Fuji X Weekly](https://fujixweekly.com) by Ritchie Roesch and belong to their authors. FujiLit shows them with credit and links to each original post. The browser demo uses its own artwork and made-up recipes.

FujiLit is a personal project. It isn't affiliated with or endorsed by Fujifilm or Fuji X Weekly.

## Build it

With the .NET 8 SDK on Windows:

```powershell
pwsh -File publish.ps1
```

This runs the self-tests and writes `dist\FujiLit.exe`. The server and interface are in `xe5-studio`, the window is in `FujiLit.Desktop`, and an early iPhone version is in `ios`.
