# Changelog

Notable changes to Gravewell, newest first.

## 1.2.3 - 2026-12-28

### Changed

- Foes notice you faster. A foe that senses you behind its back now turns around in half a second instead of one second. A foe that spots you starts its hunt sooner, and a boss wakes and strikes sooner. The help text now says the foe turns around quickly.

## 1.2.2 - 2026-12-28

### Changed

- The walking dead no longer fight on as a bare torso. A ghoul, a drowned pilgrim or a skeleton dies when it has lost both its head and both arms. Take the head first and the second arm you sever brings it down; take both arms first and the head brings it down. Cutting its torso to zero still kills it, and a headless foe with one arm left still fights with that arm.
- The help text now states this rule. It also no longer says a hound without a head can tackle: destroying a hound's head kills it.

## 1.2.1 - 2026-12-28

### Changed

- Bosses now watch for you like other monsters. A boss holds its room and shows the way it faces. It wakes when it sees you ahead or when you come within 2 tiles, turns to you, shows a red ! and strikes a moment later. It does not chase you: step out of its sight and out of range and it settles again.
- A foe that spots you right next to it now gives you a short moment before its first blow.
- Foes no longer step onto a tile where another foe stands.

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
