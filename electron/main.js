'use strict';

// Electron main process: opens the Gravewell game page in a desktop window.

const { app, BrowserWindow, Menu, screen, shell } = require('electron');
const path = require('node:path');
const { loadWindowState, trackWindowState } = require('./window-state');
const { setupAutoUpdater } = require('./updater');

const GAME_PAGE = path.join(__dirname, '..', 'index.html');
const MIN_WIDTH = 960;
const MIN_HEIGHT = 640;

// Open web links in the default browser. Anything else is ignored.
function openExternalLink(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') shell.openExternal(parsed.toString());
  } catch (error) { /* not a link we can open */ }
}

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const defaultWidth = Math.min(1280, Math.max(MIN_WIDTH, workArea.width - 80));
  const defaultHeight = Math.min(860, Math.max(MIN_HEIGHT, workArea.height - 80));
  const saved = loadWindowState(app.getPath('userData'), screen, {
    width: defaultWidth, height: defaultHeight, minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT
  });
  const bounds = saved ? saved.bounds : { width: defaultWidth, height: defaultHeight };
  const hasPosition = bounds.x !== undefined && bounds.y !== undefined;

  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(hasPosition ? { x: bounds.x, y: bounds.y } : {}),
    center: !hasPosition,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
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

  if (saved && saved.isMaximized) win.maximize();
  trackWindowState(win, app.getPath('userData'));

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

  // The game is one local page. Links to web pages open in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalLink(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openExternalLink(url);
  });

  win.loadFile(GAME_PAGE);
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow = null;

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
    mainWindow = createWindow();
    setupAutoUpdater(() => mainWindow);
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
