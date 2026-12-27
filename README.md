# Gravewell

A dark fantasy dungeon crawl. Three floors, turn-based limb combat, blood circles, a hidden dark route, five classes, three endings, and One Chance mode.

## Download for Windows

Open the [Releases page](https://github.com/keithmacdonald400-beep/gravewell/releases/latest) and pick one file:

- **Gravewell-Setup-1.0.0.exe** — the installer. It unpacks the game (default folder: `%LOCALAPPDATA%\Programs\Gravewell`), adds a **Gravewell** shortcut on the desktop and in the Start menu, and adds Gravewell to Windows Settings > Apps.
  - To uninstall: open Settings > Apps > Installed apps > Gravewell > Uninstall, or run `Uninstall Gravewell.exe` in the game folder.
- **Gravewell-1.0.0-win-x64.zip** — the same game as plain files. Unzip it where you like and run `Gravewell.exe`.

The build is not code-signed, so Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**.

Press **F11** in the game to switch between windowed and full screen. Saves are kept in `%APPDATA%\Gravewell`.

## Play in the browser

https://keithmacdonald400-beep.github.io/gravewell/

## Build from source

```
npm install
npm start          # run the desktop app
npm run dist:win   # build the Windows installer and zip into dist/
```
