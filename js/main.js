'use strict';
/* GRAVEWELL — game state, map exploration, UI, saving and endings. */

const Game = (() => {
  const SAVE_KEY = 'gravewell-save-v5';
  const VERSION = 5;
  const STEP_MS = 160;            // ms to walk one tile
  const WANDER_RADIUS = 2;        // a wandering foe walks at most this many tiles from its home tile
  const FOE_FLEE_DAZE_MS = 1700;  // foes do not move or watch for this long after the hero flees a fight
  const CORPSE_KEEP = 4;          // a dead foe's body is removed once the hero is more than this many tiles off
  const CONTAINER_PROMPTS = {
    crate: 'Search the crate', barrel: 'Search the barrel',
    weapon_rack: 'Search the weapon rack', armor_rack: 'Search the armor rack',
  };

  let state = null;
  let screen = 'title';
  let pending = null;             // battle input waiting for a key or click
  let modal = null;               // open modal box { key, click }
  let foeGrace = 0;               // ms left in which foes are dazed after a flee
  let av = { x: 0, y: 0, moving: false, tx: 0, ty: 0, acc: 0, lock: 0 };
  const held = {};
  let toastTimer = null, lastPrompt = null, hudClock = 0, lastTs = 0, rafOn = false;

  const $ = id => document.getElementById(id);

  /* ---------------------------------------------------------------- */
  /* Saving                                                             */
  /* ---------------------------------------------------------------- */
  function saveGame() {
    if (!state || state.hard || !state.party || !state.party[0] || !state.party[0].alive) return;   /* One Chance runs never save */
    try {
      const data = {
        version: VERSION, cls: state.cls, floor: state.floor, party: state.party, coins: state.coins,
        torch: state.torch, steps: state.steps, pack: state.pack, morality: state.morality,
        opened: state.opened, cleared: state.cleared, flags: state.flags, corpses: state.corpses,
        px: state.px, py: state.py, facing: state.facing, kills: state.kills,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch (e) { /* storage can be blocked; the game still runs */ }
  }
  function loadGame() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || d.version !== VERSION || !Array.isArray(d.party) || !d.party.length) return null;
      return d;
    } catch (e) { return null; }
  }
  function hasSave() { return !!loadGame(); }
  function deleteSave() { try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } }

  /* ---------------------------------------------------------------- */
  /* Heroes                                                             */
  /* ---------------------------------------------------------------- */
  function newLimbs() {
    return {
      armL: { hp: LIMB_ARM, max: LIMB_ARM, lost: false },
      armR: { hp: LIMB_ARM, max: LIMB_ARM, lost: false },
      legs: { hp: LIMB_LEG, max: LIMB_LEG, lost: false },
    };
  }
  function newArmor() { return { arm: null, legs: null }; }

  function baseMember(cls) {
    const c = CLASSES[cls];
    return {
      id: cls, cls, name: c.hero, title: c.name, role: c.role, color: c.color, isLeader: true,
      hp: c.hp, maxHp: c.hp, atk: c.atk, def: c.def, mind: c.mind, maxMind: c.mind, hunger: 100,
      hungerClock: 0, starveClock: 0,
      weapon: { name: c.weapon.name, dmg: c.weapon.dmg },
      skills: c.skills.slice(), passive: c.passive || null,
      limbs: newLimbs(), armor: newArmor(),
      alive: true, gone: false, darkGift: false, order: 'strike',
      bleed: 0, poison: 0, fever: 0, feverClock: 0, guard: false, cd: {}, once: {}, talk: null,
    };
  }
  function followerFrom(id) {
    const r = RECRUITS[id];
    return {
      id, cls: r.cls, name: r.name, title: r.cls, role: r.cls, color: r.color, isLeader: false,
      hp: r.maxHp, maxHp: r.maxHp, atk: r.atk, def: r.def, mind: r.maxMind, maxMind: r.maxMind, hunger: 100,
      hungerClock: 0, starveClock: 0,
      weapon: { name: r.weapon.name, dmg: r.weapon.dmg }, skills: [], passive: null,
      limbs: null, armor: null, alive: true, gone: false, darkGift: false, order: 'strike',
      bleed: 0, poison: 0, fever: 0, feverClock: 0, guard: false, cd: {}, once: {},
      talk: { topics: {}, done: {}, trust: 0, gift: false },
    };
  }
  function normalizeState(st) {
    st.pack = st.pack || {}; st.opened = st.opened || {}; st.cleared = st.cleared || {}; st.flags = st.flags || {}; st.corpses = st.corpses || {};
    if (typeof st.morality !== 'number') st.morality = 0;
    if (typeof st.coins !== 'number') st.coins = 0;
    if (typeof st.torch !== 'number') st.torch = 0;
    if (typeof st.kills !== 'number') st.kills = 0;
    if (typeof st.steps !== 'number') st.steps = 0;
    if (!st.cls && st.party[0]) st.cls = st.party[0].cls;
    st.party.forEach((m, i) => {
      m.isLeader = i === 0;
      if (typeof m.alive !== 'boolean') m.alive = true;
      if (typeof m.gone !== 'boolean') m.gone = false;
      if (typeof m.darkGift !== 'boolean') m.darkGift = false;
      if (typeof m.hunger !== 'number') m.hunger = 100;
      if (typeof m.bleed !== 'number') m.bleed = 0;
      if (typeof m.poison !== 'number') m.poison = 0;
      if (typeof m.fever !== 'number') m.fever = 0;
      if (typeof m.feverClock !== 'number') m.feverClock = 0;
      m.cd = {}; m.once = {}; m.guard = false;
      if (m.isLeader) { if (!m.limbs) m.limbs = newLimbs(); if (!m.armor) m.armor = newArmor(); }
      else {
        if (!m.order) m.order = 'strike';
        if (!m.talk) m.talk = { topics: {}, done: {}, trust: 0, gift: false };
        /* Older saves gave followers a level 1 weapon. Followers now start unarmed. */
        if (!m.weapon || (!m.weapon.itemId && m.weapon.name !== 'Bare Hands')) { m.weapon = { name: 'Bare Hands', dmg: 1 }; m.atk = 0; }
      }
    });
    return st;
  }
  function newState(cls) {
    return {
      version: VERSION, cls, floor: 0, party: [baseMember(cls)],
      coins: 0, torch: TORCH_STEPS, steps: 0, pack: {}, morality: 0,
      opened: {}, cleared: {}, flags: {}, corpses: {}, px: 0, py: 0, facing: 'down', kills: 0,
      map: null, darkClock: 0, hard: false, lastBattle: null,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Pack helpers                                                       */
  /* ---------------------------------------------------------------- */
  function addItem(id, n) { if (!ITEMS[id]) return; n = n || 1; state.pack[id] = (state.pack[id] || 0) + n; }
  function addCoins(n) { state.coins += n; }
  function consume(id, n) {
    n = n || 1;
    if (!state.pack[id]) return;
    state.pack[id] -= n;
    if (state.pack[id] <= 0) delete state.pack[id];
  }
  function pickOne(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function equippable(it) { return !!(it.weapon || it.armor); }

  /* Roll (once per floor) whether the merchant, the captive and the blood circle appear.
   * The roll lives in the saved run flags, so a reload cannot change the floor. */
  function floorSpawns(fi) {
    const f = state.flags;
    const roll = (key, chance) => {
      if (f[key] === undefined) f[key] = Math.random() < chance ? 1 : 0;
      return !!f[key];
    };
    /* Floors I and II have their own captive. The last floor may still hold the one who never joined
     * on the floors above (Mara, else Old Grenn); which one is fixed when the floor is first rolled. */
    let npc = false;
    if (FLOORS[fi].npc) npc = roll('sp_npc_' + fi, FOLLOWER_SPAWN[fi]) ? FLOORS[fi].npc : false;
    else if (fi === FLOORS.length - 1) {
      if (f['npc_who_' + fi] === undefined) {
        f['npc_who_' + fi] = ['mara', 'grenn'].find(id => !FLOORS.some((fl, i) => fl.npc === id && f['npc_' + i + ':npc'])) || '';
      }
      if (f['npc_who_' + fi]) npc = roll('sp_npc_' + fi, FOLLOWER_SPAWN[fi]) ? f['npc_who_' + fi] : false;
    }
    return {
      merchant: roll('sp_merch_' + fi, MERCHANT_SPAWN[fi]),
      npc,
      circle: roll('sp_circle_' + fi, CIRCLE_SPAWN[fi]),
    };
  }

  /* ---------------------------------------------------------------- */
  /* Screens, modal and toast                                           */
  /* ---------------------------------------------------------------- */
  function show(name) {
    screen = name;
    for (const id of ['title-screen', 'select-screen', 'intro-screen', 'game-screen', 'combat-screen', 'end-screen']) {
      const el = $(id); if (el) el.classList.toggle('active', id === name + '-screen');
    }
    closeModal();
    if (typeof Sound !== 'undefined') {
      const mode = name === 'title' || name === 'select' || name === 'intro' ? 'title' : name === 'game' ? 'map' : name === 'end' ? 'end' : null;
      if (mode) Sound.mode(mode);
    }
    if (name === 'title') refreshTitle();
  }
  function refreshTitle() {
    const b = $('btn-continue'); if (b) b.classList.toggle('hidden', !hasSave());
    refreshToggles();
  }
  function refreshToggles() {
    const sndOn = typeof Sound !== 'undefined' && Sound.isOn();
    for (const id of ['btn-sound-title', 'btn-sound-game']) { const el = $(id); if (el) el.textContent = 'Sound: ' + (sndOn ? 'ON' : 'OFF'); }
  }
  function toggleSound() { if (typeof Sound !== 'undefined') { Sound.toggle(); refreshToggles(); } }
  function refreshMode() {
    const b = $('btn-mode'); if (b) b.textContent = state && state.hard ? 'Mode: One Chance (no saving)' : 'Mode: Descent';
    const n = $('intro-mode-note');
    if (n) n.innerHTML = state && state.hard
      ? '<b>One Chance:</b> this run is never saved. Beds still heal and altars still rest. If you fall, the run is gone for good.'
      : 'Mode: <b>Descent</b>. Beds and altars save the game. Press <b>M</b> here to switch to One Chance (no saving).';
  }
  function toggleMode() { if (!state || screen !== 'intro') return; state.hard = !state.hard; refreshMode(); }

  function toast(html, ms) {
    const el = $('toast'); if (!el) return;
    el.innerHTML = html; el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms || 3400);
  }

  function openModal(html, handlers) {
    modal = handlers || {};
    $('modal-box').innerHTML = html;
    $('modal-root').classList.remove('hidden');
    $('modal-box').scrollTop = 0;
    $('modal-box').querySelectorAll('[data-act]').forEach(el => {
      el.onclick = () => {
        if (!modal || !modal.click) return;
        const r = modal.click(el.dataset.act);
        if (r === 'close' && modal) closeModal();
      };
    });
  }
  function closeModal() {
    modal = null;
    const root = $('modal-root');
    if (root) root.classList.add('hidden');
    const box = $('modal-box'); if (box) box.innerHTML = '';
  }

  /* A list of choices. Keys 1..9 pick the first nine; Up/Down (or W/S) move a highlight and Enter picks
   * any option, so lists longer than nine work without the mouse. Esc cancels (last option, or null when
   * opts.cancel === null). */
  function modalChoice(html, options, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      let curHtml = html, curOptions = options, hi = -1;
      const finish = val => { closeModal(); resolve(typeof val === 'function' ? val() : val); };
      function mark() {
        const els = $('modal-box').querySelectorAll('.modal-choice');
        els.forEach((el, i) => el.classList.toggle('sel', i === hi));
        if (hi >= 0 && els[hi] && els[hi].scrollIntoView) els[hi].scrollIntoView({ block: 'nearest' });
      }
      function draw() {
        hi = -1;
        const list = curOptions.map((o, i) =>
          `<button class="btn modal-choice ${o.cls || ''}" data-act="${i}"><b>${i + 1}</b> ${o.label}</button>`).join('');
        const hint = curOptions.length > 9 ? '<p class="dim modal-hint">Use the up and down arrows, then Enter, to pick any option. Number keys work for 1 to 9.</p>' : '';
        openModal(`<div class="modal-inner">${curHtml}<div class="modal-choices">${list}</div>${hint}</div>`, {
          key(lk) {
            if (opts.extra && opts.extra(lk, { redraw: (h, o) => { if (h != null) curHtml = h; if (o) curOptions = o; draw(); } }) === true) return true;
            if (lk === 'escape') {
              if (opts.cancel === null) return finish(null);
              const idx = typeof opts.cancel === 'number' ? opts.cancel : curOptions.length - 1;
              return finish(curOptions[idx] ? curOptions[idx].id : null);
            }
            const total = curOptions.length;
            if (lk === 'arrowdown' || lk === 's') {
              if (total) { hi = hi < 0 ? 0 : (hi + 1) % total; mark(); }
              return true;
            }
            if (lk === 'arrowup' || lk === 'w') {
              if (total) { hi = hi < 0 ? total - 1 : (hi - 1 + total) % total; mark(); }
              return true;
            }
            if (lk === 'enter') {
              if (hi >= 0 && curOptions[hi]) return finish(curOptions[hi].id);
              return true;
            }
            const n = lk.length === 1 ? (+lk) - 1 : -1;
            if (Number.isInteger(n) && n >= 0 && n < total) return finish(curOptions[n].id);
            return true;
          },
          click(act) {
            const n = +act;
            if (curOptions[n]) finish(curOptions[n].id);
          },
        });
        $('modal-box').querySelectorAll('.modal-choice').forEach((el, i) => { el.onmouseenter = () => { hi = i; mark(); }; });
      }
      draw();
    });
  }
  function modalMsg(html) { return modalChoice(html, [{ id: 'ok', label: 'Continue' }]); }

  async function openHelp() {
    return new Promise(resolve => {
      openModal(`<div class="modal-inner"><h3>How to Play</h3><div class="help-body">${HELP_HTML}</div><div class="modal-choices"><button class="btn modal-choice" data-act="0"><b>Esc</b> Close</button></div></div>`, {
        key() { closeModal(); resolve(); return true; },
        click() { closeModal(); resolve(); return 'close'; },
      });
    });
  }

  /* ---------------------------------------------------------------- */
  /* Title, class select, intro                                         */
  /* ---------------------------------------------------------------- */
  function openSelect() {
    $('class-cards').innerHTML = Object.values(CLASSES).map((c, i) => `
      <button class="class-card" data-cls="${c.id}" style="--cc:${c.color}">
        <div class="cc-num">${i + 1}</div>
        <div class="cc-name">${c.name}</div>
        <div class="cc-role">${c.hero} — ${c.role}</div>
        <p class="cc-blurb">${c.blurb}</p>
        <div class="cc-stats"><span>Health <b>${c.hp}</b></span><span>Mind <b>${c.mind}</b></span><span>Def <b>${c.def}</b></span><span>Blade <b>${c.weapon.dmg + c.atk}</b></span></div>
        <div class="cc-skills"><b>Skills:</b> ${c.skills.map(s => `${SKILLS[s].name} — ${SKILLS[s].desc}`).join(' ')}${c.passive ? ` <b>Passive:</b> ${PASSIVES[c.passive][0]} — ${PASSIVES[c.passive][1]}` : ''}</div>
      </button>`).join('');
    $('class-cards').querySelectorAll('.class-card').forEach(el => { el.onclick = () => chooseClass(el.dataset.cls); });
    show('select');
  }
  function chooseClass(cls) {
    if (!CLASSES[cls]) return;
    state = newState(cls);
    const c = CLASSES[cls];
    $('intro-text').innerHTML = INTRO_TEXT.map(p => `<p>${p}</p>`).join('') +
      `<p class="dim">You are ${c.hero}, ${c.name.toLowerCase()}. ${c.blurb}</p>`;
    refreshMode();
    show('intro');
  }
  function beginRun() {
    if (!state) return;
    deleteSave();
    show('game');
    enterFloor(0);
    toast(`<b>${state.map.sub}: ${state.map.name}</b><br>${FLOORS[0].intro}`, 5200);
    saveGame();
  }
  function continueRun() {
    const d = loadGame();
    if (!d) return;
    state = normalizeState(d);
    if (state.floor < 0 || state.floor >= FLOORS.length) state.floor = 0;
    state.map = Dungeon.generate(state.floor, floorSpawns(state.floor));
    Dungeon.revealSecret(state.map, state);
    const lootAdded = ensureChestLoot(state.floor);
    state.darkClock = 0;
    foeGrace = 0;
    if (!Dungeon.canWalk(state.map, state, state.px, state.py)) { state.px = state.map.start.x; state.py = state.map.start.y; }
    resetAvatar(150);
    show('game');
    renderHud(); updatePrompt();
    toast('You wake where you left off.', 2600);
    /* An older save has no chest-loot flags yet: write them now so a reload cannot reroll the chests. */
    if (lootAdded) saveGame();
  }

  /* ---------------------------------------------------------------- */
  /* Floor handling                                                     */
  /* ---------------------------------------------------------------- */
  /* Regular chests roll their loot once per run with Math.random and the result is kept in the run flags,
   * so a reload cannot reroll a chest and the chestPool odds are real. The relic chest and the Cell Key
   * chest keep the contents the map generator gave them. */
  function ensureChestLoot(fi) {
    const pool = FLOORS[fi].chestPool;
    let added = 0;
    for (const e of state.map.entities) {
      if (e.type !== 'chest') continue;
      if (e.relic !== null && e.relic !== undefined) continue;
      if (e.items && e.items.includes('key')) continue;
      const key = 'loot_' + fi + ':' + e.id;
      if (!state.flags[key]) { state.flags[key] = { items: [pickOne(pool), pickOne(pool)], coins: 1 + Math.floor(Math.random() * 2) }; added++; }
      e.items = state.flags[key].items.slice();
      e.coins = state.flags[key].coins;
    }
    return added;
  }

  /* Foes that can catch you asleep: the floor's walkers and its floor boss. Hidden bosses stay in their chambers. */
  function bedFoes(fi) {
    return state.map.entities.filter(e => (e.type === 'enemy' || e.type === 'boss') &&
      !(ENEMIES[e.key] && ENEMIES[e.key].hidden) && !Dungeon.isDone(state, fi, e));
  }

  /* A follower who joins later still receives the floor relics the party already claimed. */
  function applyClaimedRelics(m) {
    for (let i = 0; i < FLOORS.length; i++) {
      if (state.opened[i + ':chest0'] && RELICS[i]) RELICS[i].apply(m);
    }
  }

  function resetAvatar(lock) {
    av = { x: state.px, y: state.py, moving: false, tx: state.px, ty: state.py, acc: 0, lock: lock || 0 };
  }
  function enterFloor(fi) {
    state.floor = fi;
    state.map = Dungeon.generate(fi, floorSpawns(fi));
    Dungeon.revealSecret(state.map, state);
    ensureChestLoot(fi);
    state.px = state.map.start.x; state.py = state.map.start.y;
    state.facing = 'down';
    state.darkClock = 0;
    foeGrace = 0;
    for (const m of state.party) { m.guard = false; m.cd = {}; m.once = {}; }
    // dead or gone followers are gone for good
    state.party = state.party.filter(m => m.isLeader || (m.alive && !m.gone));
    resetAvatar(120);
    renderHud(); updatePrompt();
  }

  /* ---------------------------------------------------------------- */
  /* HUD                                                                */
  /* ---------------------------------------------------------------- */
  function barHtml(label, val, max, cls, valTxt) {
    const pct = Math.max(0, Math.min(100, (val / max) * 100));
    return `<div class="stat"><div class="stat-head"><span>${label}</span><span>${valTxt || (Math.ceil(val) + ' / ' + Math.round(max))}</span></div><div class="bar ${cls}"><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
  }
  function limbPips(m) {
    if (!m.limbs) return '';
    const pip = (label, l, title) => `<span class="pip ${l.lost ? 'lost' : l.hp < l.max * 0.5 ? 'hurt' : ''}" title="${title}">${label}${l.lost ? ' lost' : ''}</span>`;
    return `<div class="limbs">${pip('L arm', m.limbs.armL, 'Left arm')}${pip('R arm', m.limbs.armR, 'Right arm')}${pip('Legs', m.limbs.legs, 'Legs')}</div>`;
  }
  function renderHud() {
    if (!state || !$('floor-label')) return;
    const L = state.party[0];
    const outside = state.map.outdoorName && Dungeon.isOutside(state.map, state.px, state.py);
    $('floor-label').innerHTML = outside
      ? `${state.map.outdoorName} <span>${state.map.name} — ${state.map.sub}</span>`
      : `${state.map.name} <span>${state.map.sub}</span>`;
    $('coin-tag').textContent = `Coins ${state.coins}`;
    const tp = Math.max(0, Math.min(100, (state.torch / TORCH_STEPS) * 100));
    $('torch-block').innerHTML =
      `<div class="stat"><div class="stat-head"><span>Torch ${state.torch > 0 ? '' : '— OUT'}</span><span>${state.torch > 0 ? state.torch + ' steps of light' : 'darkness'}</span></div><div class="bar torch"><i style="width:${tp.toFixed(1)}%"></i></div></div>` +
      (L.darkGift ? '<div class="m-tags"><span class="tag gift">Dark Gift: eyes in the dark, steadier mind</span></div>' : '');
    let html = '';
    for (const m of state.party) {
      if (m.gone) continue;
      const tags = [];
      if (insanityTag(m)) tags.push(insanityTag(m));
      if (hungerTag(m)) tags.push(hungerTag(m));
      if (m.bleed > 0) tags.push('<span class="tag stun">Bleeding</span>');
      if (m.poison > 0) tags.push('<span class="tag stun">Poisoned</span>');
      if (m.fever > 0) tags.push(`<span class="tag fever">Fever ${Math.round(m.fever)}/${FEVER_MAX}</span>`);
      if (m.isLeader && m.armor) tags.push(...armorTags(m));
      const atk = heroHit(m);
      html += `<div class="member ${m.isLeader ? 'leader' : ''} ${!m.alive ? 'dead' : ''}">
        <div class="m-head"><span class="m-name" style="color:${m.color}">${m.name}</span><span class="m-role">${m.isLeader ? m.title + ' — ' + m.role : m.title}</span></div>
        ${barHtml('Health', m.hp, m.maxHp, 'hp')}
        ${barHtml('Mind', m.mind, m.maxMind, 'mind')}
        ${m.isLeader ? barHtml('Hunger', m.hunger, 100, 'hunger', Math.ceil(m.hunger) + '%') : `<div class="m-stats"><span>Hunger <b>${Math.ceil(m.hunger)}%</b></span><span>Order <b>${ORDERS[m.order] ? ORDERS[m.order].label : '—'}</b></span></div>`}
        <div class="m-tags">${tags.join('')}</div>
        ${m.isLeader ? limbPips(m) : ''}
        <div class="m-stats"><span>Attack <b>${atk}</b> (${m.weapon.name})</span><span>Def <b>${m.def}</b></span></div>
        ${m.isLeader ? `<div class="m-order">Skills: ${m.skills.map(s => SKILLS[s].name).join(', ')}</div>` : `<div class="m-order">Press T to talk.</div>`}
      </div>`;
    }
    $('party-list').innerHTML = html;
  }

  function promptFor(e) {
    if (e.type === 'chest') return 'Open the chest';
    if (CONTAINER_PROMPTS[e.type]) return CONTAINER_PROMPTS[e.type];
    if (e.type === 'shrine') return state.flags['rest_' + state.floor] ? 'Offer coins at the Ember Altar' : 'Kneel at the Ember Altar';
    if (e.type === 'bed') return state.flags['bed_' + state.floor] ? 'Look at the bed (already slept here)' : (bedFoes(state.floor).length ? 'Sleep in the bed (risky: foes are near)' : 'Sleep in the bed (rest and save)');
    if (e.type === 'secret') return 'Search the suspicious wall';
    if (e.type === 'statue') {
      if (state.flags['statue_' + state.floor]) return 'Pray at the blessed statue';
      return `Offer to ${GODS[e.god].name}`;
    }
    if (e.type === 'merchant') return 'Trade with the Vale Merchant';
    if (e.type === 'npc') return `Speak with ${e.who === 'mara' ? 'Mara' : 'Old Grenn'}`;
    if (e.type === 'circle') return 'Kneel at the blood circle';
    if (e.type === 'stairs') return 'Descend to the next floor';
    return 'Use';
  }
  function updatePrompt() {
    const el = $('prompt-bar'); if (!el) return;
    if (!state || !state.map || screen !== 'game' || modal || av.moving) {
      if (lastPrompt !== null) { el.classList.add('hidden'); lastPrompt = null; }
      return;
    }
    const list = Dungeon.interactables(state.map, state, state.px, state.py, state.facing);
    const e = list[0];
    const text = e ? `<b>E</b> ${promptFor(e)}` : null;
    if (text === lastPrompt) return;
    lastPrompt = text;
    if (!text) { el.classList.add('hidden'); return; }
    el.innerHTML = text; el.classList.remove('hidden');
  }

  /* ---------------------------------------------------------------- */
  /* Walking the floor                                                  */
  /* ---------------------------------------------------------------- */
  function tryStep(dx, dy) {
    state.facing = dy < 0 ? 'up' : dy > 0 ? 'down' : dx < 0 ? 'left' : 'right';
    const nx = state.px + dx, ny = state.py + dy;
    const mt = state.map.tiles[ny * state.map.w + nx];
    if (mt === Dungeon.SECRET) { toast('The stone rings hollow under your hand. Press <b>E</b> to search it.', 3200); return; }
    for (const e of Dungeon.entitiesAt(state.map, nx, ny)) {
      if ((e.type === 'enemy' || e.type === 'boss') && !Dungeon.isDone(state, state.floor, e)) {
        startCombat(e);
        return;
      }
    }
    if (!Dungeon.canWalk(state.map, state, nx, ny)) return;
    av.acc = 0; av.tx = nx; av.ty = ny; av.moving = true;
    updatePrompt();
  }

  function whisper() {
    const L = state.party[0];
    const pool = isBroken(L) ? DARK_WHISPERS : (insanityOf(L) > 0.55 ? WHISPERS : null);
    if (!pool) return;
    toast(`<i>${pickOne(pool)}</i>`, 3000);
  }

  function onEnterTile() {
    state.steps++;
    /* Stepping through the gate into the castle for the first time on this floor. */
    if (state.map.outdoorName && !Dungeon.isOutside(state.map, state.px, state.py) && !state.flags['inside_' + state.floor]) {
      state.flags['inside_' + state.floor] = true;
      toast('<b>You step inside the Gaol.</b> Foes walk these halls. Watch which way they face.', 4200);
    }
    /* Bodies lie where foes fell; they are gone once the hero has moved on. */
    for (const k in state.corpses) {
      const c = state.corpses[k];
      if (c.floor !== state.floor) continue;
      if (Math.max(Math.abs(c.x - state.px), Math.abs(c.y - state.py)) > CORPSE_KEEP) delete state.corpses[k];
    }
    if (state.torch > 0) {
      state.torch--;
      if (state.torch === 0) toast('Your torch gutters out. The dark closes in.', 3600);
    }
    const lit = Dungeon.isLit(state.map, state, state.px, state.py);
    const L = state.party[0];
    if (!lit) {
      state.darkClock = (state.darkClock || 0) + 1;
      if (state.darkClock >= DARK_STEP) {
        state.darkClock = 0;
        const wasBroken = isBroken(L);
        L.mind = Math.max(0, L.mind - 1);
        if (!wasBroken && isBroken(L)) {
          toast('<b>Your mind breaks.</b> You are Broken. The dark speaks plainly now.', 4600);
          checkDarkGift();
        }
      }
    } else state.darkClock = 0;

    let starved = null;
    for (const m of state.party) {
      if (!m.alive || m.gone) continue;
      m.hungerClock = (m.hungerClock || 0) + 1;
      if (m.hungerClock >= HUNGER_EVERY) { m.hungerClock = 0; if (m.hunger > 0) m.hunger = Math.max(0, m.hunger - 1); }
      if (m.hunger <= 0) {
        m.starveClock = (m.starveClock || 0) + 1;
        if (m.starveClock >= STARVE_EVERY) {
          m.starveClock = 0;
          m.hp -= 1;
          if (m.hp <= 0) {
            m.hp = 0; m.alive = false; m.gone = true;
            if (m.isLeader) { renderHud(); onDefeat(); return; }
            starved = `${m.name} starves to death.`;
          } else toast(`${m.name} is starving and loses health.`, 2600);
        }
      } else m.starveClock = 0;
    }
    if (starved) {
      const L0 = state.party[0], had = L0.darkGift;
      checkDarkGift();
      if (L0.darkGift === had) toast(starved, 3600);
      renderHud();
    }
    /* Fever: every FEVER_STEPS steps it climbs by 1. At FEVER_MAX the hero dies. */
    let feverMsg = null;
    for (const m of state.party) {
      if (!m.alive || m.gone || !(m.fever > 0)) continue;
      m.feverClock = (m.feverClock || 0) + 1;
      if (m.feverClock < FEVER_STEPS) continue;
      m.feverClock = 0;
      m.fever += 1;
      m.hp -= 1;
      if (m.fever >= FEVER_MAX || m.hp <= 0) {
        m.fever = FEVER_MAX; m.hp = 0; m.alive = false; m.gone = true;
        if (m.isLeader) { state.lastBattle = { outcome: 'lose', enemy: 'Fever', round: 0 }; renderHud(); onDefeat(); return; }
        feverMsg = `${m.name} is taken by fever.`;
      }
    }
    if (feverMsg) {
      state.party = state.party.filter(m => m.isLeader || (m.alive && !m.gone));
      checkDarkGift(); updatePrompt(); saveGame();
      toast(`<b>${feverMsg}</b>`, 3600);
    }
    if (!lit) {
      const ins = insanityOf(state.party[0]);
      if (Math.random() < 0.05 + ins * 0.12) whisper();
    }
    updatePrompt();
    renderHud();
  }

  /* ---------------------------------------------------------------- */
  /* Foes: watching, turns and the hunt                                */
  /* ---------------------------------------------------------------- */
  /* A wandering foe paces around its home tile, never more than WANDER_RADIUS tiles away. It sees the
     hero FOE_SIGHT tiles ahead in a 90-degree cone when no wall blocks the view, and it senses the hero
     within FOE_SENSE tiles from any side. A foe that only senses the hero behind its back turns around
     (a gold ring fills over FOE_TURN_MS) and loses the hero if the hero leaves its sense range first.
     A foe that sees the hero, or finishes turning, hunts the hero across the castle until it reaches
     the hero or the hero reaches the outside yard, where no foe may go. A foe that loses the hero goes
     back to its home tile. A boss holds its room: it wakes to fight when it sees the hero or the hero
     comes within reach. */
  function dirIndex(dx, dy) {
    return dy < 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3;      // FOE_DIRS: up, down, left, right
  }
  function foeInit(e) {
    /* The first facing comes from the tile, so the same floor always starts the same way. */
    e.face = (((e.x * 7 + e.y * 13) % 4) + 4) % 4;
    e.home = { x: e.x, y: e.y };
    e.mode = 'wander';
    e.paceIn = 500 + Math.random() * 1200;
    e.turnMs = 0; e.turnP = 0;
  }
  function foeSeesHero(map, e, dx, dy) {
    const f = FOE_DIRS[e.face];
    const fwd = dx * f[0] + dy * f[1];              // tiles ahead along the way the foe faces
    const lat = Math.abs(dy * f[0] - dx * f[1]);    // tiles to the side of that line
    if (fwd < 1 || fwd > FOE_SIGHT || lat > fwd) return false;
    return Dungeon.hasLineOfSight(map, e.x, e.y, state.px, state.py);
  }
  function foeStep(e, nx, ny) {
    e.fromX = e.x; e.fromY = e.y;
    e.face = dirIndex(nx - e.x, ny - e.y);
    e.x = nx; e.y = ny;
    e.moveAt = performance.now();
  }
  /* First step of the shortest path from a foe to a tile. It goes only through the castle: a foe can
     never enter the outside yard or the path to the gate. Returns [dx, dy] or null when no way exists. */
  function foeNextStep(fromX, fromY, toX, toY) {
    const map = state.map, w = map.w, h = map.h;
    if (fromX === toX && fromY === toY) return null;
    const prev = new Int32Array(w * h).fill(-1);
    const startI = fromY * w + fromX, goalI = toY * w + toX;
    prev[startI] = startI;
    const q = [startI];
    let found = false;
    for (let qi = 0; qi < q.length && !found; qi++) {
      const c = q[qi], cx = c % w, cy = (c / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (prev[ni] >= 0) continue;
        if (nx === toX && ny === toY) { prev[ni] = c; found = true; break; }
        if (nx === state.px && ny === state.py) continue;        // never walk over the hero by accident
        if (Dungeon.isOutside(map, nx, ny)) continue;            // the yard is safe
        if (!Dungeon.canWalk(map, state, nx, ny)) continue;
        prev[ni] = c; q.push(ni);
      }
    }
    if (!found) return null;
    let cur = goalI;
    while (prev[cur] !== startI) cur = prev[cur];
    return [cur % w - fromX, ((cur / w) | 0) - fromY];
  }

  function foeTick(dt) {
    if (foeGrace > 0) { foeGrace -= dt; return; }
    const map = state.map, fi = state.floor;
    const heroOutside = Dungeon.isOutside(map, state.px, state.py);
    for (const e of map.entities) {
      const boss = e.type === 'boss';
      if ((e.type !== 'enemy' && !boss) || state.cleared[fi + ':' + e.id]) continue;
      if (e.face === undefined) foeInit(e);
      const dx = state.px - e.x, dy = state.py - e.y;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const seen = !heroOutside && foeSeesHero(map, e, dx, dy);
      const sensed = !heroOutside && dist <= FOE_SENSE;

      /* A boss holds its room. It wakes when it sees the hero or when the hero comes within
         FOE_SENSE tiles, turns to face the hero, and strikes after a short beat. It never chases,
         and it settles again once the hero is out of its sight and out of range. */
      if (boss) {
        if (e.mode === 'hunt') {
          if (heroOutside || !(seen || sensed)) { e.mode = 'wander'; continue; }
          e.face = dirIndex(dx, dy);
          e.paceIn -= dt;
          if (e.paceIn > 0) continue;
          startCombat(e);
          if (screen !== 'game') return;
          continue;
        }
        if (seen || sensed) { e.mode = 'hunt'; e.face = dirIndex(dx, dy); e.paceIn = FOE_BOSS_WAKE_MS + Math.random() * 80; }
        continue;
      }

      if (e.mode === 'hunt') {
        if (heroOutside) { e.mode = 'return'; e.turnP = 0; e.paceIn = 100; continue; }
        const adjacent = Math.abs(dx) + Math.abs(dy) <= 1;
        if (adjacent) e.face = dirIndex(dx, dy);
        e.paceIn -= dt;
        if (e.paceIn > 0) continue;
        /* The blow falls when the foe's pace runs out, so a foe that just noticed the hero gives a beat first. */
        if (adjacent) {
          startCombat(e);
          if (screen !== 'game') return;
          continue;
        }
        e.paceIn = FOE_CHASE_MS + Math.random() * 70;
        const step = foeNextStep(e.x, e.y, state.px, state.py);
        if (!step) continue;
        const nx = e.x + step[0], ny = e.y + step[1];
        if (av.moving && nx === av.tx && ny === av.ty) { e.paceIn = 50; continue; }
        foeStep(e, nx, ny);
        if (Math.abs(state.px - nx) + Math.abs(state.py - ny) <= 1) e.paceIn = 90;   // reached the hero: a short beat, then the blow
        continue;
      }

      /* Not hunting yet: look for the hero. */
      if (seen) { e.mode = 'hunt'; e.turnP = 0; e.turnMs = 0; e.paceIn = Math.min(e.paceIn, FOE_ALERT_MS + Math.random() * 40); continue; }
      if (sensed) {
        const want = dirIndex(dx, dy);
        if (e.mode !== 'turning') { e.mode = 'turning'; e.turnDir = want; e.turnMs = 0; e.turnP = 0; }
        else if (want !== e.turnDir) { e.turnDir = want; e.turnMs = 0; }    // the hero circled it: the turn starts again
        e.turnMs += dt;
        e.turnP = Math.min(1, e.turnMs / FOE_TURN_MS);
        if (e.turnMs >= FOE_TURN_MS) {
          e.face = e.turnDir; e.mode = 'hunt'; e.turnP = 0; e.paceIn = FOE_ALERT_MS + Math.random() * 40;
        }
        continue;
      }
      if (e.mode === 'turning') {
        /* The hero got out of range before the foe finished turning. */
        e.turnP = 0; e.turnMs = 0;
        e.mode = e.home && (e.x !== e.home.x || e.y !== e.home.y) ? 'return' : 'wander';
        e.paceIn = 300;
        continue;
      }

      if (e.mode === 'return') {
        if (e.x === e.home.x && e.y === e.home.y) { e.mode = 'wander'; e.paceIn = 300 + Math.random() * 700; continue; }
        e.paceIn -= dt;
        if (e.paceIn > 0) continue;
        e.paceIn = 420 + Math.random() * 160;
        const step = foeNextStep(e.x, e.y, e.home.x, e.home.y);
        if (!step) { e.mode = 'wander'; e.home = { x: e.x, y: e.y }; continue; }
        const nx = e.x + step[0], ny = e.y + step[1];
        if (av.moving && nx === av.tx && ny === av.ty) { e.paceIn = 60; continue; }
        if (Dungeon.entitiesAt(map, nx, ny).length) { e.paceIn = 320 + Math.random() * 280; continue; }   // someone stands there: wait a moment
        foeStep(e, nx, ny);
        continue;
      }

      /* Wandering: pace around home. Each step is one tile in a random free direction. */
      e.paceIn -= dt;
      if (e.paceIn > 0) continue;
      e.paceIn = 900 + Math.random() * 1500;
      if (Math.random() < 0.3) continue;                    // a pause in the pacing
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let i = dirs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = dirs[i]; dirs[i] = dirs[j]; dirs[j] = t; }
      for (const [ddx, ddy] of dirs) {
        const nx = e.x + ddx, ny = e.y + ddy;
        if (Math.max(Math.abs(nx - e.home.x), Math.abs(ny - e.home.y)) > WANDER_RADIUS) continue;
        if (Dungeon.isOutside(map, nx, ny)) continue;
        if (!Dungeon.canWalk(map, state, nx, ny)) continue;
        if (Dungeon.entitiesAt(map, nx, ny).length) continue;  // keep doorways, stairs and other things clear
        if (nx === state.px && ny === state.py) continue;
        if (av.moving && nx === av.tx && ny === av.ty) continue;
        foeStep(e, nx, ny);
        break;
      }
    }
  }

  function update(dt) {
    if (!state || screen !== 'game' || modal || pending) return;
    if (av.lock > 0) { av.lock -= dt; return; }
    foeTick(dt);
    if (screen !== 'game') return;
    if (av.moving) {
      av.acc += dt;
      const dx = av.tx - state.px, dy = av.ty - state.py;
      const t = Math.min(1, av.acc / STEP_MS);
      av.x = state.px + dx * t; av.y = state.py + dy * t;
      if (t >= 1) {
        av.moving = false;
        state.px = av.tx; state.py = av.ty;
        av.x = state.px; av.y = state.py;
        onEnterTile();
        if (screen !== 'game') return;
      }
      return;
    }
    let dx = 0, dy = 0;
    if (held.w || held.arrowup) dy = -1;
    else if (held.s || held.arrowdown) dy = 1;
    else if (held.a || held.arrowleft) dx = -1;
    else if (held.d || held.arrowright) dx = 1;
    if (dx || dy) tryStep(dx, dy);
  }

  /* ---------------------------------------------------------------- */
  /* Interactions                                                       */
  /* ---------------------------------------------------------------- */
  async function interact() {
    if (!state || screen !== 'game' || modal || pending || av.moving) return;
    const list = Dungeon.interactables(state.map, state, state.px, state.py, state.facing);
    const e = list[0];
    if (!e) return;
    if (e.type === 'chest' || Dungeon.CONTAINERS.has(e.type)) return openContainer(e);
    if (e.type === 'shrine') return useShrine();
    if (e.type === 'bed') return useBed();
    if (e.type === 'secret') return useSecret();
    if (e.type === 'statue') return useStatue(e);
    if (e.type === 'merchant') return useMerchant();
    if (e.type === 'npc') return talkNpc(e);
    if (e.type === 'circle') return useCircle();
    if (e.type === 'stairs') return descend();
  }

  async function openContainer(e) {
    const fi = state.floor;
    const key = fi + ':' + e.id;
    if (state.opened[key]) return;
    if (e.type === 'chest') {
      state.opened[key] = true;
      const got = [];
      if (e.relic !== null && e.relic !== undefined && RELICS[e.relic]) {
        const rel = RELICS[e.relic];
        for (const m of state.party) if (m.alive && !m.gone) rel.apply(m);
        got.push(`<b>${rel.name}</b> — ${rel.desc.replace(/\.$/, '')}`);
      }
      for (const id of (e.items || [])) { addItem(id); got.push(ITEMS[id].name); }
      if (e.coins) { addCoins(e.coins); got.push(`${e.coins} coin${e.coins > 1 ? 's' : ''}`); }
      const rareChest = (e.relic !== null && e.relic !== undefined) || (e.items || []).some(id => ITEMS[id] && (ITEMS[id].rarity || 0) >= 3);
      if (typeof Sound !== 'undefined') Sound.sfx(rareChest ? 'rare' : 'loot');
      renderHud(); updatePrompt(); saveGame();
      await modalMsg(`<h3>The chest</h3><p>${got.length ? 'Inside you find: ' + got.join('; ') + '.' : 'Dust and a dead spider.'}</p>`);
      return;
    }
    const table = SEARCH[e.type];
    let spent = 0;
    while (true) {
      const roll = 1 + Math.floor(Math.random() * 6);
      const got = [];
      const gotIds = [];
      if (roll <= 2) {
        if (state.coins >= REROLL_COST && spent < 5) {
          const pick = await modalChoice(
            `<h3>${table.title}</h3><p>Nothing but dust and old smells.</p><p class="dim">You have ${state.coins} coins.</p>`,
            [{ id: 'reroll', label: `Offer ${REROLL_COST} coin to search again` }, { id: 'leave', label: 'Leave it' }]);
          if (pick === 'reroll') { state.coins -= REROLL_COST; spent++; renderHud(); continue; }
        } else {
          await modalMsg(`<h3>${table.title}</h3><p>Nothing but dust and old smells.</p>`);
        }
        break;
      }
      if (roll <= 4) {
        const id = pickOne(table.common); addItem(id); got.push(ITEMS[id].name); gotIds.push(id);
      } else if (roll === 5) {
        const a = pickOne(table.uncommon), b = pickOne(table.common);
        addItem(a); addItem(b); got.push(ITEMS[a].name, ITEMS[b].name); gotIds.push(a, b);
      } else {
        const a = pickOne(table.rare); addItem(a); got.push(`<b>${ITEMS[a].name}</b>`); gotIds.push(a);
        const n = table.coins[0] + Math.floor(Math.random() * (table.coins[1] - table.coins[0] + 1));
        addCoins(n); got.push(`${n} coin${n > 1 ? 's' : ''}`);
      }
      const rareFind = gotIds.some(id => ITEMS[id] && (ITEMS[id].rarity || 0) >= 3);
      if (typeof Sound !== 'undefined') Sound.sfx(rareFind ? 'rare' : 'loot');
      await modalMsg(`<h3>${table.title}</h3><p>You find: ${got.join(', ')}.</p>`);
      break;
    }
    state.opened[key] = true;
    renderHud(); updatePrompt(); saveGame();
  }

  async function useShrine() {
    const fi = state.floor;
    while (true) {
      const rested = !!state.flags['rest_' + fi];
      const options = [];
      if (!rested) options.push({ id: 'rest', label: 'Rest: heal, eat, mend broken limbs, calm the mind (once per floor)' });
      for (const o of ALTAR_OFFERS) options.push({ id: 'offer_' + o.id, label: `${o.label} — ${o.note} (you have ${state.coins} coins)` });
      options.push({ id: 'leave', label: 'Step away' });
      const head = `<h3>The Ember Altar</h3><p>A low stone altar with an ember bowl. Its heat reaches into cold hands and tired minds.</p>` +
        (rested ? '<p class="dim">You have already rested here. The embers are low.</p>' : (state.hard ? '<p class="dim">One Chance: this run is never saved.</p>' : '<p class="dim">Resting here saves the game.</p>'));
      const pick = await modalChoice(head, options);
      if (!pick || pick === 'leave') return;
      if (pick === 'rest') {
        for (const m of state.party) {
          if (!m.alive || m.gone) continue;
          m.hp = m.maxHp; m.mind = m.maxMind; m.hunger = 100; m.bleed = 0; m.poison = 0; m.fever = 0; m.feverClock = 0;
          if (m.limbs) for (const p of ['armL', 'armR', 'legs']) { m.limbs[p].lost = false; m.limbs[p].hp = m.limbs[p].max; }
        }
        state.flags['rest_' + fi] = true;
        if (typeof Sound !== 'undefined') Sound.sfx('heal');
        saveGame(); renderHud(); updatePrompt();
        await modalMsg('<h3>You rest</h3><p>Warmth returns to your hands. Wounds close. Fever cools. Broken limbs are bound. For a little while, the whispers are quiet.</p><p class="dim">' + (state.hard ? 'One Chance: this run is never saved.' : 'The game is saved.') + '</p>');
        continue;
      }
      const off = ALTAR_OFFERS.find(o => 'offer_' + o.id === pick);
      if (!off) continue;
      if (state.coins < off.cost) { await modalMsg(`<p>You need ${off.cost} coins for that offering. You have ${state.coins}.</p>`); continue; }
      state.coins -= off.cost;
      if (off.id === 'torch') state.torch = TORCH_STEPS;
      if (off.id === 'heal') for (const m of state.party) if (m.alive && !m.gone) m.hp = Math.min(m.maxHp, m.hp + 10);
      if (off.id === 'calm') for (const m of state.party) if (m.alive && !m.gone) m.mind = Math.min(m.maxMind, m.mind + 6);
      renderHud(); saveGame();
      await modalMsg(`<p>The ember flares. ${off.note}</p>`);
    }
  }

  /* Sleep in a bed: recover 40% of health, ease mind and hunger, and save the game. Once per floor.
   * While the floor's own foes still walk it, sleep is a coin call: a wrong call wakes something. */
  async function useBed() {
    const fi = state.floor;
    if (state.flags['bed_' + fi]) {
      await modalMsg('<h3>The bed</h3><p class="dim">The blanket is cold and flat. You have already slept on this floor.</p>');
      return;
    }
    const foes = bedFoes(fi);
    let coinLine = '';
    if (foes.length) {
      const pick = await modalChoice('<h3>The bed</h3><p>The straw is thin, and something still moves in the dark of this floor. You can sleep here, but you must call the coin first.</p><p>Call it right and the dark lets you rest. Call it wrong and what walks this floor finds you before you wake.</p>',
        [{ id: 'heads', label: 'Call heads and sleep' }, { id: 'tails', label: 'Call tails and sleep' }, { id: 'no', label: 'Not now' }]);
      if (!pick || pick === 'no') return;
      const right = Math.random() < 0.5;
      if (typeof Sound !== 'undefined') Sound.sfx('coin');
      if (!right) {
        if (typeof Sound !== 'undefined') Sound.sfx('coin_lose');
        const foe = foes[Math.floor(Math.random() * foes.length)];
        toast('<b>Wrong call.</b> The coin lands ' + (pick === 'heads' ? 'tails' : 'heads') + '. Something was waiting in the dark.', 3200);
        await startCombat(foe);
        return;
      }
      coinLine = `The coin lands ${pick}. The dark lets you rest.`;
      if (typeof Sound !== 'undefined') Sound.sfx('coin_win');
      }
    for (const m of state.party) {
      if (!m.alive || m.gone) continue;
      m.hp = Math.min(m.maxHp, m.hp + Math.ceil(m.maxHp * 0.4));
      m.mind = Math.min(m.maxMind, m.mind + 15);
      m.hunger = Math.min(100, m.hunger + 20);
      m.bleed = 0; m.poison = 0; m.fever = 0; m.feverClock = 0;
    }
    state.flags['bed_' + fi] = true;
    if (typeof Sound !== 'undefined') Sound.sfx('heal');
    renderHud(); updatePrompt(); saveGame();
    await modalMsg('<h3>You sleep</h3>' + (coinLine ? `<p class="dim">${coinLine}</p>` : '') + '<p>The straw is thin and the blanket smells of dust, but the dark lets you be. You wake with your wounds closed and your hands steady.</p><p class="dim">Health +40% (up to your maximum). Fever cleared. Mind +15. Hunger +20. Broken limbs are not mended here; the Ember Altar does that.' + (state.hard ? ' One Chance: this run is never saved.' : ' The game is saved.') + '</p>');
  }

  /* Search a wall that hides a passage: the flag is saved with the run, so the way stays open. */
  async function useSecret() {
    state.flags['secret_' + state.floor] = true;
    Dungeon.revealSecret(state.map, state);
    updatePrompt(); saveGame();
    await modalMsg('<h3>A hidden passage</h3><p>One stone gives way, then another. Cold air breathes out of the wall, and a low corridor opens before you. Something moves in the dark at the end of it.</p>');
  }

  async function useStatue(e) {
    const god = GODS[e.god];
    const fi = state.floor;
    if (state.flags['statue_' + fi]) {
      await modalMsg(`<h3>${god.name}</h3><p class="dim">${god.title}</p><p>The statue is warm and quiet. Its blessing has already been given on this floor.</p>`);
      return;
    }
    while (true) {
      const ids = Object.keys(state.pack).filter(id => state.pack[id] > 0 && ITEMS[id] && ITEMS[id].rarity >= 1 && !ITEMS[id].key);
      const options = ids.map(id => ({ id, label: `Offer ${ITEMS[id].name} x${state.pack[id]} — rarity ${ITEMS[id].rarity} (${ITEMS[id].desc})` }));
      options.push({ id: 'leave', label: 'Step away' });
      const pick = await modalChoice(
        `<h3>${god.name}</h3><p class="dim">${god.title}</p><p>${god.greet}</p>` +
        `<p>Offer one item. The blessing grows with rarity: common +1, uncommon +2, rare +3.</p>` +
        (ids.length ? '' : '<p class="dim">Your pack holds nothing worth offering.</p>'), options);
      if (!pick || pick === 'leave') return;
      const id = pick;
      if (!(state.pack[id] > 0)) continue;
      consume(id);
      const tier = Math.max(1, Math.min(3, ITEMS[id].rarity || 1));
      for (const m of state.party) if (m.alive && !m.gone) god.apply(m, tier);
      state.flags['statue_' + fi] = e.god;
      renderHud(); updatePrompt(); saveGame();
      await modalMsg(`<p>${god.gift(tier)}</p>`);
      return;
    }
  }

  function rustedInPack() {
    return Object.keys(state.pack).filter(id => (state.pack[id] || 0) > 0 && ITEMS[id] && ITEMS[id].rusted);
  }

  async function useMerchant() {
    while (true) {
      const options = MERCHANT_GOODS.map(g => {
        const it = ITEMS[g.id];
        return { id: 'buy:' + g.id, label: `${it.name} — ${g.cost} coins. ${it.desc}` };
      });
      const junk = rustedInPack();
      const junkN = junk.reduce((s, id) => s + state.pack[id], 0);
      if (junkN > 0) options.push({ id: 'sell', label: `Sell rusted gear — ${junkN} piece${junkN > 1 ? 's' : ''}, ${SELL_PRICE} coin each` });
      options.push({ id: 'leave', label: 'Leave the stall' });
      const pick = await modalChoice(
        `<h3>The Vale Merchant</h3><p class="dim">"Coins for goods. No credit, no mercy. Rusted junk goes for one coin a piece."</p><p>You have <b>${state.coins}</b> coins. Torches, bandages and craft goods are his stock.</p>`, options);
      if (!pick || pick === 'leave') return;
      if (pick === 'sell') {
        const sellOpts = rustedInPack().map(id => ({ id, label: `${ITEMS[id].name} x${state.pack[id]} — +${state.pack[id] * SELL_PRICE} coin${state.pack[id] > 1 ? 's' : ''}` }));
        sellOpts.push({ id: 'back', label: 'Back' });
        const sold = await modalChoice('<h3>Sell rusted gear</h3><p>One coin a piece. He does not haggle.</p>', sellOpts);
        if (sold && sold !== 'back' && (state.pack[sold] || 0) > 0) {
          const n = state.pack[sold];
          delete state.pack[sold];
          state.coins += n * SELL_PRICE;
          renderHud(); saveGame();
          await modalMsg(`<p>He turns the junk over and slides ${n * SELL_PRICE} coin${n * SELL_PRICE > 1 ? 's' : ''} across the board.</p><p class="dim">Sold ${ITEMS[sold].name} x${n}.</p>`);
        }
        continue;
      }
      const g = MERCHANT_GOODS.find(x => 'buy:' + x.id === pick);
      if (!g) continue;
      if (state.coins < g.cost) { await modalMsg(`<p>Not enough coins. ${ITEMS[g.id].name} costs ${g.cost} coins.</p>`); continue; }
      state.coins -= g.cost;
      addItem(g.id);
      renderHud(); saveGame();
        await modalMsg(`<p>You buy the ${ITEMS[g.id].name}. It is in your pack.</p>`);
    }
  }

  /* Blood circle of Ghorr: a rare ritual. The dark takes blood and gives power. */
  async function useCircle() {
    const selfKey = 'blood_self_' + state.floor;
    const head = `<h3>The Blood Circle of ${GHORR.name}</h3><p>${GHORR.greet}</p>`;
    const dry = '<p class="dim">The grooves are dry. The circle has taken what it will take.</p>';
    const noFollower = '<p class="dim">The circle wants blood. It will take yours, or a follower\'s. You have no follower to give.</p>';
    while (true) {
      const L = state.party[0];
      const followers = state.party.filter(m => !m.isLeader && m.alive && !m.gone);
      const options = [];
      if (!state.flags[selfKey]) options.push({ id: 'self', label: 'Cut your palm: offer your own blood (-12 health, +1 Attack)' });
      for (const f of followers) options.push({ id: 'fol:' + f.id, label: `Give ${f.name} to ${GHORR.name} (${GHORR.name} grants +3 Attack)`, cls: 'danger' });
      for (const f of followers) options.push({ id: 'wed:' + f.id, label: `Wed ${f.name} to your flesh — Marriage of Flesh: mend your limbs, +${WEDDING_HP} max health, +1 Attack`, cls: 'danger' });
      /* The circle is dry once your own blood is spent and no follower is left to give. */
      const note = followers.length ? '' : (state.flags[selfKey] ? dry : noFollower);
      options.push({ id: 'leave', label: 'Step away' });
      const pick = await modalChoice(head + note, options);
      if (!pick || pick === 'leave') return;
      if (pick === 'self') {
        if (L.hp <= 12) { await modalMsg('<p>You are too weak to give blood. The circle waits.</p>'); continue; }
        L.hp -= 12; L.atk += 1;
        state.flags[selfKey] = true;
        renderHud(); saveGame();
        await modalMsg(`<p>You open your palm over the ring. The blood sinks into the stone and does not dry. ${GHORR.name} drinks, and a cold weight settles behind your ribs. <b>+1 Attack.</b></p>`);
        continue;
      }
      const wf = followers.find(m => pick === 'wed:' + m.id);
      if (wf) {
        const yes = await modalChoice(`<h3>Marriage of Flesh</h3><p>${wf.name} will be joined to your flesh by ${GHORR.name}. ${wf.name} will not come back. There is no undo.</p>`,
          [{ id: 'no', label: 'No. Step back.' }, { id: 'yes', label: `Yes. Wed ${wf.name} to your flesh` }], { cancel: 0 });
        if (yes !== 'yes') continue;
        state.party = state.party.filter(m => m !== wf);
        state.flags.weddings = (state.flags.weddings || 0) + 1;
        state.morality -= 1;
        if (L.limbs) for (const p of ['armL', 'armR', 'legs']) { L.limbs[p].lost = false; L.limbs[p].hp = L.limbs[p].max; }
        L.maxHp += WEDDING_HP;
        L.hp = Math.min(L.maxHp, L.hp + WEDDING_HP + Math.round(L.maxHp * 0.25));
        L.atk += 1;
        renderHud(); saveGame();
        if (typeof Sound !== 'undefined') Sound.sfx('marriage');
        await modalMsg(`<p>You kneel in the ring and take ${wf.name}'s hands. The grooves open under your knees. Flesh meets flesh and does not part: ${wf.name} folds into you like a prayer into a mouth. Your bones knit and your wounds close. Something of ${wf.name} stays behind your ribs, and it is warm.</p><p><b>Your limbs are whole. +${WEDDING_HP} max health, +1 Attack.</b></p><p class="dim">${wf.name} is gone for good.</p>`);
        checkDarkGift(); renderHud(); updatePrompt(); saveGame();
        continue;
      }
      const f = followers.find(m => pick === 'fol:' + m.id);
      if (!f) continue;
      const yes = await modalChoice(`<h3>Give ${f.name} to ${GHORR.name}?</h3><p>${f.name} will not come back. There is no undo.</p>`,
        [{ id: 'no', label: 'No. Step back.' }, { id: 'yes', label: `Yes. Offer ${f.name}` }], { cancel: 0 });
      if (yes !== 'yes') continue;
      state.party = state.party.filter(m => m !== f);
      state.flags.blood_rites = (state.flags.blood_rites || 0) + 1;
      L.atk += 3;
      state.morality -= 1;
      renderHud(); saveGame();
      const line = GHORR.sacLine[f.id] || 'steps into the ring without a sound. The blood runs into the grooves, and the stone drinks it.';
      await modalMsg(`<p>${f.name} ${line} Something cold and pleased settles into your hands. <b>+3 Attack.</b></p><p class="dim">${f.name} is gone for good.</p>`);
      checkDarkGift(); renderHud(); updatePrompt(); saveGame();
    }
  }

  function checkDarkGift() {
    if (!state) return;
    const L = state.party[0];
    if (!isBroken(L) || L.darkGift) return;
    if (state.party.some(m => !m.isLeader && m.alive && !m.gone)) return;
    L.darkGift = true;
    renderHud();
    toast('<b>The dark takes you in.</b> You gain the Dark Gift: you freeze less in battle, and you see further without a torch.', 5600);
  }

  async function talkNpc(e) {
    const fi = state.floor;
    const key = 'npc_' + fi + ':' + e.id;
    const L = state.party[0];
    if (Dungeon.isDone(state, fi, e)) return;
    if (e.who === 'mara') {
      if (isBroken(L)) {
        await modalMsg('<h3>Mara</h3><p>Mara presses herself into the back of the cell. "No. There is something wrong with your eyes. I will not walk into the dark behind that."</p>');
        return;
      }
      if ((state.pack.key || 0) > 0) {
        consume('key');
        state.flags[key] = true;
        state.party.push(followerFrom('mara'));
        applyClaimedRelics(state.party[state.party.length - 1]);
        if (typeof Sound !== 'undefined') Sound.sfx('rare');
        renderHud(); updatePrompt(); saveGame();
        await modalMsg('<h3>Mara joins you</h3><p>You turn the Cell Key in the lock. Mara steps out and rubs her wrists.</p><p>"Sister Mara, once. I anointed the condemned before they went down the well. I will walk with you."</p><p class="dim">Press T to talk with her. Your answers shape how she sees you. In battle, keys 6-8 give her orders.</p>');
        return;
      }
      await modalMsg('<h3>Mara</h3><p>Mara grips the bars of her cell. "A turnkey took my key when he threw me in here. Find it, open this cell, and I will follow you out of this place."</p><p class="dim">A Cell Key lies in one of the chests on this floor.</p>');
      return;
    }
    if (e.who === 'grenn') {
      if (isBroken(L)) {
        await modalMsg('<h3>Old Grenn</h3><p>Old Grenn lifts his spade and keeps it between the two of you. "No. I have dug graves for men with eyes like yours."</p>');
        return;
      }
      let meal = null;
      if ((state.pack.bread || 0) > 0) meal = 'bread';
      else if ((state.pack.meat || 0) > 0) meal = 'meat';
      if (meal) {
        consume(meal);
        state.flags[key] = true;
        state.party.push(followerFrom('grenn'));
        applyClaimedRelics(state.party[state.party.length - 1]);
        if (typeof Sound !== 'undefined') Sound.sfx('rare');
        renderHud(); updatePrompt(); saveGame();
        await modalMsg(`<h3>Old Grenn joins you</h3><p>Old Grenn takes the ${ITEMS[meal].name}, eats it slowly, and wipes his mouth on his sleeve.</p><p>"Old Grenn, they called me. I dug half this well. A grave is a grave, whoever digs it. Lead on."</p><p class="dim">Press T to talk with him. In battle, keys 6-8 give him orders.</p>`);
        return;
      }
      await modalMsg('<h3>Old Grenn</h3><p>The old gravedigger sits on his spade. "Bring me a meal first. Dried meat or bread. Then we can talk about walking into the dark together."</p><p class="dim">Bring him a Dried Meat or Stale Bread.</p>');
    }
  }

  /* ---------------------------------------------------------------- */
  /* Talking with followers                                             */
  /* ---------------------------------------------------------------- */
  function openTalk() {
    if (!state || screen !== 'game' || modal || pending) return;
    const fs = state.party.filter(m => !m.isLeader && m.alive && !m.gone);
    if (!fs.length) { toast('You have no one to talk with.'); return; }
    if (fs.length === 1) return openTalkWith(fs[0]);
    modalChoice('<h3>Talk</h3><p>Who do you want to talk with?</p>',
      fs.map(f => ({ id: f.id, label: `${f.name} — ${ORDERS[f.order] ? ORDERS[f.order].label : ''} order` })).concat([{ id: 'leave', label: 'Never mind' }]))
      .then(pick => { if (pick && pick !== 'leave') { const f = fs.find(x => x.id === pick); if (f) openTalkWith(f); } });
  }

  async function openTalkWith(f) {
    const data = TALK[f.id];
    if (!data) return;
    f.talk = f.talk || { topics: {}, done: {}, trust: 0, gift: false };
    const t = f.talk;
    const moodText = () => (t.trust >= 2 ? data.mood.warm : t.trust <= -1 ? data.mood.cold : data.mood.neutral);
    let reply = '';
    while (true) {
      const head = `<h3>${f.name} <span class="dim">— ${f.title}</span></h3><p class="mood">${moodText()}</p>${reply ? `<p class="reply">${reply}</p>` : ''}`;
      const options = [];
      for (const tp of data.topics) {
        if (tp.needs && !t.topics[tp.needs]) continue;
        options.push({ id: 't:' + tp.id, label: t.topics[tp.id] ? `<span class="dim">${tp.label} (asked)</span>` : tp.label });
      }
      for (const q of data.questions) {
        if (t.done[q.id]) continue;
        options.push({ id: 'q:' + q.id, label: 'Let them ask: ' + q.ask, cls: 'q' });
      }
      options.push({ id: 'leave', label: 'End the talk' });
      const pick = await modalChoice(head, options);
      if (!pick || pick === 'leave') break;
      if (pick.startsWith('t:')) {
        const tp = data.topics.find(x => x.id === pick.slice(2));
        if (!tp) continue;
        if (!t.topics[tp.id]) { t.topics[tp.id] = true; t.trust += 1; }
        reply = tp.text;
        saveGame();
      } else if (pick.startsWith('q:')) {
        const q = data.questions.find(x => x.id === pick.slice(2));
        if (!q) continue;
        const ans = await modalChoice(`<h3>${f.name} asks</h3><p class="reply">"${q.ask}"</p>`,
          q.answers.map((a, i) => ({ id: String(i), label: a.label })), { cancel: null });
        if (ans == null) continue;
        const a = q.answers[+ans];
        t.done[q.id] = true;
        if (a.tone === 'good') { state.morality += 1; t.trust += 1; }
        else if (a.tone === 'evil') { state.morality -= 1; t.trust -= 1; }
        reply = `${data.react[a.tone]}<br><br>${a.reply}`;
        if (a.tone === 'good' && t.trust >= 3 && !t.gift) {
          t.gift = true; addItem('poultice');
          reply += `<br><br><span class="gift-line">${f.name} presses a Herb Poultice into your hand. "Take it. You will need it."</span>`;
        }
        saveGame();
        if (t.trust <= -2) {
          closeModal();
          f.gone = true; f.alive = false;
          state.party = state.party.filter(m => m.isLeader || (m.alive && !m.gone));
          checkDarkGift();
          saveGame(); renderHud(); updatePrompt();
          await modalMsg(`<h3>${f.name} leaves</h3><p>${data.react.evil}</p><p>${f.name} has had enough of you. They turn and walk off into the dark.</p>`);
          return;
        }
      }
    }
    renderHud(); updatePrompt();
  }

  /* ---------------------------------------------------------------- */
  /* Pack                                                               */
  /* ---------------------------------------------------------------- */
  /* Use a pack item outside battle. Items that help a hero are offered to every living hero, not only the leader. */
  async function useItemOutside(id) {
    const it = ITEMS[id];
    if (!it || !((state.pack[id] || 0) > 0)) return '';
    if (it.light) {
      state.torch = TORCH_STEPS;
      consume(id);
      saveGame();
      return `You light the ${it.name}. The torch will burn for ${TORCH_STEPS} steps.`;
    }
    const targets = state.party.filter(m => m.alive && !m.gone);
    let m = targets[0] || state.party[0];
    if (targets.length > 1 && (it.hunger || it.hp || it.mind || it.cure || it.atkUp)) {
      const pick = await modalChoice(`<h3>${it.name}</h3><p>${it.desc}</p><p>Who takes it?</p>`,
        targets.map(x => {
          const tags = [];
          if (x.fever > 0) tags.push(`fever ${Math.round(x.fever)}/${FEVER_MAX}`);
          if (x.bleed > 0) tags.push('bleeding');
          if (x.poison > 0) tags.push('poisoned');
          if (x.hunger <= 50) tags.push(`hunger ${Math.ceil(x.hunger)}%`);
          return { id: x.id, label: `${x.name} — health ${Math.ceil(x.hp)}/${x.maxHp}${tags.length ? ', ' + tags.join(', ') : ''}` };
        }), { cancel: null });
      if (!pick) return '';
      m = targets.find(x => x.id === pick);
      if (!m) return '';
    }
    if (!((state.pack[id] || 0) > 0)) return '';
    const hadAil = cureCovers(it, m);
    const b = [];
    if (it.hunger) b.push(`+${it.hunger} hunger`);
    const res = applyConsumable(m, it);
    if (it.hp) b.push(`+${res.hp} health`);
    if (it.mind) b.push(it.mind > 0 ? `+${res.mind} mind` : `the whispers rush in (Mind ${Math.round(m.mind)})`);
    if (it.atkUp) b.push(`+${it.atkUp} Attack for the rest of the run`);
    if (it.cure) b.push(hadAil ? 'ailments cleaned' : 'nothing it can clean');
    consume(id);
    const L = state.party[0];
    if (isBroken(L)) checkDarkGift();
    saveGame();
    return m.isLeader ? `You use the ${it.name}. ${b.join(', ')}.` : `You give ${m.name} the ${it.name}. ${b.join(', ')}.`;
  }
  async function equipItem(id) {
    const it = ITEMS[id];
    const L = state.party[0];
    if (!it || !((state.pack[id] || 0) > 0)) return '';
    if (it.weapon) {
      /* The leader keeps the better weapon. Followers can take any weapon, even a poor rusted one. */
      const takers = state.party.filter(m => m.isLeader || (m.alive && !m.gone));
      const withThe = n => (/^the\s/i.test(n) ? n : `the ${n}`);
      let m = L;
      if (takers.length > 1) {
        const pick = await modalChoice(`<h3>${it.name}</h3><p>${it.desc}</p><p>Who takes the weapon?</p>`,
          takers.map(x => ({ id: x.id, label: `${x.name} — ${x.weapon.name} (${heroHit(x)} damage now, ${heroHit(x, it)} with this)` })), { cancel: null });
        if (!pick) return '';
        m = takers.find(x => x.id === pick) || L;
      }
      if (m.isLeader && it.dmg <= m.weapon.dmg) return `${m.name} already carries a better weapon (${m.weapon.name}, ${heroHit(m)} damage).`;
      if (m.weapon.itemId) addItem(m.weapon.itemId);
      m.weapon = { name: it.name, dmg: it.dmg, itemId: id };
      consume(id); saveGame();
      const now = heroHit(m, it);
      return m.isLeader
        ? `${m.name} takes up ${withThe(it.name)}. Attack is now ${now}.`
        : `${m.name} takes up ${withThe(it.name)}. Their strike now does ${now} damage.`;
    }
    if (it.armor) {
      const cur = L.armor[it.armor];
      if (cur && cur.id === id) return 'That armor is already worn.';
      let lostNote = '';
      if (cur) {
        if (cur.dur >= (cur.max || ITEMS[cur.id].dur)) addItem(cur.id);
        else lostNote = ` The damaged ${ITEMS[cur.id].name} is discarded.`;
      }
      L.armor[it.armor] = { id, dur: it.dur, max: it.dur };
      consume(id); saveGame();
      return `${L.name} puts on the ${it.name} (${it.armor === 'arm' ? 'arm' : 'leg'} armor, ${it.dur} durability).${lostNote}`;
    }
    return '';
  }
  function craftRecipe(out) {
    const r = RECIPES.find(x => x.out === out);
    if (!r) return '';
    for (const k in r.need) if ((state.pack[k] || 0) < r.need[k]) return `You lack ${ITEMS[k].name}.`;
    for (const k in r.need) consume(k, r.need[k]);
    addItem(out);
    saveGame();
    return `You make a ${ITEMS[out].name}.`;
  }
  function packView(tab) {
    const ids = Object.keys(state.pack).filter(id => (state.pack[id] || 0) > 0 && ITEMS[id]);
    const options = [];
    if (tab === 'use') {
      for (const id of ids) {
        const it = ITEMS[id];
        if (it.mat || it.key || equippable(it)) continue;
        if (!(it.hunger || it.hp || it.mind || it.light || it.cure || it.atkUp)) continue;
        options.push({ id: 'u:' + id, label: `${it.name} x${state.pack[id]} — ${it.desc}` });
      }
    } else if (tab === 'equip') {
      for (const id of ids) {
        const it = ITEMS[id];
        if (!equippable(it)) continue;
        options.push({ id: 'e:' + id, label: `${it.name} x${state.pack[id]} — ${it.desc}` });
      }
    } else {
      for (const r of RECIPES) {
        const ok = Object.keys(r.need).every(k => (state.pack[k] || 0) >= r.need[k]);
        options.push({ id: 'c:' + r.out, label: `${ITEMS[r.out].name} — ${r.note} ${ok ? '<b class="ok">[craft]</b>' : '<span class="dim">[missing]</span>'}` });
      }
    }
    const tabs = [['use', 'Use'], ['equip', 'Equip'], ['craft', 'Craft']].map(([k, l]) => (tab === k ? `<b>[${l}]</b>` : l)).join(' · ');
    const L = state.party[0];
    const head = (note) => `<h3>Pack</h3><p class="dim">Coins ${state.coins} · Attack ${heroHit(L)} (${L.weapon.name}) · Tab: ${tabs}</p>${note ? `<p class="reply">${note}</p>` : ''}`;
    if (!options.length) options.push({ id: 'none', label: 'Nothing on this page.' });
    options.push({ id: 'leave', label: 'Close the pack' });
    return { head, options };
  }
  async function openPack() {
    if (!state || screen !== 'game' || modal || pending) return;
    let tab = 'use', note = '';
    while (true) {
      const v = packView(tab);
      const pick = await modalChoice(v.head(note), v.options, {
        extra(lk, ctx) {
          if (lk === 'tab') { tab = tab === 'use' ? 'equip' : tab === 'equip' ? 'craft' : 'use'; const nv = packView(tab); ctx.redraw(nv.head(note), nv.options); return true; }
          return false;
        },
      });
      if (!pick || pick === 'leave') break;
      if (pick === 'none') continue;
      const kind = pick.slice(0, 1), id = pick.slice(2);
      note = '';
      if (kind === 'u') note = await useItemOutside(id);
      else if (kind === 'e') note = await equipItem(id);
      else if (kind === 'c') note = craftRecipe(id);
      renderHud();
    }
    renderHud(); updatePrompt();
  }

  /* ---------------------------------------------------------------- */
  /* Menu                                                               */
  /* ---------------------------------------------------------------- */
  async function openMenu() {
    if (!state || screen !== 'game' || modal || pending) return;
    const pick = await modalChoice(
      `<h3>Paused</h3><p class="dim">${state.map.sub}: ${state.map.name} — altar rest ${state.flags['rest_' + state.floor] ? 'used' : 'available'} · bed rest ${state.flags['bed_' + state.floor] ? 'used' : 'available'}</p>` +
      `<p><b>WASD</b> / arrows move · <b>E</b> interact · <b>I</b> pack · <b>T</b> talk · <b>H</b> help · <b>Esc</b> menu.</p>`,
      [{ id: 'resume', label: 'Resume' }, { id: 'help', label: 'How to Play' }, { id: 'save', label: 'Save now' }, { id: 'abandon', label: 'Abandon the run' }], { cancel: 0 });
    if (!pick || pick === 'resume') return;
    if (pick === 'help') { await openHelp(); return openMenu(); }
    if (pick === 'save') {
      if (state.hard) { toast('One Chance: this run is never saved.', 2400); return; }
      saveGame(); toast('Game saved.', 2200); return;
    }
    if (pick === 'abandon') {
      const yes = await modalChoice('<h3>Abandon the run?</h3><p>Your save will be erased. The Gravewell keeps what it takes.</p>',
        [{ id: 'no', label: 'No, keep going' }, { id: 'yes', label: 'Yes, abandon the run' }], { cancel: 0 });
      if (yes === 'yes') { deleteSave(); state = null; show('title'); toast(''); renderHud(); }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Descending                                                         */
  /* ---------------------------------------------------------------- */
  async function descend() {
    const next = state.floor + 1;
    if (next >= FLOORS.length) return;
    const f = FLOORS[next];
    await modalMsg(`<h3>${f.sub}: ${f.name}</h3><p>${f.intro}</p>`);
    enterFloor(next);
    saveGame();
    toast(`<b>${state.map.sub}: ${state.map.name}</b>`, 3000);
  }

  /* ---------------------------------------------------------------- */
  /* Combat                                                             */
  /* ---------------------------------------------------------------- */
  async function startCombat(ent) {
    if (screen !== 'game') return;
    show('combat');
    if (typeof Sound !== 'undefined') { const def = ENEMIES[ent.key]; Sound.mode(def && def.boss ? 'boss' : 'combat'); }
    renderCombat();
    let res;
    try {
      res = await Combat.run([ent]);
    } catch (err) {
      /* Never hand out a win for a crash: the fight simply breaks off. */
      console.error('Combat error', err);
      res = { outcome: 'flee', kills: [] };
    }
    await finishCombat(res);
  }

  /* After a fight, an untreated wound can fester: still bleeding, or a limb that was severed. */
  function festerWounds() {
    const out = [];
    for (const m of state.party) {
      if (!m.alive || m.gone) continue;
      const limbLost = !!(m.limbs && ['armL', 'armR', 'legs'].some(p => m.limbs[p].lost));
      const fromBleed = m.bleed > 0 && Math.random() < FEVER_BLEED_CHANCE;
      const fromPoison = m.poison > 0 && Math.random() < FEVER_BLEED_CHANCE;
      const fromLimb = limbLost && Math.random() < FEVER_LIMB_CHANCE;
      if ((fromBleed || fromPoison || fromLimb) && !(m.fever > 0)) { m.fever = 1; m.feverClock = 0; out.push(m.name); }
    }
    return out;
  }

  async function finishCombat(res) {
    const fi = state.floor;
    if (typeof Combat !== 'undefined' && Combat.lastBattle) state.lastBattle = Combat.lastBattle;
    const fallen = state.party.filter(m => !m.isLeader && !m.gone && !m.alive).map(m => m.name);
    state.party = state.party.filter(m => m.isLeader || (m.alive && !m.gone));
    if (res.outcome === 'win') {
      for (const k of res.kills) {
        state.cleared[fi + ':' + k.entId] = true;
        Combat.releaseGear(fi, k.entId);
        /* The dead stay where they fell. A foe that dragged itself away leaves nothing. */
        if (!k.fled) {
          const ent = state.map.entities.find(x => x.id === k.entId);
          if (ent) state.corpses[fi + ':' + k.entId] = { floor: fi, entId: k.entId, key: k.key, x: ent.x, y: ent.y };
        }
      }
      const bossWin = res.kills.some(k => k.key === 'ember_warden');
      if (bossWin) { state.kills += 1; checkDarkGift(); saveGame(); return onWin(); }
      const real = res.kills.filter(k => !k.fled);
      state.kills += real.length;
      let msg;
      if (!real.length) msg = 'The foe drags itself away into the dark. It will not trouble you again.';
      else {
        /* Gold is scarce: most dead foes carry no coins at all. */
        const r = Math.random();
        const coins = r < 0.3 ? (r < 0.06 ? 2 : 1) : 0;
        if (coins) addCoins(coins);
        const got = [];
        let rareLoot = false;
        for (const k of real) for (const id of (k.loot || [])) { addItem(id); got.push(ITEMS[id].name); if ((ITEMS[id].rarity || 0) >= 3) rareLoot = true; }
        const gain = [];
        if (coins) gain.push(`${coins} coin${coins > 1 ? 's' : ''}`);
        if (got.length) gain.push(got.join(', '));
        msg = gain.length ? `The fight is won. You find ${gain.join(' and ')}.` : 'The fight is won. The dead carry nothing worth taking.';
        if (typeof Sound !== 'undefined') Sound.sfx(rareLoot ? 'rare' : 'loot');
      }
      const fevered = festerWounds();
      if (fevered.length) {
        msg += `<br><b>${fevered.join(' and ')} ${fevered.length > 1 ? 'have' : 'has'} a fever. Clean the wound with a Clean Bandage or an Antidote before it reaches ${FEVER_MAX}.</b>`;
        if (typeof Sound !== 'undefined') Sound.sfx('fever');
      }
      if (fallen.length) msg += `<br><b>${fallen.join(' and ')} ${fallen.length > 1 ? 'have' : 'has'} fallen. The dark keeps them.</b>`;
      show('game');
      av.lock = 280;
      updatePrompt(); renderHud();
      toast(msg, 4600);
      checkDarkGift();
      saveGame();
      return;
    }
    if (res.outcome === 'flee') {
      const fevered = festerWounds();
      let fmsg = '';
      if (fevered.length) {
        fmsg = `<br><b>${fevered.join(' and ')} ${fevered.length > 1 ? 'have' : 'has'} a fever. Clean the wound with a Clean Bandage or an Antidote before it reaches ${FEVER_MAX}.</b>`;
        if (typeof Sound !== 'undefined') Sound.sfx('fever');
      }
      checkDarkGift();
      saveGame();
      foeGrace = FOE_FLEE_DAZE_MS;        // the foe is dazed for a moment: time to get away
      show('game');
      av.lock = 460;
      updatePrompt(); renderHud();
      toast('You break away from the fight.' + fmsg, fmsg ? 5200 : 2600);
      return;
    }
    onDefeat();
  }

  function endRun(title, text, cls) {
    deleteSave();
    $('end-title').textContent = title;
    $('end-title').className = cls || '';
    $('end-text').textContent = text;
    const alive = state.party.filter(m => m.alive && !m.gone).length;
    const rites = state.flags.blood_rites || 0;
    const weddings = state.flags.weddings || 0;
    const lb = state.lastBattle || {};
    const slain = title === 'The Gravewell Keeps You' && lb.outcome === 'lose' && lb.enemy
      ? `<span>Slain by: ${lb.enemy}${lb.round ? ' — round ' + lb.round : ''}</span>` : '';
    $('end-stats').innerHTML = `<span>Class: ${CLASSES[state.cls].name}</span><span>Floor: ${state.map.sub} — ${state.map.name}</span><span>Kills: ${state.kills}</span><span>Coins held: ${state.coins}</span><span>Party: ${alive}</span>` +
      slain +
      `<span>Mode: ${state.hard ? 'One Chance' : 'Descent'}</span>` +
      (rites ? `<span>Blood rites: ${rites}</span>` : '') +
      (weddings ? `<span>Blood weddings: ${weddings}</span>` : '');
    show('end');
  }
  function onDefeat() { if (screen === 'end') return; endRun('The Gravewell Keeps You', DEFEAT_TEXT, 'bad'); }
  function onWin() {
    const L = state.party[0];
    if (isBroken(L)) endRun('One with the Dark', DARK_TEXT, 'dark');
    else if (state.morality > 0) endRun('The Light Returns', LIGHT_TEXT, 'light');
    else endRun('The Ember Is Yours', VICTORY_TEXT, 'gold');
  }

  /* ---------------------------------------------------------------- */
  /* Battle screen rendering and input                                  */
  /* ---------------------------------------------------------------- */
  function orderLabel(o) { return ORDERS[o] ? ORDERS[o].label : '—'; }

  function renderCombat() {
    const v = Combat.getView();
    if (!v) return;
    const er = $('enemy-row');
    er.innerHTML = v.enemies.map(e => {
      if (!e.alive) return '';
      const pct = Math.max(0, Math.min(100, (e.parts.torso / e.max.torso) * 100));
      const chip = p => `<button class="pchip ${e.parts[p] <= 0 ? 'gone' : ''}" data-enemy="${e.i}" data-part="${p}">${e.names[p]} <b>${Math.ceil(e.parts[p])}</b><span class="dim">/${e.max[p]}</span></button>`;
      const kinds = [];
      if (e.boss) kinds.push('<span class="tag boss">Boss</span>');
      if (e.enraged) kinds.push('<span class="tag stun">Enraged</span>');
      if (e.stun > 0) kinds.push('<span class="tag guard">Stunned</span>');
      const kc = e.intentKind === 'charge' ? 'charge' : e.intentKind === 'mind' ? 'mind' : e.intentKind === 'heal' ? 'heal' : '';
      return `<div class="enemy-card ${e.sel ? 'sel' : ''} ${e.boss ? 'boss' : ''}" data-enemy="${e.i}">
        <div class="en-head"><span class="en-name">${e.name}</span>${kinds.join('')}</div>
        <div class="bar hp"><i style="width:${pct.toFixed(1)}%"></i></div>
        <div class="en-hp">Torso ${Math.ceil(e.parts.torso)} / ${e.max.torso}${e.undead ? ' · undead' : ''}</div>
        ${e.wields ? `<div class="en-gear">${e.wields}${e.armored ? ' · rusted armor' : ''}</div>` : ''}
        <div class="en-intent ${kc}">${e.intentText || '…'}</div>
        <div class="en-parts">${chip('torso')}${e.parts.head > 0 ? chip('head') : ''}${e.parts.armL > 0 ? chip('armL') : ''}${e.parts.armR > 0 ? chip('armR') : ''}${e.parts.legs > 0 ? chip('legs') : ''}</div>
      </div>`;
    }).join('');
    er.querySelectorAll('.pchip').forEach(el => {
      el.onclick = () => {
        if (pending && pending.pick) pending.pick(+el.dataset.enemy, el.dataset.part);
      };
    });

    const log = $('combat-log');
    log.innerHTML = v.log.map(l => `<div class="${l.startsWith('—') ? 'log-round' : ''}">${l}</div>`).join('');
    log.scrollTop = log.scrollHeight;

    const prow = $('party-row');
    prow.innerHTML = v.party.map(m => {
      const hpP = Math.max(0, Math.min(100, (m.hp / m.maxHp) * 100));
      const mindP = Math.max(0, Math.min(100, (m.mind / m.maxMind) * 100));
      const tags = [];
      if (m.guard) tags.push('<span class="tag guard">Guarding</span>');
      if (m.bleed > 0) tags.push('<span class="tag stun">Bleeding</span>');
      if (m.poison > 0) tags.push('<span class="tag stun">Poisoned</span>');
      if (m.fever > 0) tags.push(`<span class="tag fever">Fever ${Math.round(m.fever)}/${FEVER_MAX}</span>`);
      if (m.darkGift) tags.push('<span class="tag gift">Dark Gift</span>');
      if (m.limbs) for (const p of ['armL', 'armR', 'legs']) if (m.limbs[p].lost) tags.push(`<span class="tag stun">${p === 'legs' ? 'Legs lost' : p === 'armL' ? 'L arm lost' : 'R arm lost'}</span>`);
      return `<div class="pm-card ${m.isLeader ? 'leader' : ''} ${!m.alive ? 'dead' : ''} ${v.selAlly === m.i ? 'sel' : ''}">
        <div class="pm-head"><span class="pm-name" style="border-left:4px solid ${m.color}; padding-left:6px">${m.name}</span><span class="pm-tags">${tags.join('')}</span>${m.isLeader ? '<span class="tag">Leader</span>' : `<span class="tag order-${m.order}">${orderLabel(m.order)}</span>`}</div>
        <div class="pm-stat"><span class="pm-lab">Body</span><span class="bar hp"><i style="width:${hpP.toFixed(1)}%"></i></span><b>${Math.ceil(m.hp)}<span class="pm-max">/${Math.round(m.maxHp)}</span></b></div>
        <div class="pm-stat"><span class="pm-lab">Mind</span><span class="bar mind"><i style="width:${mindP.toFixed(1)}%"></i></span><b>${Math.ceil(m.mind)}<span class="pm-max">/${m.maxMind}</span></b></div>
      </div>`;
    }).join('');
    prow.dataset.count = v.party.length;

    const fs = v.party.filter(m => !m.isLeader);
    const ob = $('order-bar');
    ob.innerHTML = fs.length
      ? fs.map((m, slot) => `<button class="ord-btn" data-slot="${slot}"><b>[${6 + slot}]</b> ${m.name} <span class="dim">${m.alive ? Math.ceil(m.hp) + '/' + Math.round(m.maxHp) : 'down'}</span> <span class="ord-tag o-${m.order}">${orderLabel(m.order)}</span></button>`).join('')
      : '<span class="dim">Follower orders: keys 6-8 in battle. Free a captive in the dungeon to gain a follower.</span>';
    ob.querySelectorAll('.ord-btn').forEach(el => { el.onclick = () => cycleOrder(+el.dataset.slot); });

    renderActionBar();
  }

  function bindActionButtons() {
    $('action-bar').querySelectorAll('[data-act]').forEach(el => {
      el.onclick = () => { if (pending && pending.click) pending.click(el.dataset.act); };
    });
  }

  function renderActionBar() {
    const v = Combat.getView();
    if (!v) return;
    const bar = $('action-bar'), prompt = $('combat-prompt'), coin = $('coin-box');
    coin.classList.add('hidden');
    if (!pending) { bar.innerHTML = ''; prompt.innerHTML = ''; return; }
    if (pending.kind === 'action') {
      const L = state.party[0];
      if (pending.sub === 'skill') {
        prompt.innerHTML = '<b>Skill</b> — choose one';
        bar.innerHTML = L.skills.map((id, i) => {
          const sk = SKILLS[id], cd = L.cd[id] || 0, used = sk.once && L.once[id];
          return `<button class="act ${cd > 0 || used ? 'dis' : ''}" data-act="${i + 1}"><b>${i + 1}</b> ${sk.name} <span class="dim">${used ? 'spent' : cd > 0 ? 'ready in ' + cd : sk.cd ? 'cd ' + sk.cd : 'once'}</span><small>${sk.desc}</small></button>`;
        }).join('') + '<button class="act back" data-act="back"><b>Esc</b> Back</button>';
      } else if (pending.sub === 'item') {
        const items = pending.items || [];
        prompt.innerHTML = '<b>Item</b> — choose one' + (items.length > 9 ? ' <span class="dim">W/S or ↑/↓, then Enter. Number keys 1-9 work too.</span>' : '');
        bar.innerHTML = (items.length
          ? items.map((id, i) => `<button class="act ${pending.hi === i ? 'sel' : ''}" data-act="${i + 1}"><b>${i + 1}</b> ${ITEMS[id].name} <span class="dim">x${state.pack[id]}</span><small>${ITEMS[id].desc}</small></button>`).join('')
          : '<span class="dim">Your pack holds nothing you can use in battle.</span>') +
          '<button class="act back" data-act="back"><b>Esc</b> Back</button>';
      } else {
        prompt.innerHTML = `<b>Your move.</b> Round ${v.round}${v.enemies.some(e => e.alive && e.intentKind === 'charge') ? ' · <span style="color:#ff7a5a">A foe is gathering power!</span>' : ''}`;
        bar.innerHTML =
          '<button class="act" data-act="attack"><b>1</b> Attack<small>Strike a body part</small></button>' +
          `<button class="act" data-act="skill"><b>2</b> Skill<small>${L.skills.map(s => SKILLS[s].name).join(', ')}</small></button>` +
          '<button class="act" data-act="item"><b>3</b> Item<small>Use something from the pack</small></button>' +
          '<button class="act" data-act="guard"><b>4</b> Guard<small>Halve blows and mind loss; shield limbs; breaks a charge</small></button>' +
          '<button class="act" data-act="flee"><b>5</b> Flee<small>55% (10% if legs are lost)</small></button>';
      }
      bindActionButtons();
      return;
    }
    if (pending.kind === 'target') {
      const e = v.enemies[v.sel.enemy] || v.enemies[0];
      const partTxt = pending.spec.parts ? ` · Part: <b>${(e.names && e.names[v.sel.part]) || 'Torso'}</b>` : ' · Torso';
      prompt.innerHTML = `<b>${pending.spec.title || 'TARGET'}</b> — Foe: <b>${e.name}</b>${partTxt}<br><span class="dim">${pending.spec.parts ? 'A/D or ←/→: foe · W/S or ↑/↓: part · ' : 'A/D or ←/→: foe · '}Enter: confirm · Esc: back</span>`;
      bar.innerHTML = '<button class="act" data-act="ok"><b>Enter</b> Confirm</button><button class="act back" data-act="back"><b>Esc</b> Back</button>';
      bindActionButtons();
      return;
    }
    if (pending.kind === 'ally') {
      const m = v.party[v.selAlly || 0];
      prompt.innerHTML = `<b>${pending.title || 'CHOOSE AN ALLY'}</b> — <b>${m ? m.name : ''}</b><br><span class="dim">A/D or ←/→: switch · Enter: confirm · Esc: back</span>`;
      bar.innerHTML = '<button class="act" data-act="ok"><b>Enter</b> Confirm</button><button class="act back" data-act="back"><b>Esc</b> Back</button>';
      bindActionButtons();
      return;
    }
    if (pending.kind === 'coin') {
      prompt.innerHTML = `<b>${pending.text}</b>`;
      coin.classList.remove('hidden');
      coin.innerHTML = `<div class="coin-face">?</div><button class="act" data-coin="1"><b>1</b> Call Heads</button><button class="act" data-coin="2"><b>2</b> Call Tails</button><span class="dim">${pending.hint}</span>`;
      coin.querySelectorAll('[data-coin]').forEach(el => { el.onclick = () => { if (pending && pending.call) pending.call(el.dataset.coin); }; });
      bar.innerHTML = '';
    }
  }

  function battleItems() {
    return Object.keys(state.pack).filter(id => {
      const it = ITEMS[id];
      return it && (state.pack[id] || 0) > 0 && !it.mat && !it.key && !equippable(it);
    });
  }
  function finishAction(act) {
    const p = pending;
    pending = null;
    if (p && p.resolve) p.resolve(act);
  }
  function cycleOrder(slot) {
    const f = state.party[1 + slot];
    if (!f || !f.alive || f.gone) { if (screen === 'combat') Combat.note('No follower in that slot.'); return; }
    const next = ORDER_KEYS[(ORDER_KEYS.indexOf(f.order) + 1) % ORDER_KEYS.length];
    f.order = next;
    Combat.note(`${f.name} heeds: ${ORDERS[next].label}. ${ORDERS[next].desc}`);
  }

  function chooseAction() {
    return new Promise(resolve => {
      pending = { kind: 'action', sub: null, items: null, resolve };
      pending.key = lk => {
        const p = pending; if (!p) return false;
        if (p.sub === 'skill') {
          if (lk === 'escape') { p.sub = null; renderCombat(); return true; }
          const i = lk.length === 1 ? (+lk) - 1 : -1;
          if (Number.isInteger(i) && i >= 0 && i < state.party[0].skills.length) {
            const id = state.party[0].skills[i], sk = SKILLS[id], L = state.party[0];
            if ((sk.once && L.once[id]) || (L.cd[id] || 0) > 0) { Combat.note(`${sk.name} is not ready.`); return true; }
            finishAction({ type: 'skill', skill: id });
          }
          return true;
        }
        if (p.sub === 'item') {
          const items = p.items || [];
          if (lk === 'escape') { p.sub = null; renderCombat(); return true; }
          if (items.length) {
            /* W/S or the arrows move the highlight, as in every other list. Enter, a number or a click picks the item. */
            if (lk === 's' || lk === 'arrowdown') { p.hi = p.hi < 0 ? 0 : (p.hi + 1) % items.length; renderCombat(); }
            else if (lk === 'w' || lk === 'arrowup') { p.hi = p.hi < 0 ? items.length - 1 : (p.hi - 1 + items.length) % items.length; renderCombat(); }
            else if (lk === 'enter') { if (p.hi >= 0) finishAction({ type: 'item', id: items[p.hi] }); }
            else {
              const i = /^\d+$/.test(lk) ? (+lk) - 1 : -1;
              if (i >= 0 && i < items.length) finishAction({ type: 'item', id: items[i] });
            }
          }
          return true;
        }
        if (lk === '1') finishAction({ type: 'attack' });
        else if (lk === '2') { p.sub = 'skill'; renderCombat(); }
        else if (lk === '3') { p.sub = 'item'; p.items = battleItems(); p.hi = -1; renderCombat(); }
        else if (lk === '4') finishAction({ type: 'guard' });
        else if (lk === '5') finishAction({ type: 'flee' });
        else if (lk === '6' || lk === '7' || lk === '8') cycleOrder(+lk - 6);
        return true;
      };
      pending.click = act => {
        const map = { attack: '1', skill: '2', item: '3', guard: '4', flee: '5', back: 'escape', ok: 'enter' };
        const k = map[act] || (/^\d+$/.test(act) ? act : null);
        if (pending && k) pending.key(k);
      };
      renderCombat();
    });
  }

  function chooseTarget(view, spec) {
    return new Promise(resolve => {
      const alive = view.enemies.filter(e => e.alive).map(e => e.i);
      if (!alive.length) { resolve(null); return; }
      let cur = alive.includes(view.sel.enemy) ? view.sel.enemy : alive[0];
      let part = spec.parts ? 'torso' : null;
      const partList = () => {
        const e = view.enemies[cur], ps = ['torso'];
        for (const p of ['head', 'armL', 'armR', 'legs']) if (e.parts[p] > 0) ps.push(p);
        return ps;
      };
      const apply = () => Combat.setSel({ enemy: cur, part: spec.parts ? part : null });
      pending = {
        kind: 'target', spec,
        key(lk) {
          if (lk === 'escape') { pending = null; Combat.setSel(null); resolve(null); return true; }
          if (lk === 'enter' || lk === ' ') {
            const out = { enemy: cur, part: spec.parts ? part : 'torso' };
            pending = null; Combat.setSel(null); resolve(out); return true;
          }
          if (lk === 'tab' || lk === 'd' || lk === 'arrowright') {
            cur = alive[(alive.indexOf(cur) + 1) % alive.length];
            if (spec.parts && !partList().includes(part)) part = 'torso';
            apply(); return true;
          }
          if (lk === 'a' || lk === 'arrowleft') {
            cur = alive[(alive.indexOf(cur) - 1 + alive.length) % alive.length];
            if (spec.parts && !partList().includes(part)) part = 'torso';
            apply(); return true;
          }
          if (spec.parts && (lk === 's' || lk === 'arrowdown' || lk === 'w' || lk === 'arrowup')) {
            const ps = partList(), dir = (lk === 's' || lk === 'arrowdown') ? 1 : -1;
            part = ps[(ps.indexOf(part) + dir + ps.length) % ps.length];
            apply(); return true;
          }
          return false;
        },
        pick(enemy, p) {
          if (!pending || !alive.includes(enemy)) return;
          if (enemy !== cur) { cur = enemy; part = spec.parts ? 'torso' : null; }
          if (spec.parts && p && p !== part && partList().includes(p)) part = p;
          apply();
        },
        click(act) { if (pending && (act === 'ok' || act === 'back')) pending.key(act === 'ok' ? 'enter' : 'escape'); },
      };
      apply();
    });
  }

  function chooseAlly(view, title) {
    return new Promise(resolve => {
      const alive = view.party.filter(m => m.alive).map(m => m.i);
      if (!alive.length) { resolve(null); return; }
      let cur = alive[0];
      const apply = () => Combat.setSelAlly(cur);
      pending = {
        kind: 'ally', title,
        key(lk) {
          if (lk === 'escape') { pending = null; Combat.setSelAlly(null); resolve(null); return true; }
          if (lk === 'enter' || lk === ' ') { const a = cur; pending = null; Combat.setSelAlly(null); resolve(a); return true; }
          if (lk === 'tab' || lk === 'd' || lk === 'arrowright') { cur = alive[(alive.indexOf(cur) + 1) % alive.length]; apply(); return true; }
          if (lk === 'a' || lk === 'arrowleft') { cur = alive[(alive.indexOf(cur) - 1 + alive.length) % alive.length]; apply(); return true; }
          return false;
        },
        pick(enemy) { if (pending && alive.includes(enemy)) { cur = enemy; apply(); } },
        click(act) { if (pending && (act === 'ok' || act === 'back')) pending.key(act === 'ok' ? 'enter' : 'escape'); },
      };
      apply();
    });
  }

  function coinFlip(text, hint) {
    return new Promise(resolve => {
      pending = {
        kind: 'coin', text, hint,
        call(choice) {
          const call = choice === '1' ? 'heads' : 'tails';
          const p = Combat.coinChance();
          const right = Math.random() < p;
          const coin = right ? call : (call === 'heads' ? 'tails' : 'heads');
          pending = null;
          if (typeof Sound !== 'undefined') Sound.sfx('coin');
          Combat.note(`You call ${call}. The coin lands ${coin}. ${right ? 'A right call.' : 'A wrong call.'}`);
          resolve(right);
        },
        key(lk) {
          if (!pending) return true;
          if (lk === '1' || lk === 'h') pending.call('1');
          else if (lk === '2' || lk === 't') pending.call('2');
          return true;
        },
      };
      renderCombat();
    });
  }

  /* ---------------------------------------------------------------- */
  /* Input                                                              */
  /* ---------------------------------------------------------------- */
  const MOVE_KEYS = { w: 1, a: 1, s: 1, d: 1, arrowup: 1, arrowdown: 1, arrowleft: 1, arrowright: 1 };

  function onKey(e) {
    if (!e) return;
    const k = e.key || '';
    const lk = k.toLowerCase();
    if (modal) {
      if (e.preventDefault) e.preventDefault();
      if (modal.key) modal.key(lk, e);
      else if (lk === 'escape' || lk === 'enter') closeModal();
      return;
    }
    if (lk === 'm' && (screen === 'game' || screen === 'combat')) { toggleSound(); return; }
    if (pending && pending.key) {
      const r = pending.key(lk, e);
      if (r === true) { if (e.preventDefault) e.preventDefault(); return; }
    }
    if (screen === 'game') {
      if (MOVE_KEYS[lk]) { held[lk] = true; if (e.preventDefault) e.preventDefault(); return; }
      if (lk === 'e') { interact(); return; }
      if (lk === 'i') { openPack(); return; }
      if (lk === 't') { openTalk(); return; }
      if (lk === 'escape') { openMenu(); return; }
      if (lk === 'h') { openHelp(); return; }
      return;
    }
    if (screen === 'title') {
      if (lk === 'enter') openSelect();
      else if (lk === 'c') continueRun();
      else if (lk === 'h') openHelp();
      return;
    }
    if (screen === 'select') {
      const keys = Object.keys(CLASSES);
      const idx = k.length === 1 ? (+k) - 1 : -1;
      if (Number.isInteger(idx) && idx >= 0 && keys[idx]) chooseClass(keys[idx]);
      else if (lk === 'escape') show('title');
      return;
    }
    if (screen === 'intro') {
      if (lk === 'enter' || lk === ' ') beginRun();
      else if (lk === 'm') toggleMode();
      else if (lk === 'escape') show('title');
      return;
    }
    if (screen === 'end') {
      if (lk === 'enter') { state = null; show('title'); }
    }
  }
  function onKeyUp(e) {
    if (!e) return;
    const k = e.key || '';
    held[k.toLowerCase()] = false;
  }

  /* ---------------------------------------------------------------- */
  /* Drawing and frame loop                                             */
  /* ---------------------------------------------------------------- */
  function drawGame(time) {
    if (!state || !state.map) return;
    const cv = $('map-canvas'); if (!cv) return;
    Dungeon.draw(cv.getContext('2d'), { map: state.map, state, px: av.x, py: av.y, facing: state.facing, time });
  }
  function drawCombat(time) {
    const v = Combat.getView(); if (!v) return;
    const cv = $('battle-canvas'); if (!cv) return;
    BattleScene.draw(cv.getContext('2d'), v, time);
  }
  function frame(ts) {
    if (!rafOn) return;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);
    const dt = Math.min(60, Math.max(0, ts - lastTs || 16));
    lastTs = ts;
    if (screen === 'game' && state) {
      update(dt);
      drawGame(ts);
      updatePrompt();
      hudClock += dt;
      if (hudClock > 400) { hudClock = 0; if (!modal && !pending) renderHud(); }
    } else if (screen === 'combat') {
      drawCombat(ts);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Wiring and public API                                              */
  /* ---------------------------------------------------------------- */
  const ui = {
    refresh: renderCombat,
    chooseAction, chooseTarget, chooseAlly, coinFlip,
    sleep: ms => new Promise(r => setTimeout(r, ms)),
  };

  function bind(id, fn) { const el = $(id); if (el) el.onclick = fn; }

  function init() {
    bind('btn-new', openSelect);
    bind('btn-continue', continueRun);
    bind('btn-help', openHelp);
    bind('btn-select-back', () => show('title'));
    bind('btn-begin', beginRun);
    bind('btn-intro-back', () => show('title'));
    bind('btn-pack', openPack);
    bind('btn-talk', openTalk);
    bind('btn-help-game', openHelp);
    bind('btn-menu', openMenu);
    bind('btn-again', () => { state = null; show('title'); });
    bind('btn-mode', toggleMode);
    bind('btn-sound-title', toggleSound);
    bind('btn-sound-game', toggleSound);
    refreshToggles();
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    show('title');
    rafOn = true; lastTs = 0;
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }

  return {
    ui,
    get state() { return state; },
    get screen() { return screen; },
    get pending() { return pending; },
    get modal() { return modal; },
    get avatar() { return av; },
    onKey, onKeyUp, update, frame, drawGame, drawCombat,
    giveItem: addItem, addCoins,
    saveGame, loadGame, deleteSave, hasSave,
    chooseClass, beginRun, continueRun, openSelect, show,
    interact, openPack, openTalk, openMenu, openHelp, descend,
    startCombat, finishCombat, renderHud, renderCombat, updatePrompt,
    closeModal,
  };
})();
const UI = Game.ui;
