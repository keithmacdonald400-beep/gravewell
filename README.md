# Gravewell

A dark fantasy dungeon crawl. Three floors, turn-based limb combat, blood circles, a hidden dark route, five classes, three endings, and One Chance mode.

## Download for Windows

Open the [Releases page](https://github.com/keithmacdonald400-beep/gravewell/releases/latest) and pick one file. The page always has the newest version.

- **Gravewell-Setup-1.2.2.exe** — the installer. It unpacks the game (default folder: `%LOCALAPPDATA%\Programs\Gravewell`), adds a **Gravewell** shortcut on the desktop and in the Start menu, and adds Gravewell to Windows Settings > Apps.
  - To uninstall: open Settings > Apps > Installed apps > Gravewell > Uninstall, or run `Uninstall Gravewell.exe` in the game folder.
- **Gravewell-1.2.2-win-x64.zip** — the same game as plain files. Unzip it where you like and run `Gravewell.exe`.

If the build is not code-signed, Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**.

## Updates

The installed game checks GitHub Releases for a newer version when it starts. It asks before it downloads an update. When the update is ready, pick **Install on next quit** or **Restart and install**. When you are offline, the game starts as usual and shows no popup. The zip does not update itself; download a new zip from the Releases page.

## Notes

- The game window remembers its size, position and maximized state between runs.
- Foes and bosses watch for you: they see 6 tiles ahead in the direction they face and sense you within 2 tiles. A boss wakes and strikes when it notices you. Floor I starts in the castle yard outside the Gaol. No foe waits there, and none can enter.
- Press **F11** to switch between windowed and full screen.
- Saves are kept in `%APPDATA%\Gravewell`.
- See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Play in the browser

https://keithmacdonald400-beep.github.io/gravewell/

The **Download for Windows** link on the title screen opens a new tab in the browser. In the desktop app it opens your default Windows browser.

## Build from source

```
npm ci
npm start          # run the desktop app
npm run dist:win   # build the Windows installer and zip into dist/
```

Release notes for a version come from `CHANGELOG.md`. The publish job runs `node scripts/release-notes.mjs` to make the notes file for the release. To publish a release, bump `version` in `package.json` and add a section for it in `CHANGELOG.md`. The publish job fails if the version was already released from another commit, so one version number always means one build.

## Code signing (for maintainers)

The workflow signs the installer and `Gravewell.exe` when the repository has these action secrets under **Settings > Secrets and variables > Actions**:

- `WINDOWS_CSC_LINK` — a base64-encoded `.pfx` certificate file, or a path to the file.
- `WINDOWS_CSC_KEY_PASSWORD` — the password of the certificate.

A code-signing certificate comes from a certificate authority. Without those secrets the build stays unsigned, and Windows SmartScreen shows the warning above.
