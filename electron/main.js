'use strict';

// Electron main process: opens the Gravewell game page in a desktop window.

const { app, BrowserWindow, Menu, screen } = require('electron');
const path = require('node:path');

const GAME_PAGE = path.join(__dirname, '..', 'index.html');

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1280, Math.max(960, workArea.width - 80));
  const height = Math.min(860, Math.max(640, workArea.height - 80));

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    useContentSize: true,
    center: true,
    show: false,
    backgroundColor: '#080808',
    title: 'Gravewell',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  // F11 switches between windowed and full screen.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });

  // The game is one local page. It needs no web views and no other pages.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  win.loadFile(GAME_PAGE);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.gravewell.game');
    }
    Menu.setApplicationMenu(null);
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
