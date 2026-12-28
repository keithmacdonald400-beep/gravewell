# Changelog

Notable changes to Gravewell, newest first.

## 1.1.0 - 2026-12-28

### Added

- The installed Windows game now checks GitHub Releases for a newer version when it starts. It asks before it downloads an update. The download runs in the background. When the update is ready, pick "Install on next quit" or "Restart and install". When the game is offline, it starts as usual without a popup.
- The desktop window remembers its size, position and maximized state between runs.
- A "Download for Windows" link on the title screen. In the browser it opens a new tab. In the desktop app it opens the default Windows browser.

### Changed

- The Windows build is code-signed when the repository action secrets `WINDOWS_CSC_LINK` and `WINDOWS_CSC_KEY_PASSWORD` are set. Without them the build stays unsigned.
- Dependency versions are pinned with `package-lock.json`, and CI installs them with `npm ci`.
- The Windows smoke test now starts a new game, writes a save, restarts the game and loads the save with Continue.
- Each release now ships `latest.yml` and a blockmap file, so the installed game can update itself.

## 1.0.0 - 2026-12-27

### Added

- First Windows release: an installer with a desktop shortcut, a Start menu shortcut, an Apps & Features entry and an uninstaller.
- A plain zip of the same game files.
- F11 toggles between windowed and full screen.
- English-only Electron language files to keep the download smaller.
