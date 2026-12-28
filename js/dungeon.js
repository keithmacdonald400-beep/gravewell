'use strict';
/* GRAVEWELL — dungeon generation, map rules and map drawing. */

const Dungeon = (() => {
  const TILE = 36;
  const FOE_STEP_MS = 230; // how long a foe takes to step to the next tile
  const YARD_W = 9, YARD_H = 7; // Floor I starts outside: the size of the castle yard room
  const WALL = 0, FLOOR = 1;
  const W = 46, H = 30;
  const CONTAINERS = new Set(['crate', 'barrel', 'weapon_rack', 'armor_rack']);
  const SECRET = 2; // a wall tile that hides a passage; becomes FLOOR once searched and opened
  const LIGHT_TYPES = new Set(['brazier', 'shrine', 'statue']);

  /* Deterministic random from a seed, so every floor keeps its shape. */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hash2(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /* ---------------------------------------------------------------- */
  /* Generation                                                         */
  /* ---------------------------------------------------------------- */
  function generate(fi, spawn) {
    const f = FLOORS[fi];
    /* spawn comes from floorSpawns(fi) and is saved in the run flags. The all-true default is only
     * for tests and tools that call generate(fi) directly; the game always passes spawn. */
    const sp = Object.assign({ merchant: true, npc: true, circle: true }, spawn || {});
    const rnd = mulberry32(f.seed + fi * 97 + 5);
    const yardFi = fi === 0;                 // Floor I begins outside, in the yard before the castle gate
    const tiles = new Uint8Array(W * H);
    const rooms = [];
    let tries = 0;
    while (rooms.length < f.rooms && tries < 600) {
      tries++;
      let rw = 5 + Math.floor(rnd() * 4);
      let rh = 4 + Math.floor(rnd() * 3);
      if (yardFi && rooms.length === 0) { rw = YARD_W; rh = YARD_H; }
      const rx = 1 + Math.floor(rnd() * (W - rw - 2));
      const ry = 1 + Math.floor(rnd() * (H - rh - 2));
      const r = { x: rx, y: ry, w: rw, h: rh, cx: rx + (rw >> 1), cy: ry + (rh >> 1) };
      if (rooms.some(o => rx < o.x + o.w + 2 && rx + rw + 2 > o.x && ry < o.y + o.h + 2 && ry + rh + 2 > o.y)) continue;
      rooms.push(r);
    }
    for (const r of rooms) {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) tiles[y * W + x] = FLOOR;
    }
    function hcorr(x1, x2, y) { for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) tiles[y * W + x] = FLOOR; }
    function vcorr(y1, y2, x) { for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) tiles[y * W + x] = FLOOR; }
    /* Floor I: outdoor 1 = the yard (room 0), 2 = the path from the yard to the castle gate.
     * The gate is the first castle room tile that the path from the yard reaches. */
    const outdoor = new Uint8Array(W * H);
    let gate = null;
    const inRoom = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
    if (yardFi) {
      const yr = rooms[0];
      for (let y = yr.y; y < yr.y + yr.h; y++) for (let x = yr.x; x < yr.x + yr.w; x++) outdoor[y * W + x] = 1;
    }
    for (let i = 1; i < rooms.length; i++) {
      const a = rooms[i - 1], b = rooms[i];
      const horizFirst = rnd() < 0.5;
      if (horizFirst) { hcorr(a.cx, b.cx, a.cy); vcorr(a.cy, b.cy, b.cx); }
      else { vcorr(a.cy, b.cy, a.cx); hcorr(a.cx, b.cx, b.cy); }
      if (yardFi && i === 1) {
        /* Follow the chain corridor from the yard to the next room: everything before the first
         * castle room tile is the outside path; that first room tile is the gate. */
        const path = [];
        const addTile = (x, y) => { const last = path[path.length - 1]; if (!last || last[0] !== x || last[1] !== y) path.push([x, y]); };
        if (horizFirst) {
          for (let x = Math.min(a.cx, b.cx); x <= Math.max(a.cx, b.cx); x++) addTile(x, a.cy);
          for (let y = Math.min(a.cy, b.cy); y <= Math.max(a.cy, b.cy); y++) addTile(b.cx, y);
        } else {
          for (let y = Math.min(a.cy, b.cy); y <= Math.max(a.cy, b.cy); y++) addTile(a.cx, y);
          for (let x = Math.min(a.cx, b.cx); x <= Math.max(a.cx, b.cx); x++) addTile(x, b.cy);
        }
        for (const [px, py] of path) {
          if (inRoom(rooms[0], px, py)) continue;
          if (rooms.some((r, k) => k > 0 && inRoom(r, px, py))) { if (!gate) gate = { x: px, y: py }; break; }
          outdoor[py * W + px] = 2;
        }
      }
    }
    if (rooms.length > 3) {
      const a = rooms[rooms.length - 1], b = rooms[2];
      hcorr(a.cx, b.cx, a.cy); vcorr(a.cy, b.cy, b.cx);
    }
    /* Side paths: extra corridors between rooms that are not neighbours in the chain. They cut loops
     * into the floor, so there is more than one way from room to room. */
    const linked = new Set();
    const pairKey = (i, j) => (i < j ? i + ':' + j : j + ':' + i);
    for (let i = 1; i < rooms.length; i++) linked.add(pairKey(i - 1, i));
    if (rooms.length > 3) linked.add(pairKey(rooms.length - 1, 2));
    for (let made = 0, t = 0; made < (f.loops || 0) && t < 80; t++) {
      const ai = Math.floor(rnd() * rooms.length), bi = Math.floor(rnd() * rooms.length);
      if (ai === bi || linked.has(pairKey(ai, bi))) continue;
      if (yardFi && (ai === 0 || bi === 0)) continue;      // the yard has one way in: the gate
      linked.add(pairKey(ai, bi));
      const a = rooms[ai], b = rooms[bi];
      if (rnd() < 0.5) { hcorr(a.cx, b.cx, a.cy); vcorr(a.cy, b.cy, b.cx); }
      else { vcorr(a.cy, b.cy, a.cx); hcorr(a.cx, b.cx, b.cy); }
      made++;
    }

    /* Distance from the start room, by walking. */
    const start = { x: rooms[0].cx, y: rooms[0].cy };
    const dist = new Int32Array(W * H).fill(-1);
    const q = [start.y * W + start.x];
    dist[q[0]] = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi], cx = c % W, cy = (c / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (tiles[ni] !== FLOOR || dist[ni] >= 0) continue;
        dist[ni] = dist[c] + 1; q.push(ni);
      }
    }
    const others = rooms.slice(1).sort((a, b) => (dist[b.cy * W + b.cx] || 0) - (dist[a.cy * W + a.cx] || 0));
    const bossRoom = others[0] || rooms[0];
    const stairRoom = others[1] || others[0] || rooms[0];
    const midRooms = rooms.slice(1).filter(r => r !== bossRoom && r !== stairRoom);
    const pick = arr => arr[Math.floor(rnd() * arr.length)];
    /* Rest room: one middle room holds two beds. The other middle rooms are fallbacks if it cannot fit both.
     * The statue and the scarce encounters go elsewhere. */
    const restChoices = midRooms.slice();
    let restRoom = restChoices.length ? restChoices.splice(Math.floor(rnd() * restChoices.length), 1)[0] : null;

    const entities = [];
    const solidTaken = new Set();
    const tileKey = (x, y) => x + ',' + y;
    /* Reserve each room center and its cross so nothing solid plugs a corridor. */
    for (const r of rooms) {
      solidTaken.add(tileKey(r.cx, r.cy));
      solidTaken.add(tileKey(r.cx + 1, r.cy)); solidTaken.add(tileKey(r.cx - 1, r.cy));
      solidTaken.add(tileKey(r.cx, r.cy + 1)); solidTaken.add(tileKey(r.cx, r.cy - 1));
    }
    /* Reserve doorway tiles: a room-edge tile where a corridor enters. A solid object there (merchant,
     * statue, shrine, an unopened chest) would seal the room and everything behind it. */
    for (const r of rooms) {
      for (let x = r.x; x < r.x + r.w; x++) for (let y = r.y; y < r.y + r.h; y++) {
        if (x > r.x && x < r.x + r.w - 1 && y > r.y && y < r.y + r.h - 1) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx >= r.x && nx < r.x + r.w && ny >= r.y && ny < r.y + r.h) continue;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if (tiles[ny * W + nx] === FLOOR) { solidTaken.add(tileKey(x, y)); break; }
        }
      }
    }
    /* A solid object needs a floor tile with all four neighbours free of other solids. Solids never touch,
     * so no prop can seal off a tile: a foe always keeps a way out of its corner. */
    function spot(room) {
      const free = (x, y) => !solidTaken.has(tileKey(x, y)) && !solidTaken.has(tileKey(x + 1, y)) &&
        !solidTaken.has(tileKey(x - 1, y)) && !solidTaken.has(tileKey(x, y + 1)) && !solidTaken.has(tileKey(x, y - 1));
      for (let i = 0; i < 80; i++) {
        const x = room.x + Math.floor(rnd() * room.w);
        const y = room.y + Math.floor(rnd() * room.h);
        if (free(x, y)) return { x, y };
      }
      for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) {
        if (free(x, y)) return { x, y };
      }
      return null;
    }
    function add(room, e, strict) {
      /* If this room has no room left, try other rooms before giving up. A strict placement stays put.
       * Nothing ever falls back into the outdoor yard on Floor I. */
      let s = spot(room);
      for (let i = 0; !strict && !s && i < 12; i++) {
        const r = pick(rooms);
        if (yardFi && r === rooms[0] && room !== rooms[0]) continue;
        s = spot(r);
      }
      if (!s) return null;
      e.x = s.x; e.y = s.y;
      solidTaken.add(tileKey(s.x, s.y));
      entities.push(e);
      return e;
    }
    function addAt(x, y, e) {
      e.x = x; e.y = y; entities.push(e); return e;
    }
    /* A hidden passage: a secret door in the wall of a room, a short tunnel and a small chamber cut
     * into solid rock. The chamber holds the floor's hidden boss. Returns null if no clean spot is found. */
    function carveSecret() {
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let attempt = 0; attempt < 400; attempt++) {
        const r = rooms[1 + Math.floor(rnd() * (rooms.length - 1))];
        const d = dirs[Math.floor(rnd() * 4)];
        let dx, dy;
        if (d[0] === 1) { dx = r.x + r.w; dy = r.y + 1 + Math.floor(rnd() * Math.max(1, r.h - 2)); }
        else if (d[0] === -1) { dx = r.x - 1; dy = r.y + 1 + Math.floor(rnd() * Math.max(1, r.h - 2)); }
        else if (d[1] === 1) { dy = r.y + r.h; dx = r.x + 1 + Math.floor(rnd() * Math.max(1, r.w - 2)); }
        else { dy = r.y - 1; dx = r.x + 1 + Math.floor(rnd() * Math.max(1, r.w - 2)); }
        const tx = dx + d[0], ty = dy + d[1];          // tunnel tile
        const cx = dx + d[0] * 3, cy = dy + d[1] * 3;  // chamber centre
        const x0 = cx - 1, y0 = cy - 1;                // chamber top-left corner (3x3)
        if (x0 - 1 < 1 || y0 - 1 < 1 || x0 + 4 > W - 1 || y0 + 4 > H - 1) continue;
        /* Tunnel, chamber and a one-tile wall ring around the chamber must all be solid rock. */
        let ok = true;
        for (let yy = y0 - 1; yy <= y0 + 3 && ok; yy++) for (let xx = x0 - 1; xx <= x0 + 3; xx++) {
          if (tiles[yy * W + xx] !== WALL) { ok = false; break; }
        }
        if (!ok) continue;
        /* The door tile and the two tiles beside it must be rock too, so the door never sits in a corridor. */
        if (tiles[dy * W + dx] !== WALL) continue;
        const lat = d[0] !== 0 ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]];
        if (lat.some(([lx, ly]) => tiles[(dy + ly) * W + (dx + lx)] !== WALL)) continue;
        tiles[dy * W + dx] = SECRET;
        tiles[ty * W + tx] = FLOOR;
        for (let yy = y0; yy <= y0 + 2; yy++) for (let xx = x0; xx <= x0 + 2; xx++) tiles[yy * W + xx] = FLOOR;
        return { door: { x: dx, y: dy }, cx, cy };
      }
      return null;
    }

    /* Start room: the Ember Altar only. The merchant, the captive and the blood circle
     * appear only when the run rolled them for this floor. */
    add(rooms[0], { id: 'shrine', type: 'shrine' });
    /* Rest room: two beds in one room, never split. Sleep in one to heal and save the game. If the chosen
     * room cannot fit both, put the first bed back and try the next middle room. */
    while (restRoom) {
      const bed0 = add(restRoom, { id: 'bed0', type: 'bed' }, true);
      const bed1 = bed0 && add(restRoom, { id: 'bed1', type: 'bed' }, true);
      if (bed1) break;
      if (bed0) { entities.pop(); solidTaken.delete(tileKey(bed0.x, bed0.y)); }
      restRoom = restChoices.length ? restChoices.splice(Math.floor(rnd() * restChoices.length), 1)[0] : null;
    }

    /* Statue and the scarce encounters in the middle rooms (not the rest room). */
    const freeMids = midRooms.filter(r => r !== restRoom);
    const sideRooms = freeMids.length ? freeMids : others;
    add(pick(sideRooms), { id: 'statue', type: 'statue', god: f.statue });
    if (sp.merchant) add(pick(sideRooms), { id: 'merchant', type: 'merchant' });
    if (sp.circle) add(pick(sideRooms), { id: 'circle', type: 'circle' });
    /* A captive: the floor's own on Floors I and II, or whoever never joined on Floor III (spawn.npc is a
     * follower id there). The all-true test default keeps the floor's own captive. */
    const npcWho = sp.npc === true ? f.npc : sp.npc;
    if (npcWho) add(pick(sideRooms), { id: 'npc', type: 'npc', who: npcWho });

    /* Boss and stairs sit on room centers (walk-over triggers). */
    addAt(bossRoom.cx, bossRoom.cy, { id: 'boss', type: 'boss', key: f.boss });
    if (fi < FLOORS.length - 1) addAt(stairRoom.cx, stairRoom.cy, { id: 'stairs', type: 'stairs' });

    /* Chests. Chest 0 holds the floor relic. Chest 1 holds the Cell Key if Mara is here.
     * All other chests are filled at floor entry by Game.ensureChestLoot: rolled once per run and kept in flags. */
    for (let i = 0; i < f.chests; i++) {
      const c = { id: 'chest' + i, type: 'chest', items: [], coins: 0, relic: null };
      if (i === 0) c.relic = fi;
      else if (i === 1 && npcWho === 'mara') { c.items.push('key'); c.coins = 1; }
      add(pick(others), c);
    }
    const clutter = (type, n, prefix) => {
      for (let i = 0; i < n; i++) add(pick(rooms.slice(1)), { id: prefix + i, type });
    };
    clutter('crate', f.crates, 'crate');
    clutter('barrel', f.barrels, 'barrel');
    clutter('weapon_rack', f.weaponRacks, 'wrack');
    clutter('armor_rack', f.armorRacks, 'arack');
    for (let i = 0; i < f.braziers; i++) add(pick(others), { id: 'brazier' + i, type: 'brazier' });

    /* Enemies. */
    let n = 0;
    for (const key of f.enemies) {
      const room = pick(others.filter(r => r !== bossRoom).length ? others.filter(r => r !== bossRoom) : others);
      add(room, { id: 'foe' + (n++), type: 'enemy', key });
    }

    /* Hidden passage and the hidden boss that waits behind it. */
    let secret = null;
    if (f.hiddenBoss) {
      const sec = carveSecret();
      if (sec) {
        secret = { x: sec.door.x, y: sec.door.y };
        addAt(sec.cx, sec.cy, { id: 'hboss', type: 'boss', key: f.hiddenBoss });
      }
    }

    return { fi, w: W, h: H, tiles, rooms, start, entities, name: f.name, sub: f.sub, secret,
      outdoor, gate, outdoorName: f.outdoorName || null };
  }

  /* ---------------------------------------------------------------- */
  /* Map rules                                                          */
  /* ---------------------------------------------------------------- */
  function isDone(state, fi, e) {
    const k = fi + ':' + e.id;
    if (CONTAINERS.has(e.type) || e.type === 'chest') return !!state.opened[k];
    if (e.type === 'enemy' || e.type === 'boss') return !!state.cleared[k];
    if (e.type === 'npc') return !!state.flags['npc_' + k];
    if (e.type === 'statue') return !!state.flags['statue_' + fi];
    return false;
  }
  function gone(state, fi, e) {
    const k = fi + ':' + e.id;
    if (e.type === 'enemy' || e.type === 'boss') return !!state.cleared[k];
    if (e.type === 'npc') return !!state.flags['npc_' + k];
    return false;
  }
  function blocks(state, fi, e) {
    if (e.type === 'statue') return true;
    if (e.type === 'enemy' || e.type === 'boss') return !isDone(state, fi, e);
    if (CONTAINERS.has(e.type) || e.type === 'chest') return !isDone(state, fi, e);
    if (e.type === 'npc') return !isDone(state, fi, e);
    if (e.type === 'shrine' || e.type === 'merchant' || e.type === 'bed') return true;
    return false;
  }
  /* Open the hidden passage if the hero has already found it (the flag is saved with the run). */
  function revealSecret(map, state) {
    if (map && map.secret && state && state.flags && state.flags['secret_' + map.fi]) map.tiles[map.secret.y * map.w + map.secret.x] = FLOOR;
  }
  function entitiesAt(map, x, y) {
    const out = [];
    for (const e of map.entities) if (e.x === x && e.y === y) out.push(e);
    return out;
  }
  function canWalk(map, state, x, y) {
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) return false;
    if (map.tiles[y * map.w + x] !== FLOOR) return false;
    for (const e of entitiesAt(map, x, y)) if (blocks(state, map.fi, e)) return false;
    return true;
  }
  /* True when the tile is outside the castle: the Floor I yard or the path to its gate. */
  function isOutside(map, x, y) {
    if (!map || !map.outdoor || x < 0 || y < 0 || x >= map.w || y >= map.h) return false;
    return map.outdoor[y * map.w + x] > 0;
  }
  /* Straight line of sight between two tiles; walls and closed secret doors block it. */
  function hasLineOfSight(map, x0, y0, x1, y1) {
    let x = x0, y = y0;
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    while (true) {
      if (x === x1 && y === y1) return true;
      if (!(x === x0 && y === y0) && map.tiles[y * map.w + x] !== FLOOR) return false;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
  }
  function isInteractable(state, fi, e) {
    if (e.type === 'enemy' || e.type === 'boss' || e.type === 'brazier') return false;
    if (e.type === 'merchant' || e.type === 'statue') return true;
    return !isDone(state, fi, e);
  }
  /* Interactable things on the hero's tile or next to it, facing side first. */
  function interactables(map, state, px, py, facing) {
    const order = [];
    if (facing === 'up') order.push([0, -1], [-1, 0], [1, 0], [0, 1]);
    else if (facing === 'down') order.push([0, 1], [-1, 0], [1, 0], [0, -1]);
    else if (facing === 'left') order.push([-1, 0], [0, -1], [0, 1], [1, 0]);
    else order.push([1, 0], [0, -1], [0, 1], [-1, 0]);
    order.push([0, 0]);
    const out = [];
    for (const [dx, dy] of order) {
      const x = px + dx, y = py + dy;
      for (const e of map.entities) {
        if (e.x !== x || e.y !== y) continue;
        if (e.type === 'stairs') { if (dx === 0 && dy === 0) out.push(e); continue; }
        if (isInteractable(state, map.fi, e)) out.push(e);
      }
      /* A wall that hides a passage. It is found by standing next to it (or by bumping into it). */
      if (map.secret && map.secret.x === x && map.secret.y === y && map.tiles[y * map.w + x] === SECRET) out.push({ type: 'secret', x, y });
    }
    return out;
  }
  function isLit(map, state, x, y) {
    if (state.torch > 0) return true;
    for (const e of map.entities) {
      if (!LIGHT_TYPES.has(e.type)) continue;
      const d = Math.max(Math.abs(e.x - x), Math.abs(e.y - y));
      if (d <= BRAZIER_LIGHT) return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------- */
  /* Drawing                                                            */
  /* ---------------------------------------------------------------- */
  const PALETTES = [
    { floor: '#2c2d28', floorAlt: '#272822', grout: '#0b0c0a', wallTop: '#3d4037', wallFace: '#1c1e19',
      wallEdge: '#5b5f52', speck: '#3a3d35', water: null, glow: 'rgba(214,98,44,' },
    { floor: '#222b28', floorAlt: '#1d2523', grout: '#090f0e', wallTop: '#31403a', wallFace: '#16201d',
      wallEdge: '#4f635a', speck: '#2c3934', water: 'rgba(140,190,175,', glow: 'rgba(214,104,52,' },
    { floor: '#281e1a', floorAlt: '#231916', grout: '#0d0807', wallTop: '#3a2a22', wallFace: '#1b110e',
      wallEdge: '#66321f', speck: '#402c24', water: null, glow: 'rgba(236,100,44,' },
  ];

  let darkCanvas = null, darkCtx = null;

  /* A wall tile that touches outside ground is drawn as mossy outer wall. */
  function nearOutside(map, x, y) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      if (map.outdoor[ny * map.w + nx]) return true;
    }
    return false;
  }

  /* Outside ground: dark yard grass (kind 1) and the trodden path to the gate (kind 2). */
  function drawOutdoorGround(ctx, sx, sy, x, y, kind) {
    const h = hash2(x, y);
    if (kind === 1) {
      ctx.fillStyle = (x + y) & 1 ? '#1c2719' : '#192315';
      ctx.fillRect(sx, sy, TILE, TILE);
      if (h > 0.5) {
        ctx.fillStyle = 'rgba(40,33,24,0.6)';
        ctx.beginPath();
        ctx.ellipse(sx + 8 + hash2(x + 5, y) * 20, sy + 8 + hash2(x, y + 9) * 20, 7 + h * 6, 4 + h * 3, h * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = h > 0.5 ? '#35492b' : '#2b3d24'; ctx.lineWidth = 1.4;
      for (let k = 0; k < 3; k++) {
        const gx = sx + 5 + hash2(x * 3 + k + 1, y * 7) * 26, gy = sy + 6 + hash2(x * 5, y * 3 + k + 1) * 25;
        ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx - 2.5, gy - 5); ctx.moveTo(gx, gy); ctx.lineTo(gx + 2.5, gy - 4); ctx.stroke();
      }
      if (h > 0.86) { ctx.fillStyle = '#5d5647'; ctx.fillRect(sx + 8 + h * 16, sy + 22 - h * 12, 4, 3); }
      ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, TILE - 1, TILE - 1);
    } else {
      ctx.fillStyle = (x + y) & 1 ? '#342c21' : '#2f281e';
      ctx.fillRect(sx, sy, TILE, TILE);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, TILE - 1, TILE - 1);
      for (let k = 0; k < 2; k++) {
        const hx = hash2(x * 3 + k * 11 + 2, y), hy = hash2(x + 1, y * 5 + k * 7 + 3);
        ctx.fillStyle = hx > 0.5 ? '#473e30' : '#3c352a';
        ctx.beginPath(); ctx.ellipse(sx + 8 + hx * 20, sy + 8 + hy * 20, 4 + hx * 3, 3 + hy * 2, hx * 3, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.stroke();
      }
    }
  }

  /* The castle gate stands on its first floor tile inside the castle. A band of iron bars sits on
   * the outside edge of that tile, across the way in. */
  function drawGate(ctx, map, sx, sy) {
    const g = map.gate;
    let ddx = 0, ddy = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = g.x + dx, ny = g.y + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      if (map.outdoor[ny * map.w + nx]) { ddx = -dx; ddy = -dy; break; }   // the way in, from outside to inside
    }
    if (!ddx && !ddy) return;
    ctx.save();
    ctx.translate(sx + TILE / 2, sy + TILE / 2);
    ctx.rotate(Math.atan2(ddy, ddx));                 // the way in now points along +x
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(-TILE / 2 + 8, -TILE / 2, 3, TILE);  // threshold shadow
    /* raised portcullis: an iron band with bars on the outside edge */
    ctx.fillStyle = '#101116';
    ctx.fillRect(-TILE / 2, -TILE / 2, 9, TILE);
    ctx.strokeStyle = '#3d434d'; ctx.lineWidth = 1.6;
    for (let yy = -TILE / 2 + 4; yy < TILE / 2; yy += 6) {
      ctx.beginPath(); ctx.moveTo(-TILE / 2 + 1, yy); ctx.lineTo(-TILE / 2 + 8, yy); ctx.stroke();
    }
    ctx.strokeStyle = '#b9b29a'; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(-TILE / 2 + 8.5, -TILE / 2); ctx.lineTo(-TILE / 2 + 8.5, TILE / 2); ctx.stroke();
    /* stone jambs and ember lamps on both sides of the entrance */
    ctx.fillStyle = '#4b4a41';
    ctx.fillRect(-TILE / 2 - 1, -TILE / 2, 11, 8);
    ctx.fillRect(-TILE / 2 - 1, TILE / 2 - 8, 11, 8);
    ctx.strokeStyle = '#070606'; ctx.lineWidth = 2;
    ctx.strokeRect(-TILE / 2 - 1, -TILE / 2, 11, 8);
    ctx.strokeRect(-TILE / 2 - 1, TILE / 2 - 8, 11, 8);
    ctx.fillStyle = '#f0a04a';
    ctx.fillRect(-TILE / 2 + 3, -TILE / 2 + 2, 3, 3);
    ctx.fillRect(-TILE / 2 + 3, TILE / 2 - 6, 3, 3);
    ctx.restore();
  }

  function draw(ctx, view) {
    const map = view.map, state = view.state, time = view.time || 0;
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    const pal = PALETTES[map.fi] || PALETTES[0];
    const leader = state.party[0];

    let camX = view.px * TILE - cw / 2 + TILE / 2;
    let camY = view.py * TILE - ch / 2 + TILE / 2;
    camX = Math.max(0, Math.min(Math.max(0, map.w * TILE - cw), camX));
    camY = Math.max(0, Math.min(Math.max(0, map.h * TILE - ch), camY));
    if (map.w * TILE < cw) camX = (map.w * TILE - cw) / 2;
    if (map.h * TILE < ch) camY = (map.h * TILE - ch) / 2;
    const ox = -Math.round(camX), oy = -Math.round(camY);
    const x0 = Math.max(0, Math.floor(camX / TILE)), x1 = Math.min(map.w - 1, Math.floor((camX + cw) / TILE));
    const y0 = Math.max(0, Math.floor(camY / TILE)), y1 = Math.min(map.h - 1, Math.floor((camY + ch) / TILE));

    ctx.fillStyle = '#07060a';
    ctx.fillRect(0, 0, cw, ch);

    /* Outside ground on Floor I: the yard and the path to the castle gate. */
    if (map.outdoor) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const od = map.outdoor[y * map.w + x];
          if (od) drawOutdoorGround(ctx, x * TILE + ox, y * TILE + oy, x, y, od);
        }
      }
    }

    /* Floors first, then walls, so the wall faces sit on top. */
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const sx = x * TILE + ox, sy = y * TILE + oy;
        if (map.tiles[y * map.w + x] === FLOOR && !(map.outdoor && map.outdoor[y * map.w + x])) {
          ctx.fillStyle = (x + y) & 1 ? pal.floor : pal.floorAlt;
          ctx.fillRect(sx, sy, TILE, TILE);
          ctx.strokeStyle = pal.grout; ctx.lineWidth = 2;
          ctx.strokeRect(sx + 1, sy + 1, TILE - 2, TILE - 2);
          const h = hash2(x, y);
          if (h > 0.62) {
            ctx.fillStyle = pal.speck;
            const px = sx + 5 + Math.floor(hash2(x + 3, y) * 22);
            const py = sy + 5 + Math.floor(hash2(x, y + 7) * 22);
            ctx.fillRect(px, py, 3, 2);
            if (h > 0.86) ctx.fillRect(px + 7, py + 6, 5, 2);
          }
          /* ink crack in the slab */
          if (h > 0.5) {
            ctx.strokeStyle = 'rgba(0,0,0,0.72)'; ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(sx + 6 + h * 10, sy + 3);
            ctx.lineTo(sx + 10 + h * 9, sy + 12 + h * 6);
            ctx.lineTo(sx + 7 + h * 13, sy + TILE - 4);
            ctx.stroke();
          }
          if (h < 0.5) {
            ctx.strokeStyle = 'rgba(214,210,188,0.08)'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(sx + 4, sy + 3); ctx.lineTo(sx + TILE - 5, sy + 3); ctx.stroke();
          }
          if (pal.water && h > 0.72) {
            const a = 0.05 + 0.05 * Math.sin(time / 700 + x * 1.3 + y * 0.7);
            ctx.fillStyle = pal.water + a.toFixed(3) + ')';
            ctx.fillRect(sx + 3, sy + 6 + ((x * 5 + y * 3) % 18), 16, 2);
          }
        }
      }
    }
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (map.tiles[y * map.w + x] === FLOOR) continue;
        const isSecret = map.tiles[y * map.w + x] === SECRET;
        const sx = x * TILE + ox, sy = y * TILE + oy;
        const ow = map.outdoor && nearOutside(map, x, y);
        const wTop = ow ? '#37402d' : pal.wallTop, wAlt = ow ? '#2a3324' : pal.floorAlt;
        const wFace = ow ? '#181d13' : pal.wallFace, wEdge = ow ? '#5f6a4d' : pal.wallEdge;
        ctx.fillStyle = wTop;
        ctx.fillRect(sx, sy, TILE, TILE);
        ctx.fillStyle = wAlt;
        if (hash2(x * 3, y * 5) > 0.7) ctx.fillRect(sx + 6, sy + 8, 8, 3);
        /* rough stone blocks with ink joints */
        const odd = (x + y) & 1;
        ctx.strokeStyle = 'rgba(0,0,0,0.78)'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy + TILE / 2); ctx.lineTo(sx + TILE, sy + TILE / 2);
        ctx.moveTo(sx + (odd ? TILE * 0.5 : 0), sy); ctx.lineTo(sx + (odd ? TILE * 0.5 : 0), sy + TILE / 2);
        ctx.moveTo(sx + (odd ? TILE * 0.25 : TILE * 0.75), sy + TILE / 2); ctx.lineTo(sx + (odd ? TILE * 0.25 : TILE * 0.75), sy + TILE);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(222,218,190,0.07)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(sx + 3, sy + 2); ctx.lineTo(sx + TILE - 4, sy + 2); ctx.stroke();
        const belowFloor = y + 1 < map.h && map.tiles[(y + 1) * map.w + x] === FLOOR;
        if (belowFloor) {
          ctx.fillStyle = wFace;
          ctx.fillRect(sx, sy + TILE - 14, TILE, 14);
          ctx.fillStyle = wEdge;
          ctx.fillRect(sx, sy + TILE - 14, TILE, 2);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.fillRect(sx, sy + TILE - 8, TILE, 1);
          ctx.fillRect(sx + 11, sy + TILE - 14, 1, 6);
          ctx.fillRect(sx + 25, sy + TILE - 14, 1, 6);
          ctx.fillRect(sx + 5, sy + TILE - 8, 1, 6);
          ctx.fillRect(sx + 18, sy + TILE - 8, 1, 6);
          ctx.fillStyle = 'rgba(0,0,0,0.9)';
          ctx.fillRect(sx, sy + TILE - 2, TILE, 2);
        }
        /* edge shadow on top of the wall block */
        if (y - 1 >= 0 && map.tiles[(y - 1) * map.w + x] === FLOOR) {
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.fillRect(sx, sy, TILE, 3);
        }
        /* Moss and ivy on the outer wall around the yard. */
        if (ow) {
          const mh = hash2(x * 5, y * 7);
          ctx.fillStyle = 'rgba(70,96,52,0.5)';
          ctx.fillRect(sx + 3 + mh * 14, sy + 3 + hash2(x, y * 2) * 14, 9 + mh * 6, 4);
          if (mh > 0.5) {
            ctx.strokeStyle = 'rgba(84,112,62,0.65)'; ctx.lineWidth = 1.6;
            const ix = sx + 5 + mh * 22;
            ctx.beginPath(); ctx.moveTo(ix, sy + 2); ctx.quadraticCurveTo(ix + 4, sy + 12, ix - 1, sy + 22); ctx.stroke();
          }
        }
        /* A secret door looks like wall, with one hairline crack and a faint draft of warm air. */
        if (isSecret) {
          ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.moveTo(sx + TILE * 0.3, sy + 5); ctx.lineTo(sx + TILE * 0.55, sy + 14); ctx.lineTo(sx + TILE * 0.34, sy + TILE - 6); ctx.stroke();
          ctx.strokeStyle = 'rgba(222,218,190,0.12)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(sx + TILE * 0.55, sy + 14); ctx.lineTo(sx + TILE * 0.78, sy + TILE - 14); ctx.stroke();
        }
      }
    }

    if (map.gate) drawGate(ctx, map, map.gate.x * TILE + ox, map.gate.y * TILE + oy);

    /* Entities. */
    for (const e of map.entities) {
      /* A foe that is stepping to a new tile is drawn halfway between the two tiles. */
      let ex = e.x, ey = e.y;
      if (e.moveAt != null) {
        const t = Math.min(1, Math.max(0, (time - e.moveAt) / FOE_STEP_MS));
        ex = e.fromX + (e.x - e.fromX) * t; ey = e.fromY + (e.y - e.fromY) * t;
        if (t >= 1) e.moveAt = null;
      }
      if (ex < x0 - 1 || ex > x1 + 1 || ey < y0 - 1 || ey > y1 + 1) continue;
      if (gone(state, map.fi, e)) continue;
      drawEntity(ctx, e, ex * TILE + ox, ey * TILE + oy, map.fi, state, time);
    }

    /* Bodies of foes killed on this floor. They lie where they fell until the hero moves on. */
    if (state.corpses) {
      for (const k in state.corpses) {
        const c = state.corpses[k];
        if (c.floor !== map.fi) continue;
        if (c.x < x0 - 1 || c.x > x1 + 1 || c.y < y0 - 1 || c.y > y1 + 1) continue;
        drawCorpse(ctx, c, c.x * TILE + ox + TILE / 2, c.y * TILE + oy + TILE - 3);
      }
    }

    /* Hero. */
    const hx = view.px * TILE + ox + TILE / 2;
    const hy = view.py * TILE + oy + TILE / 2;
    drawHero(ctx, hx, hy, leader, state.torch > 0, time, view.facing || 'down');

    /* Lights. */
    const lights = [];
    const torchLit = state.torch > 0;
    let pR = torchLit ? TORCH_LIGHT : (leader.darkGift ? Math.max(DARK_LIGHT, GIFT_LIGHT) : DARK_LIGHT);
    const flick = torchLit ? 1 + 0.025 * Math.sin(time / 130) : 1 + 0.02 * Math.sin(time / 400);
    lights.push({ x: hx, y: hy, r: pR * TILE * flick, warm: torchLit });
    for (const e of map.entities) {
      if (!LIGHT_TYPES.has(e.type)) continue;
      const ex = e.x * TILE + ox + TILE / 2, ey = e.y * TILE + oy + TILE / 2;
      if (ex < -160 || ex > cw + 160 || ey < -160 || ey > ch + 160) continue;
      const dim = e.type === 'shrine' && state.flags['rest_' + map.fi] ? 0.8 : 1;
      lights.push({ x: ex, y: ey, r: BRAZIER_LIGHT * TILE * dim * (1 + 0.03 * Math.sin(time / 150 + e.x)), warm: true, src: true });
    }

    if (!darkCanvas || darkCanvas.width !== cw || darkCanvas.height !== ch) {
      darkCanvas = document.createElement('canvas');
      darkCanvas.width = cw; darkCanvas.height = ch;
      darkCtx = darkCanvas.getContext('2d');
    }
    darkCtx.globalCompositeOperation = 'source-over';
    darkCtx.clearRect(0, 0, cw, ch);
    darkCtx.fillStyle = 'rgba(5, 4, 9, 0.94)';
    darkCtx.fillRect(0, 0, cw, ch);
    darkCtx.globalCompositeOperation = 'destination-out';
    for (const L of lights) {
      const g = darkCtx.createRadialGradient(L.x, L.y, L.r * 0.18, L.x, L.y, L.r);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.62, 'rgba(0,0,0,0.94)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      darkCtx.fillStyle = g;
      darkCtx.beginPath(); darkCtx.arc(L.x, L.y, L.r, 0, Math.PI * 2); darkCtx.fill();
    }
    ctx.drawImage(darkCanvas, 0, 0);

    /* Warm glow. */
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const L of lights) {
      const g = ctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r * 0.85);
      g.addColorStop(0, pal.glow + (L.warm ? '0.16)' : '0.05)'));
      g.addColorStop(1, pal.glow + '0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(L.x, L.y, L.r * 0.85, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    /* Insanity vignette. */
    const ins = insanityOf(leader);
    if (ins > 0.45) {
      const a = Math.min(0.5, (ins - 0.45) * 0.75) * (0.75 + 0.25 * Math.sin(time / 300));
      const g = ctx.createRadialGradient(cw / 2, ch / 2, ch * 0.3, cw / 2, ch / 2, cw * 0.62);
      g.addColorStop(0, 'rgba(40,0,0,0)');
      g.addColorStop(1, 'rgba(70,8,10,' + a.toFixed(3) + ')');
      ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Entity drawing                                                     */
  /* ---------------------------------------------------------------- */
  /* A dead foe stays where it fell: a blood pool with the body lying in it. */
  function drawCorpse(ctx, c, cx, by) {
    const def = ENEMIES[c.key] || null;
    const pal = (def && def.palette) || { body: '#a8a295', cloth: '#1b1a18', eye: '#efeade', accent: '#8a2a1c' };
    const INK = '#070606';
    ctx.save();
    ctx.fillStyle = 'rgba(86,12,10,0.82)';
    ctx.beginPath(); ctx.ellipse(cx, by - 3, 19, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 2.4;
    if (def && def.kind === 'beast') {
      ctx.fillStyle = pal.body;
      ctx.beginPath(); ctx.ellipse(cx - 2, by - 8, 13, 6, 0.08, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx + 12, by - 6, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = pal.body; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx - 12, by - 9); ctx.lineTo(cx - 21, by - 4); ctx.stroke();
    } else {
      ctx.fillStyle = pal.cloth;
      ctx.beginPath(); ctx.ellipse(cx - 2, by - 7, 12, 6, 0.06, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = pal.body;
      ctx.beginPath(); ctx.arc(cx + 11, by - 7, 5.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = pal.accent; ctx.fillRect(cx - 8, by - 11, 8, 2);
      ctx.fillStyle = 'rgba(120,20,14,0.8)';
      ctx.beginPath(); ctx.ellipse(cx + 2, by - 4, 9, 3.4, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function shadow(ctx, x, y, w) {
    ctx.fillStyle = 'rgba(0,0,0,0.56)';
    ctx.beginPath(); ctx.ellipse(x, y, w, w * 0.38, 0, 0, Math.PI * 2); ctx.fill();
  }

  function drawEntity(ctx, e, sx, sy, fi, state, time) {
    const cx = sx + TILE / 2, by = sy + TILE - 3;
    const done = isDone(state, fi, e);
    switch (e.type) {
      case 'chest': {
        shadow(ctx, cx, by, 13);
        const w = 26, h = 18, x = cx - w / 2, y = by - h;
        if (done) {
          ctx.fillStyle = '#2c2822'; ctx.fillRect(x, y + 4, w, h - 2);
          ctx.fillStyle = '#3b352d'; ctx.fillRect(x - 1, y - 6, w + 2, 6);
          ctx.fillStyle = '#0b0a09'; ctx.fillRect(x + 2, y + 6, w - 4, 5);
          ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.strokeRect(x, y + 4, w, h - 2);
        } else {
          ctx.fillStyle = '#3a342c'; ctx.fillRect(x, y + 5, w, h - 5);
          ctx.fillStyle = '#4a4136'; ctx.fillRect(x, y, w, 7);
          ctx.fillStyle = '#0f0e0d'; ctx.fillRect(x, y + 11, w, 2.5);
          ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.strokeRect(x, y, w, h);
          ctx.fillStyle = '#a89462'; ctx.fillRect(cx - 2, y + 7, 4, 5);
        }
        break;
      }
      case 'crate': {
        shadow(ctx, cx, by, 12);
        const s = 24, x = cx - s / 2, y = by - s;
        if (done) { ctx.fillStyle = '#1e1c18'; ctx.fillRect(x + 2, by - 6, s - 4, 5); break; }
        ctx.fillStyle = '#3a342c'; ctx.fillRect(x, y, s, s);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.strokeRect(x, y, s, s);
        ctx.strokeStyle = '#151311'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x + 2, y + 2); ctx.lineTo(x + s - 2, y + s - 2); ctx.moveTo(x + s - 2, y + 2); ctx.lineTo(x + 2, y + s - 2); ctx.stroke();
        break;
      }
      case 'barrel': {
        shadow(ctx, cx, by, 11);
        if (done) { ctx.fillStyle = '#1e1c18'; ctx.fillRect(cx - 8, by - 5, 16, 4); break; }
        ctx.fillStyle = '#3c362e';
        ctx.beginPath(); ctx.ellipse(cx, by - 13, 11, 14, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = '#141210'; ctx.fillRect(cx - 10.5, by - 19, 21, 2.5); ctx.fillRect(cx - 10.5, by - 8, 21, 2.5);
        ctx.fillStyle = '#4b4238'; ctx.beginPath(); ctx.ellipse(cx, by - 25, 9, 3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2; ctx.stroke();
        break;
      }
      case 'weapon_rack': {
        shadow(ctx, cx, by, 14);
        ctx.fillStyle = '#2c2721'; ctx.fillRect(cx - 13, by - 30, 4, 30); ctx.fillRect(cx + 9, by - 30, 4, 30);
        ctx.fillStyle = '#3d362e'; ctx.fillRect(cx - 14, by - 22, 28, 4); ctx.fillRect(cx - 14, by - 8, 28, 4);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 1.5; ctx.strokeRect(cx - 14, by - 22, 28, 4); ctx.strokeRect(cx - 14, by - 8, 28, 4);
        if (done) { ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(cx - 12, by - 21, 24, 2); break; }
        ctx.strokeStyle = '#b9bdb4'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(cx - 6, by - 6); ctx.lineTo(cx - 4, by - 34); ctx.moveTo(cx + 4, by - 6); ctx.lineTo(cx + 6, by - 32); ctx.stroke();
        break;
      }
      case 'armor_rack': {
        shadow(ctx, cx, by, 13);
        ctx.fillStyle = '#2c2721'; ctx.fillRect(cx - 2, by - 34, 4, 34); ctx.fillRect(cx - 12, by - 2, 24, 3);
        if (done) { ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(cx, by - 34, 6, Math.PI, 0); ctx.stroke(); break; }
        ctx.fillStyle = '#565c60'; ctx.fillRect(cx - 10, by - 28, 20, 16);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.strokeRect(cx - 10, by - 28, 20, 16);
        ctx.beginPath(); ctx.arc(cx, by - 34, 6, Math.PI, 0); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1b1d20'; ctx.fillRect(cx - 10, by - 20, 20, 2.5);
        break;
      }
      case 'brazier': {
        shadow(ctx, cx, by, 10);
        ctx.fillStyle = '#1d1b18'; ctx.fillRect(cx - 9, by - 10, 3, 9); ctx.fillRect(cx + 6, by - 10, 3, 9);
        ctx.fillStyle = '#2e2a25'; ctx.fillRect(cx - 12, by - 17, 24, 8);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2; ctx.strokeRect(cx - 12, by - 17, 24, 8);
        const fh = 10 + Math.sin(time / 90 + e.x * 2) * 3;
        ctx.fillStyle = '#e0642a'; ctx.beginPath(); ctx.moveTo(cx - 6, by - 16); ctx.quadraticCurveTo(cx, by - 16 - fh * 2, cx + 6, by - 16); ctx.fill();
        ctx.fillStyle = '#ffb45a'; ctx.beginPath(); ctx.moveTo(cx - 3, by - 16); ctx.quadraticCurveTo(cx, by - 16 - fh * 1.3, cx + 3, by - 16); ctx.fill();
        break;
      }
      case 'shrine': {
        const rested = !!state.flags['rest_' + fi];
        shadow(ctx, cx, by, 17);
        ctx.fillStyle = '#3b3934'; ctx.fillRect(cx - 16, by - 16, 32, 16);
        ctx.fillStyle = '#4e4b44'; ctx.fillRect(cx - 16, by - 20, 32, 5);
        ctx.fillStyle = '#161513'; ctx.fillRect(cx - 10, by - 14, 20, 2);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.strokeRect(cx - 16, by - 20, 32, 20);
        /* bowl and ember */
        ctx.fillStyle = '#1a1715'; ctx.fillRect(cx - 9, by - 27, 18, 7);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2; ctx.strokeRect(cx - 9, by - 27, 18, 7);
        const glowA = rested ? 0.55 : 1;
        const pulse = 0.7 + 0.3 * Math.sin(time / 200);
        ctx.fillStyle = 'rgba(236,110,52,' + (0.85 * glowA).toFixed(2) + ')';
        ctx.beginPath(); ctx.ellipse(cx, by - 27, 7, 3.5 + pulse, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,190,110,' + (0.9 * glowA).toFixed(2) + ')';
        ctx.beginPath(); ctx.ellipse(cx, by - 28, 3, 2, 0, 0, Math.PI * 2); ctx.fill();
        break;
      }
      case 'statue': {
        const god = GODS[e.god];
        const col = e.god === 'vharn' ? '#9a4a2a' : e.god === 'ilm' ? '#7c8ea6' : '#8a76a6';
        shadow(ctx, cx, by, 14);
        ctx.fillStyle = '#2c2d2b'; ctx.fillRect(cx - 13, by - 8, 26, 8);
        ctx.fillStyle = '#4b4b46'; ctx.fillRect(cx - 9, by - 34, 18, 27);
        ctx.beginPath(); ctx.arc(cx, by - 38, 7, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5;
        ctx.strokeRect(cx - 13, by - 8, 26, 8); ctx.strokeRect(cx - 9, by - 34, 18, 27); ctx.beginPath(); ctx.arc(cx, by - 38, 7, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = col; ctx.fillRect(cx - 7, by - 22, 14, 3);
        ctx.fillStyle = '#1a1a18'; ctx.fillRect(cx - 8, by - 20, 16, 5);
        if (done) { ctx.fillStyle = col; ctx.fillRect(cx - 2, by - 52, 4, 8); ctx.fillRect(cx - 5, by - 49, 10, 3); }
        break;
      }
      case 'merchant': {
        shadow(ctx, cx, by, 12);
        ctx.fillStyle = '#33293a';
        ctx.beginPath(); ctx.moveTo(cx - 11, by); ctx.lineTo(cx - 7, by - 24); ctx.quadraticCurveTo(cx, by - 32, cx + 7, by - 24); ctx.lineTo(cx + 11, by); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = '#1c1622'; ctx.beginPath(); ctx.arc(cx, by - 27, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#c2ad74'; ctx.fillRect(cx - 2, by - 29, 4, 2);
        ctx.fillStyle = '#3a322a'; ctx.fillRect(cx + 8, by - 20, 7, 12);
        ctx.beginPath(); ctx.arc(cx + 12, by - 15, 4, 0, Math.PI * 2); ctx.fillStyle = '#a89462'; ctx.fill();
        break;
      }
      case 'npc': {
        shadow(ctx, cx, by, 11);
        if (e.who === 'mara') {
          ctx.fillStyle = '#2a2826';
          ctx.beginPath(); ctx.moveTo(cx - 9, by); ctx.lineTo(cx - 6, by - 22); ctx.quadraticCurveTo(cx, by - 30, cx + 6, by - 22); ctx.lineTo(cx + 9, by); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.stroke();
          ctx.fillStyle = '#b9b3a0'; ctx.fillRect(cx - 6, by - 22, 3, 16);
          ctx.fillStyle = '#d6cbb2'; ctx.beginPath(); ctx.arc(cx, by - 26, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#26221e'; ctx.fillRect(cx - 3, by - 27, 2, 2); ctx.fillRect(cx + 1, by - 27, 2, 2);
        } else {
          ctx.fillStyle = '#3f3a32';
          ctx.fillRect(cx - 10, by - 22, 20, 22);
          ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.strokeRect(cx - 10, by - 22, 20, 22);
          ctx.fillStyle = '#8f8a7c'; ctx.beginPath(); ctx.arc(cx, by - 27, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#cfc8b6'; ctx.fillRect(cx - 4, by - 24, 8, 6);
          ctx.strokeStyle = '#3a322a'; ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.moveTo(cx + 12, by); ctx.lineTo(cx + 10, by - 30); ctx.stroke();
          ctx.fillStyle = '#8b8e88'; ctx.fillRect(cx + 5, by - 34, 10, 6);
          ctx.strokeStyle = '#070606'; ctx.lineWidth = 1.5; ctx.strokeRect(cx + 5, by - 34, 10, 6);
        }
        /* "!" mark: this person still has something for you */
        const bob = Math.sin(time / 260) * 2;
        ctx.fillStyle = '#e9e4d6'; ctx.fillRect(cx - 1.5, sy - 9 + bob, 3, 7); ctx.fillRect(cx - 1.5, sy + 1 + bob, 3, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(cx + 1.5, sy - 8 + bob, 1.5, 7); ctx.fillRect(cx + 1.5, sy + 2 + bob, 1.5, 3);
        break;
      }
      case 'bed': {
        const slept = !!state.flags['bed_' + fi];
        shadow(ctx, cx, by, 14);
        /* wooden frame and headboard */
        ctx.fillStyle = '#3a3028'; ctx.fillRect(cx - 14, by - 27, 28, 27);
        ctx.fillStyle = '#4a3d31'; ctx.fillRect(cx - 15, by - 34, 30, 8);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 2.5; ctx.strokeRect(cx - 15, by - 34, 30, 8); ctx.strokeRect(cx - 14, by - 27, 28, 27);
        /* mattress, pillow and blanket */
        ctx.fillStyle = slept ? '#6f6a5c' : '#8d8778'; ctx.fillRect(cx - 11, by - 24, 22, 22);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 1.6; ctx.strokeRect(cx - 11, by - 24, 22, 22);
        ctx.fillStyle = slept ? '#b3ac9a' : '#d2cbb8'; ctx.fillRect(cx - 8, by - 22, 16, 6);
        ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 1.2; ctx.strokeRect(cx - 8, by - 22, 16, 6);
        ctx.fillStyle = slept ? '#4d2420' : '#73302a'; ctx.fillRect(cx - 11, by - 14, 22, 11);
        ctx.fillStyle = slept ? '#3f1e1b' : '#5e2621'; ctx.fillRect(cx - 11, by - 14, 22, 3);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 1.6; ctx.strokeRect(cx - 11, by - 14, 22, 11);
        /* a folded corner of blanket: the bed is made for sleep */
        ctx.fillStyle = slept ? '#b3ac9a' : '#d2cbb8'; ctx.fillRect(cx + 4, by - 22, 7, 8);
        break;
      }
      case 'stairs': {
        ctx.fillStyle = '#080807'; ctx.fillRect(sx + 4, sy + 4, TILE - 8, TILE - 8);
        ctx.strokeStyle = '#070606'; ctx.lineWidth = 4; ctx.strokeRect(sx + 4, sy + 4, TILE - 8, TILE - 8);
        ctx.strokeStyle = '#4b4740'; ctx.lineWidth = 2; ctx.strokeRect(sx + 4, sy + 4, TILE - 8, TILE - 8);
        ctx.fillStyle = '#33302b';
        for (let i = 0; i < 3; i++) ctx.fillRect(sx + 8 + i * 3, sy + 9 + i * 6, TILE - 16 - i * 6, 3);
        const a = 0.5 + 0.5 * Math.sin(time / 400);
        ctx.fillStyle = 'rgba(176,200,226,' + (0.35 + a * 0.4).toFixed(2) + ')';
        ctx.beginPath(); ctx.moveTo(cx - 6, sy + 14); ctx.lineTo(cx + 6, sy + 14); ctx.lineTo(cx, sy + 22); ctx.closePath(); ctx.fill();
        break;
      }
      case 'circle': {
        /* A blood circle cut into the floor: two rings, a five-point star, rune ticks and a slow red pulse.
         * It is drawn a little wider than one tile so it reads as a ritual on the ground. */
        const ccx = sx + TILE / 2, ccy = sy + TILE / 2;
        const rx = TILE * 0.62, ry = TILE * 0.5;
        const pulse = 0.6 + 0.4 * Math.sin(time / 420 + e.x * 1.7);
        ctx.save();
        ctx.strokeStyle = 'rgba(116,22,18,0.95)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(ccx, ccy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(190,46,30,' + (0.6 + 0.3 * pulse).toFixed(2) + ')'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.ellipse(ccx, ccy, rx * 0.74, ry * 0.74, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(150,30,22,0.95)'; ctx.lineWidth = 1.8;
        const px = [], py = [];
        for (let k = 0; k < 5; k++) {
          const a = -Math.PI / 2 + k * Math.PI * 2 / 5;
          px.push(ccx + Math.cos(a) * rx * 0.74); py.push(ccy + Math.sin(a) * ry * 0.74);
        }
        ctx.beginPath();
        for (let k = 0; k < 5; k++) { const n = (k + 2) % 5; ctx.moveTo(px[k], py[k]); ctx.lineTo(px[n], py[n]); }
        ctx.stroke();
        /* rune ticks between the two rings */
        ctx.strokeStyle = 'rgba(150,30,22,0.85)'; ctx.lineWidth = 1.6;
        for (let k = 0; k < 8; k++) {
          const a = k * Math.PI / 4 + 0.2;
          ctx.beginPath();
          ctx.moveTo(ccx + Math.cos(a) * rx * 0.84, ccy + Math.sin(a) * ry * 0.84);
          ctx.lineTo(ccx + Math.cos(a) * rx * 0.97, ccy + Math.sin(a) * ry * 0.97);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(214,64,40,' + (0.5 + 0.45 * pulse).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(ccx, ccy, 4, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        break;
      }
      case 'boss':
      case 'enemy': {
        if (done) break;
        const def = ENEMIES[e.key];
        if (!def) break;
        const boss = e.type === 'boss';
        drawEnemyToken(ctx, cx, by, def, boss ? 1.35 : 1);
        if (boss) {
          ctx.fillStyle = 'rgba(214,96,44,' + (0.5 + 0.3 * Math.sin(time / 260)).toFixed(2) + ')';
          ctx.fillRect(cx - 18, sy - 8, 36, 2);
        }
        drawFoeCues(ctx, e, cx, sy, time);
        break;
      }
      default: break;
    }
  }

  /* Marks on a foe: a pale chevron for the way it faces, a gold ring while it turns toward a hero
   * it sensed, and a red ! while it hunts. A boss token is bigger, so its marks sit higher. */
  function drawFoeCues(ctx, e, cx, sy, time) {
    if (e.face === undefined) return;
    const f = FOE_DIRS[e.face] || FOE_DIRS[0];
    const lift = e.type === 'boss' ? 22 : 0;
    const cy = sy + TILE / 2 - lift;
    ctx.save();
    ctx.translate(cx + f[0] * 14, cy + f[1] * 14);
    ctx.rotate(Math.atan2(f[1], f[0]));
    ctx.fillStyle = 'rgba(233,228,214,0.34)';
    ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-3, -4); ctx.lineTo(-3, 4); ctx.closePath(); ctx.fill();
    ctx.restore();
    if (e.mode === 'hunt') {
      const bob = Math.sin(time / 220) * 1.5;
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(cx - 2.5, sy - 11 - lift + bob, 5, 12);
      ctx.fillStyle = '#ff6a4a';
      ctx.fillRect(cx - 1.5, sy - 12 - lift + bob, 3, 7);
      ctx.fillRect(cx - 1.5, sy - 2 - lift + bob, 3, 3);
    } else if (e.mode === 'turning') {
      const p = Math.max(0, Math.min(1, e.turnP || 0));
      const ty = sy - 8 - lift;
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.78)'; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(cx, ty, 7.5, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#ffcf6a'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(cx, ty, 7.5, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#ffcf6a'; ctx.font = '700 10px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('?', cx, ty + 0.5);
      ctx.restore();
    }
  }

  function drawEnemyToken(ctx, cx, by, def, scale) {
    const pal = def.palette, INK = '#070606';
    ctx.save();
    ctx.translate(cx, by);
    ctx.scale(scale, scale);
    shadow(ctx, 0, 0, 12);
    if (def.kind === 'beast') {
      ctx.fillStyle = pal.body;
      ctx.beginPath(); ctx.ellipse(-2, -12, 13, 8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillRect(-11, -8, 4, 8); ctx.fillRect(-3, -8, 4, 8); ctx.fillRect(6, -8, 4, 8);
      ctx.beginPath(); ctx.arc(12, -18, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(16, -19); ctx.lineTo(24, -15); ctx.lineTo(16, -12); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = pal.accent; ctx.fillRect(8, -27, 3, 6);
      ctx.fillStyle = pal.eye; ctx.fillRect(13, -21, 3, 2);
    } else {
      const w = 16;
      ctx.fillStyle = pal.cloth; ctx.fillRect(-w / 2, -14, w, 8);
      ctx.fillRect(-w / 2 - 1, -14, 5, 14); ctx.fillRect(w / 2 - 4, -14, 5, 14);
      ctx.strokeStyle = INK; ctx.lineWidth = 2.2;
      ctx.strokeRect(-w / 2, -14, w, 8); ctx.strokeRect(-w / 2 - 1, -14, 5, 14); ctx.strokeRect(w / 2 - 4, -14, 5, 14);
      ctx.fillStyle = pal.body; ctx.fillRect(-w / 2, -26, w, 13);
      ctx.fillRect(-w / 2 - 5, -24, 5, 14); ctx.fillRect(w / 2, -24, 5, 14);
      ctx.strokeRect(-w / 2, -26, w, 13); ctx.strokeRect(-w / 2 - 5, -24, 5, 14); ctx.strokeRect(w / 2, -24, 5, 14);
      ctx.fillStyle = pal.accent; ctx.fillRect(-w / 2, -18, w, 2);
      if (def.kind === 'fungal') {
        ctx.fillStyle = pal.eye; ctx.beginPath(); ctx.ellipse(0, -28, 12, 6, 0, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = pal.accent; ctx.fillRect(-6, -32, 3, 3); ctx.fillRect(3, -31, 3, 3);
      } else {
        ctx.fillStyle = pal.body; ctx.beginPath(); ctx.arc(0, -30, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        if (def.kind === 'brute') { ctx.fillStyle = pal.accent; ctx.fillRect(-8, -37, 4, 6); ctx.fillRect(4, -37, 4, 6); }
        ctx.fillStyle = pal.eye; ctx.fillRect(-3, -31, 2.5, 2.5); ctx.fillRect(1, -31, 2.5, 2.5);
      }
    }
    ctx.restore();
  }

  function drawHero(ctx, cx, cy, m, torchLit, time, facing) {
    const col = m.color || '#a08a6a';
    const INK = '#070606';
    ctx.save();
    ctx.translate(cx, cy + 4);
    shadow(ctx, 0, 2, 12);
    const bob = facing === 'down' || facing === 'up' ? Math.sin(time / 240) * 0.8 : 0;
    /* boots */
    ctx.fillStyle = '#151412';
    ctx.fillRect(-7, -4, 6, 7); ctx.fillRect(1, -4, 6, 7);
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.strokeRect(-7, -4, 6, 7); ctx.strokeRect(1, -4, 6, 7);
    /* dark cloak with the class accent */
    ctx.fillStyle = '#211f1d';
    ctx.beginPath(); ctx.moveTo(-10, -2); ctx.lineTo(-7, -18 + bob); ctx.quadraticCurveTo(0, -25 + bob, 7, -18 + bob); ctx.lineTo(10, -2); ctx.closePath();
    ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.fillStyle = col; ctx.fillRect(-7, -19 + bob, 14, 2.5);
    ctx.fillRect(-1.5, -14 + bob, 3, 9);
    /* hood and pale face */
    ctx.fillStyle = '#191817';
    ctx.beginPath(); ctx.arc(0, -23 + bob, 7, Math.PI, 0); ctx.lineTo(7, -19 + bob); ctx.lineTo(-7, -19 + bob); ctx.closePath();
    ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.stroke();
    if (facing !== 'up') {
      ctx.fillStyle = '#d6cbb2';
      ctx.beginPath(); ctx.arc(0, -20.5 + bob, 4.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#121110';
      if (facing === 'down') { ctx.fillRect(-2.6, -21.5 + bob, 1.8, 1.8); ctx.fillRect(0.8, -21.5 + bob, 1.8, 1.8); }
      else if (facing === 'left') ctx.fillRect(-3.5, -21.5 + bob, 1.8, 1.8);
      else ctx.fillRect(1.7, -21.5 + bob, 1.8, 1.8);
    }
    /* weapon arm */
    ctx.strokeStyle = INK; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(8, -14 + bob); ctx.lineTo(10, -27 + bob); ctx.stroke();
    ctx.strokeStyle = '#c6c6bc'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(8, -14 + bob); ctx.lineTo(10, -27 + bob); ctx.stroke();
    /* torch */
    if (torchLit) {
      ctx.strokeStyle = '#2e2418'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(-8, -12 + bob); ctx.lineTo(-11, -24 + bob); ctx.stroke();
      const f = Math.sin(time / 80) * 1.5;
      ctx.fillStyle = '#e0642a'; ctx.beginPath(); ctx.ellipse(-11, -28 + bob + f * 0.3, 3.5, 6 + f, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffbe6a'; ctx.beginPath(); ctx.ellipse(-11, -28 + bob, 1.8, 3, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  return { CONTAINERS, SECRET, generate, isDone, entitiesAt, canWalk, isOutside, hasLineOfSight, interactables, isLit, revealSecret, draw };
})();
