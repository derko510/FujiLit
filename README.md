<p align="center">
  <img src="docs/images/icon.png" width="160" alt="FujiLit icon: a strip of film, half teal and half orange">
</p>

<h1 align="center">FujiLit: Film Simulation Recipes for Fujifilm Cameras</h1>

**FujiLit is a free Windows app for finding a Fujifilm film simulation recipe and loading it onto your camera over USB.** Browse recipes by photo, search for a look such as "snowboarding" or "night city", then send your favorites straight to the camera's custom slots. No typing settings into menus.

**Try it now:** the [live demo](https://fujilit.vercel.app) runs in your browser with a simulated camera. **Get it:** [download FujiLit for Windows](https://github.com/derko510/FujiLit/releases/latest/download/FujiLit.exe). It's one file of about 86 MB, with nothing to install.

<p align="center">
  <a href="https://fujilit.vercel.app"><img src="docs/images/browse.webp" width="900" alt="FujiLit showing a snowy mountain recipe and a row of similar looks"></a>
</p>

| What you can do | How it works |
| --- | --- |
| **Find a look** | Browse by photo and theme, or search by place, mood or film stock. |
| **Load it onto your camera** | Pick a slot, check exactly what will change, then load it over USB. |
| **Undo it** | FujiLit backs up your slots before it writes, so you can put them back. |
| **Keep your own** | Save favorites, and import a recipe from a screenshot. |
| **Look around without a camera** | Run `FujiLit.exe --mock` to try everything with a simulated one. |

<p align="center">
  <img src="docs/images/load.webp" width="900" alt="The camera bag, showing which recipe will replace which slot">
</p>

The pictures above are from the demo, which uses its own artwork and made-up recipes.

## Install

1. Download [`FujiLit.exe`](https://github.com/derko510/FujiLit/releases/latest/download/FujiLit.exe) and open it.
2. The app isn't code-signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.

It needs 64-bit Windows 10 (version 2004) or 11, and Microsoft's WebView2 Runtime, which Windows 11 already has. You need an internet connection to see photos.

## Connect your camera

On the camera, set the USB connection mode to **USB RAW CONV./BACKUP RESTORE**, then plug it in.

| Camera | Status |
| --- | --- |
| X-E5, firmware 1.12 | **Tested.** The only camera FujiLit has written to. |
| Other X-Trans IV, X-Trans V and newer GFX models | Should work, based on what other tools and owners report. FujiLit tells you when yours hasn't been tried. |
| X-T3, X-T30, X-T20 and older | Can't take recipes this way. |

Use it at your own risk, and keep the backup.

## Credits

The recipes and their photos come from [Fuji X Weekly](https://fujixweekly.com) by Ritchie Roesch and belong to their authors. FujiLit shows them with credit and links to each original post.

FujiLit is a personal project. It isn't affiliated with or endorsed by Fujifilm or Fuji X Weekly.

## Build it

With the .NET 8 SDK on Windows:

```powershell
pwsh -File publish.ps1
```

This runs the self-tests and writes `dist\FujiLit.exe`. The server and interface are in `xe5-studio`, the window is in `FujiLit.Desktop`, and an early iPhone version is in `ios`.
