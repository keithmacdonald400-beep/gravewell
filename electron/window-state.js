'use strict';

// Remembers the desktop window's size, position and maximized state between runs.
// State file: <userData>/window-state.json, a flat object { x, y, width, height, isMaximized }.

const fs = require('node:fs');
const path = require('node:path');

const FILE_NAME = 'window-state.json';
const SAVE_DELAY_MS = 500;
const MIN_VISIBLE_WIDTH = 120;    // px of the window that must sit on a display
const MIN_VISIBLE_HEIGHT = 60;    // px of the title bar that must sit on a display

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (max < min) return min;      // display smaller than the minimum window size
  return Math.min(Math.max(value, min), max);
}

/* True when the rectangle lies on the work area by at least the given width and height. */
function sitsOnWorkArea(rect, workArea) {
  const left = Math.max(rect.x, workArea.x);
  const top = Math.max(rect.y, workArea.y);
  const right = Math.min(rect.x + rect.width, workArea.x + workArea.width);
  const bottom = Math.min(rect.y + rect.height, workArea.y + workArea.height);
  return right - left >= MIN_VISIBLE_WIDTH && bottom - top >= MIN_VISIBLE_HEIGHT;
}

function readState(file, screen, defaults) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  // Accept the flat file and an older nested shape { bounds, isMaximized }.
  const src = data.bounds && typeof data.bounds === 'object' ? data.bounds : data;
  if (!isNumber(src.width) || !isNumber(src.height)) return null;

  const primary = screen.getPrimaryDisplay();
  const maxWidth = primary && primary.workArea && isNumber(primary.workArea.width) ? primary.workArea.width : defaults.width;
  const maxHeight = primary && primary.workArea && isNumber(primary.workArea.height) ? primary.workArea.height : defaults.height;
  const width = clamp(Math.round(src.width), defaults.minWidth, Math.round(maxWidth));
  const height = clamp(Math.round(src.height), defaults.minHeight, Math.round(maxHeight));

  const bounds = { width, height };
  if (isNumber(src.x) && isNumber(src.y)) {
    const x = Math.round(src.x);
    const y = Math.round(src.y);
    const rect = { x, y, width, height };
    const displays = screen.getAllDisplays() || [];
    if (displays.some(d => d && d.workArea && sitsOnWorkArea(rect, d.workArea))) {
      bounds.x = x;
      bounds.y = y;
    }
  }
  return { bounds, isMaximized: data.isMaximized === true };
}

/*
 * Read the saved window state.
 * Returns null when there is no usable saved state, else { bounds: { width, height, x?, y? }, isMaximized }.
 * x and y are present only when the saved position is still visible on a display.
 */
function loadWindowState(userDataDir, screen, defaults) {
  try {
    return readState(path.join(userDataDir, FILE_NAME), screen, defaults);
  } catch (e) {
    return null;
  }
}

function snapshot(win) {
  let rect;
  try {
    rect = typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds();
  } catch (e) {
    return null;
  }
  if (!rect || !isNumber(rect.x) || !isNumber(rect.y) || !isNumber(rect.width) || !isNumber(rect.height)) return null;
  let isMaximized = false;
  try {
    isMaximized = typeof win.isMaximized === 'function' && win.isMaximized() === true;
  } catch (e) { /* keep false */ }
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    isMaximized,
  };
}

/* Write the state atomically. Errors are ignored: a state save must never break the game. */
function writeState(userDataDir, state) {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    const file = path.join(userDataDir, FILE_NAME);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  } catch (e) { /* ignore */ }
}

/*
 * Keep the state file up to date for this window.
 * Saves at once on 'close', and 500 ms after the last 'move' or 'resize'.
 */
function trackWindowState(win, userDataDir) {
  if (!win || typeof win.on !== 'function') return;
  let timer = null;

  const save = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const state = snapshot(win);
    if (state) writeState(userDataDir, state);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, SAVE_DELAY_MS);
    if (typeof timer.unref === 'function') timer.unref();
  };

  win.on('move', schedule);
  win.on('resize', schedule);
  win.on('close', save);
}

module.exports = { loadWindowState, trackWindowState };
