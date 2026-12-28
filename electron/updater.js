'use strict';

// Update check against GitHub Releases.
// The app never downloads or installs an update without asking the player first.
// The update feed comes from the app-update.yml that electron-builder writes
// into resources/ from the "publish" setting in package.json.

const { app, dialog } = require('electron');

let autoUpdater = null;
try {
  const updaterModule = require('electron-updater');
  autoUpdater = updaterModule && updaterModule.autoUpdater ? updaterModule.autoUpdater : null;
} catch (error) {
  autoUpdater = null;   // no updater available: the game still runs
}

let started = false;

// Show a message box, owned by the game window when it still exists.
// Never rejects: a failed dialog must not break the update check.
function showPrompt(getWindow, options) {
  try {
    const win = typeof getWindow === 'function' ? getWindow() : null;
    if (win && typeof win.isDestroyed === 'function' && !win.isDestroyed()) {
      return Promise.resolve(dialog.showMessageBox(win, options)).catch(() => null);
    }
    return Promise.resolve(dialog.showMessageBox(options)).catch(() => null);
  } catch (error) {
    return Promise.resolve(null);
  }
}

// Start one update check per run. Returns true when the check was started.
// In development (unpackaged) it does nothing: there is no update feed there.
function setupAutoUpdater(getWindow) {
  if (started) return false;
  if (!app || !app.isPackaged) return false;
  if (!autoUpdater) return false;

  started = true;

  autoUpdater.autoDownload = false;          // ask before downloading
  autoUpdater.autoInstallOnAppQuit = true;   // a downloaded update installs on a normal quit

  let askedToDownload = false;
  let askedToInstall = false;

  autoUpdater.on('update-available', (info) => {
    if (askedToDownload) return;
    askedToDownload = true;
    const version = info && info.version ? info.version : 'A new version';
    showPrompt(getWindow, {
      type: 'info',
      title: 'Gravewell update',
      message: `Gravewell ${version} is available.`,
      detail: `You have version ${app.getVersion()}. Download the update now? You can keep playing while it downloads.`,
      buttons: ['Download update', 'Not now'],
      defaultId: 0,
      cancelId: 1
    }).then((result) => {
      if (result && result.response === 0) {
        Promise.resolve()
          .then(() => autoUpdater.downloadUpdate())
          .catch(() => {});
      }
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    if (askedToInstall) return;
    askedToInstall = true;
    const version = info && info.version ? info.version : 'A new version';
    showPrompt(getWindow, {
      type: 'info',
      title: 'Gravewell update ready',
      message: `Gravewell ${version} is ready to install.`,
      detail: 'It will install when you close the game. Choose "Restart and install" to install it right now.',
      buttons: ['Install on next quit', 'Restart and install'],
      defaultId: 0,
      cancelId: 0
    }).then((result) => {
      if (result && result.response === 1) {
        setImmediate(() => {
          try {
            autoUpdater.quitAndInstall();
          } catch (error) {
            console.warn('Gravewell update: could not start the installer:', error && error.message ? error.message : error);
          }
        });
      }
    });
  });

  autoUpdater.on('error', (error) => {
    // Offline, no release yet, or a failed download must never bother the player.
    console.warn('Gravewell update: check failed:', error && error.message ? error.message : error);
  });

  try {
    Promise.resolve(autoUpdater.checkForUpdates()).catch(() => {});
  } catch (error) {
    console.warn('Gravewell update: check failed:', error && error.message ? error.message : error);
  }
  return true;
}

module.exports = { setupAutoUpdater };
