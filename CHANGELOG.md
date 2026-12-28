# Changelog

Notable changes to Gravewell, newest first.

## 1.2.0 - 2026-12-28

### Added

- Foes now watch for you. A foe sees up to 6 tiles ahead in the direction it faces, and it senses you within 2 tiles on any side. When it senses you behind its back, it turns around slowly, so you have time to run. A foe that spots you hunts you across the castle and attacks when it reaches you. After you flee a fight, foes are dazed for a moment.
- Floor I now starts outside, in the castle yard beside the Ember Altar. The yard is safe: no monster spawns there and none can enter it. Walk through the gate to go inside the Gaol.
- A small arrow shows which way each monster faces. A red ! marks a monster that is hunting you, and a gold ring shows a monster turning toward you.

## 1.1.1 - 2026-12-28

### Changed

- No gameplay changes. This release only cleans up the release notes and the build process.

## 1.1.0 - 2026-12-28

### Added

- The installed Windows game now checks GitHub Releases for a newer version when it starts. It asks before it downloads an update. The download runs in the background. When the update is ready, pick "Install on next quit" or "Restart and install". When the game is offline, it starts as usual without a popup.
- The desktop window remembers its size, position and maximized state between runs.
- A "Download for Windows" link on the title screen. In the browser it opens a new tab. In the desktop app it opens the default Windows browser.

## 1.0.0 - 2026-12-27

### Added

- First Windows release: an installer with a desktop shortcut, a Start menu shortcut, an Apps & Features entry and an uninstaller.
- A plain zip of the same game files.
- F11 toggles between windowed and full screen.
- English-only Electron language files to keep the download smaller.
