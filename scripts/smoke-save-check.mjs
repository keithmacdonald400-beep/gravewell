// Smoke check for the installed Windows game: drives the real page over the
// Chrome DevTools Protocol to prove that a save is written and that it survives
// an app restart.
//
// Usage: node scripts/smoke-save-check.mjs <port> <save|verify>
//   The game must run with --remote-debugging-port=<port>.
//   save   - first launch: start a new game and check the save is stored.
//   verify - second launch: check Continue is shown and loads the saved run.
// Set SMOKE_SAVE_TIMEOUT_MS to change the time limit (default 30000 ms).

const SAVE_KEY = 'gravewell-save-v5';
const port = Number(process.argv[2]);
const phase = process.argv[3];
const timeoutMs = Number(process.env.SMOKE_SAVE_TIMEOUT_MS) || 30000;
const deadline = Date.now() + timeoutMs;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const show = (value) => {
  const text = JSON.stringify(value);
  return text === undefined ? String(value) : text.length > 160 ? text.slice(0, 157) + '...' : text;
};

let cdp = null;

// ---- CDP connection -------------------------------------------------------

// Poll the debugging port until the game page shows up, then return its target.
async function findPageTarget() {
  let last = 'no answer';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        const targets = await res.json();
        const page = Array.isArray(targets)
          ? targets.find((t) => t && t.type === 'page' && typeof t.url === 'string' && t.url.endsWith('index.html') && t.webSocketDebuggerUrl)
          : null;
        if (page) return page;
        last = 'no index.html page target';
      } else {
        last = `HTTP ${res.status}`;
      }
    } catch (err) {
      last = err && err.message ? err.message : String(err);
    }
    await sleep(250);
  }
  throw new Error(`could not find the game page on debugging port ${port} (${last})`);
}

// Open a WebSocket to the page target and return a small request/response API.
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let nextId = 0;
    let opened = false;

    const abortPending = (err) => {
      for (const entry of pending.values()) entry.reject(err);
      pending.clear();
    };
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error('CDP connection timed out'));
    }, Math.max(1, deadline - Date.now()));

    ws.addEventListener('open', () => {
      opened = true;
      clearTimeout(timer);
      resolve(api);
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      abortPending(new Error('CDP socket error'));
      if (!opened) reject(new Error('could not open the CDP socket'));
    });
    ws.addEventListener('close', () => {
      clearTimeout(timer);
      abortPending(new Error('CDP socket closed'));
      if (!opened) reject(new Error('CDP socket closed before it opened'));
    });
    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (msg.id === undefined || !pending.has(msg.id)) return; // an event, not a reply
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(`CDP error: ${msg.error.message || JSON.stringify(msg.error)}`));
      else entry.resolve(msg.result);
    });

    const api = {
      close() {
        try { ws.close(); } catch { /* ignore */ }
      },
      send(method, params) {
        return new Promise((res, rej) => {
          if (ws.readyState !== 1) { rej(new Error('CDP socket is not open')); return; }
          const id = ++nextId;
          pending.set(id, { resolve: res, reject: rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
    };
  });
}

// Run one expression in the page and return its JSON value.
async function evaluate(expression) {
  const left = Math.max(1, deadline - Date.now());
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    timeout: Math.max(1, Math.min(5000, left)),
  });
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    const what = (details.exception && details.exception.description) || details.text || 'unknown error';
    throw new Error(`page error: ${String(what).split('\n')[0]}`);
  }
  return result.result ? result.result.value : undefined;
}

// Poll an expression until the predicate accepts its value or time runs out.
async function waitFor(expression, predicate, label) {
  let last;
  while (Date.now() < deadline) {
    last = await evaluate(expression);
    if (predicate(last)) return last;
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${label} (last value: ${show(last)})`);
}

// ---- Game steps -----------------------------------------------------------

const GAME_SCREEN = `({ ready: document.readyState, screen: typeof Game === 'undefined' ? 'loading' : Game.screen })`;

async function waitTitle() {
  await waitFor(GAME_SCREEN, (v) => v && v.ready === 'complete' && v.screen === 'title', 'the title screen');
  console.log('OK title screen ready');
}

async function waitScreen(name) {
  await waitFor(`typeof Game === 'undefined' ? 'loading' : Game.screen`, (s) => s === name, `the ${name} screen`);
}

async function click(selector) {
  const clicked = await evaluate(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`
  );
  if (!clicked) throw new Error(`could not find ${selector} on the page`);
}

async function readSave() {
  return evaluate(
    `(() => { const raw = localStorage.getItem(${JSON.stringify(SAVE_KEY)}); return raw === null ? null : raw; })()`
  );
}

function parseSave(raw, when) {
  if (raw === null) throw new Error(`no save in local storage ${when}`);
  let save;
  try { save = JSON.parse(raw); } catch { throw new Error(`the save ${when} is not valid JSON`); }
  if (!save || typeof save !== 'object') throw new Error(`the save ${when} is not an object`);
  return save;
}

async function runSavePhase() {
  await waitTitle();

  // A freshly installed game must start clean.
  const before = await readSave();
  if (before !== null) throw new Error('a fresh install already has a save');
  console.log('OK fresh install: no save yet');

  // New Descent -> pick the first class -> enter the dungeon.
  await click('#btn-new');
  await waitScreen('select');
  console.log('OK new game: class select screen shown');

  await click('.class-card');
  await waitScreen('intro');

  await click('#btn-begin');
  await waitScreen('game');
  console.log('OK new game started: game screen shown');

  const save = parseSave(await readSave(), 'after starting a new game');
  if (save.version !== 5) throw new Error(`the save has version ${show(save.version)}, expected 5`);
  if (typeof save.cls !== 'string' || save.cls === '') throw new Error(`the save has no class (${show(save.cls)})`);
  if (!Array.isArray(save.party) || save.party.length < 1) throw new Error('the save has no party members');
  console.log(`OK save written: ${save.cls}, floor ${save.floor}`);
}

async function runVerifyPhase() {
  await waitTitle();

  // After a normal close and a new launch, the title screen must offer Continue.
  const title = await evaluate(`(() => {
    const btn = document.getElementById('btn-continue');
    return { hidden: btn ? btn.classList.contains('hidden') : null, save: localStorage.getItem(${JSON.stringify(SAVE_KEY)}) };
  })()`);
  if (title.save === null) throw new Error('the save did not survive the restart');
  if (title.hidden !== false) throw new Error(`the Continue button is not shown after the restart (hidden: ${show(title.hidden)})`);
  console.log('OK save survived restart: Continue button is shown');

  const saved = parseSave(title.save, 'after the restart');

  await click('#btn-continue');
  await waitScreen('game');
  const run = await evaluate(`({ cls: Game.state ? Game.state.cls : null, floor: Game.state ? Game.state.floor : null })`);
  if (!run || run.cls !== saved.cls) throw new Error(`Continue loaded class ${show(run && run.cls)}, expected ${show(saved.cls)}`);
  console.log(`OK continue loaded the saved run: ${run.cls}, floor ${run.floor}`);
}

// ---- Entry point ----------------------------------------------------------

async function main() {
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || !['save', 'verify'].includes(phase)) {
    throw new Error('usage: node scripts/smoke-save-check.mjs <port> <save|verify>');
  }
  const page = await findPageTarget();
  cdp = await connect(page.webSocketDebuggerUrl);
  if (phase === 'save') await runSavePhase();
  else await runVerifyPhase();
}

try {
  await main();
  if (cdp) cdp.close();
  console.log(`OK save check passed (${phase})`);
  process.exitCode = 0;
} catch (err) {
  if (cdp) cdp.close();
  console.error(`FAIL: ${err && err.message ? err.message : err}`);
  process.exitCode = 1;
}
// Never hang if a socket refuses to finish closing.
setTimeout(() => process.exit(process.exitCode || 0), 2000).unref();
