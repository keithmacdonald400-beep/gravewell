'use strict';
/* GRAVEWELL — battle scene drawing (canvas 960 x 400).
   Ink-and-charcoal style: stone wall, iron bars, blood-red grating floor, heavy black outlines. */

const BattleScene = (() => {
  const W = 960, H = 400;
  const FENCE_H = 64;        // top iron-bar zone
  const WALL_BASE = 176;     // wall meets the floor
  const FLOOR_Y = 250;       // where enemies stand (party stands a little closer: +18)
  /* The party HUD panel (css/style.css #party-row) is laid over the bottom of the canvas and is
     ~100px tall at most. Fighters and their name labels must stay above local y ~ 290: enemy feet
     at FLOOR_Y, party feet at FLOOR_Y + 18, name labels a few px lower. */
  const INK = '#070606';
  const SWING_HIT_MS = 130;   // how long an attacker takes to reach its target
  const SWING_MS = 360;       // full swing: step out, hit, step back
  const SWING_OUT = SWING_HIT_MS / SWING_MS;                   // when the blow lands
  const SWING_BACK = 0.64;                                    // when the attacker starts to step back
  const SWING_ANGLE = { m: [-1.05, 1.15], e: [-2.0, 0.95] };  // weapon raise / hit angle for party and foes
  const memberX = i => 64 + i * 88;
  const pulses = { en: {}, mem: {} };
  const seen = { en: {}, mem: {} };
  const splats = [];
  let anims = {};             // 'm0' / 'e0' -> { t0, dx, dy }: the attacker's swing
  const gibs = [];            // severed limbs that fell and stay until the fight ends
  let lastView = null, enemyCount = 1;
  let bgCanvas = null, grainCanvas = null;
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function reset() {
    pulses.en = {}; pulses.mem = {}; seen.en = {}; seen.mem = {}; splats.length = 0;
    anims = {}; gibs.length = 0; lastView = null;
  }
  function pulseEnemy(i, part) { pulses.en[i + ':' + (part || 'torso')] = nowMs(); }
  function pulseMember(i) { pulses.mem[i] = nowMs(); }

  /* ---------------------------------------------------------------- */
  /* Attack motion                                                      */
  /* ---------------------------------------------------------------- */
  function smooth(k) { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); }
  function actorPos(a) { return a.side === 'm' ? { x: memberX(a.i), y: FLOOR_Y + 18 } : { x: enemyX(a.i, enemyCount), y: FLOOR_Y }; }

  /* Start a swing: the attacker steps toward the target and hops as it swings. Returns the time the
     blow lands (hit) and the time the attacker needs to step back (rest). */
  function swing(from, to) {
    const a = actorPos(from), b = actorPos(to);
    anims[from.side + from.i] = { t0: nowMs(), dx: (b.x - a.x) * 0.62, dy: -14 };
    return { hit: SWING_HIT_MS, rest: SWING_MS - SWING_HIT_MS };
  }

  /* How an attacker is drawn at `time`: its step out and back (dx, dy) and its weapon angle.
     Returns null when no swing is running. */
  function swingPose(side, i, time) {
    const a = anims[side + i];
    if (!a) return null;
    const p = (time - a.t0) / SWING_MS;
    if (p < 0 || p >= 1) return null;
    const back = smooth((p - SWING_BACK) / (1 - SWING_BACK));
    const step = p < SWING_OUT ? 1 - (1 - p / SWING_OUT) * (1 - p / SWING_OUT)
      : p < SWING_BACK ? 1 : 1 - back;
    const sweep = SWING_OUT * 0.72;               // weapon is drawn back until here, then swept through
    const [raise, hit] = SWING_ANGLE[side];
    const angle = p < sweep ? raise * smooth(p / sweep)
      : p < SWING_OUT ? raise + (hit - raise) * smooth((p - sweep) / (SWING_OUT - sweep))
      : p < SWING_BACK ? hit : hit * (1 - back);
    return { dx: a.dx * step, dy: a.dy * step, angle };
  }

  /* A severed limb drops to the floor, sheds a little blood and stays for the rest of the battle. */
  function sever(side, i, part) {
    const actor = lastView && (side === 'm' ? lastView.party[i] : lastView.enemies[i]);
    if (!actor) return;
    const p = actorPos({ side, i });
    const col = side === 'm' ? (actor.color || '#a08a6a') : ((actor.pal && actor.pal.body) || '#a8a295');
    const colDark = side === 'm' ? shade(col, 0.62) : ((actor.pal && actor.pal.cloth) || '#1b1a18');
    const drops = part === 'legs' ? 2 : 1;
    for (let k = 0; k < drops; k++) {
      const dir = Math.random() < 0.5 ? -1 : 1;
      gibs.push({
        part, col, colDark,
        x: p.x, y: p.y - 46,
        tx: p.x + dir * (26 + Math.random() * 44) + (drops === 2 ? (k ? 14 : -14) * 0.4 : 0),
        ty: p.y + 8 + Math.random() * 26,
        t0: nowMs(), dur: 460 + k * 40,
        rot0: (Math.random() - 0.5) * 1.2, rot1: dir * (0.9 + Math.random() * 1.6),
        landed: false, seed: Math.random() * 100,
      });
    }
    if (gibs.length > 40) gibs.splice(0, gibs.length - 40);
  }

  function hash(a, b) { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); }
  function hex2rgb(h) {
    h = String(h || '#888888').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) {
    const A = hex2rgb(a), B = hex2rgb(b);
    return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * t) + ',' + Math.round(A[1] + (B[1] - A[1]) * t) + ',' + Math.round(A[2] + (B[2] - A[2]) * t) + ')';
  }
  function shade(c, k) { return mix(c, '#0a0909', k); }

  function flash(time, t0) {
    if (t0 == null) return 0;
    const d = time - t0;
    if (d < 0 || d > 220) return 0;
    return 1 - d / 220;
  }

  /* Local part boxes for a humanoid, feet at 0,0. */
  const HUM_BOX = {
    legs:  { x: -20, y: -48, w: 40, h: 48 },
    torso: { x: -24, y: -98, w: 48, h: 50 },
    armL:  { x: -40, y: -96, w: 16, h: 46 },
    armR:  { x: 24,  y: -96, w: 16, h: 46 },
    head:  { x: -16, y: -128, w: 32, h: 32 },
  };
  const BEAST_BOX = {
    torso: { x: -50, y: -66, w: 84, h: 48 },
    head:  { x: 22,  y: -82, w: 44, h: 36 },
    armL:  { x: 8,   y: -32, w: 14, h: 32 },
    armR:  { x: 26,  y: -32, w: 14, h: 32 },
    legs:  { x: -46, y: -32, w: 32, h: 32 },
  };

  /* One source of truth for enemy size and placement. Feet sit at local (0, 0) inside the enemy's
     translated frame: the sprite is drawn with scale (sx, sy) and lifted by yOff. sy also scales the
     part boxes. headTop is the part-box head line (plus 10 units on beasts, to clear the ears), so
     the body, its boxes and the state markers cannot drift apart. */
  function enemyGeom(e) {
    const base = e.kind === 'beast' ? 1.9 : e.kind === 'brute' ? (e.boss ? 1.62 : 1.45) : 1.32;
    const s = base * (e.scale || 1);
    const beast = e.kind === 'beast';
    const legless = e.parts.legs <= 0;
    const dropY = legless ? (beast ? 0 : 40) : 0;
    const sx = s * (legless ? 1.06 : 1);
    const sy = legless ? s * 0.7 : s;
    const yOff = dropY * s * 0.5;
    const headLine = beast ? BEAST_BOX.head.y - 10 : HUM_BOX.head.y;
    const headTop = yOff + headLine * sy;
    return { s, beast, legless, sx, sy, yOff, headTop };
  }

  /* ---------------------------------------------------------------- */
  /* Static backdrop (cached)                                           */
  /* ---------------------------------------------------------------- */
  function buildBackground() {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');

    /* dim void behind the bars */
    g.fillStyle = '#0c0e0e'; g.fillRect(0, 0, W, FENCE_H + 12);
    const bgv = g.createRadialGradient(W / 2, 46, 30, W / 2, 46, 520);
    bgv.addColorStop(0, 'rgba(92,106,104,0.30)'); bgv.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = bgv; g.fillRect(0, 0, W, FENCE_H + 12);

    /* stone wall with big rough bricks */
    const wallH = WALL_BASE - FENCE_H;
    const wg = g.createLinearGradient(0, FENCE_H, 0, WALL_BASE);
    wg.addColorStop(0, '#14150f'); wg.addColorStop(0.3, '#22241c'); wg.addColorStop(1, '#181914');
    g.fillStyle = wg; g.fillRect(0, FENCE_H, W, wallH);
    const rows = 4, rh = wallH / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 26 - 13;
      for (let i = -1; i < 21; i++) {
        const bx = i * 52 + off + (hash(i, r) - 0.5) * 11;
        const by = FENCE_H + r * rh + (hash(i + 7, r + 2) - 0.5) * 6;
        const bw = 52 + (hash(i + 3, r + 5) - 0.5) * 18;
        const bh = rh + (hash(i + 9, r + 1) - 0.5) * 7;
        const l = 42 + Math.floor(hash(i * 2 + 1, r * 3 + 2) * 36);
        g.fillStyle = 'rgb(' + (l - 4) + ',' + (l + 3) + ',' + (l - 8) + ')';
        g.fillRect(bx, by, bw, bh);
        g.strokeStyle = 'rgba(0,0,0,0.94)'; g.lineWidth = 3.2; g.strokeRect(bx, by, bw, bh);
        g.strokeStyle = 'rgba(196,200,170,0.13)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(bx + 5, by + 4); g.lineTo(bx + bw - 9, by + 4 + (hash(i, r + 9) - 0.5) * 5); g.stroke();
        g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(bx + bw * 0.3, by + 4); g.lineTo(bx + bw * 0.42, by + bh * 0.5); g.lineTo(bx + bw * 0.36, by + bh - 4); g.stroke();
        if (hash(i + 11, r + 6) > 0.66) {
          g.fillStyle = 'rgba(50,66,42,0.5)';
          g.beginPath(); g.ellipse(bx + bw * (0.2 + 0.6 * hash(i, r + 4)), by + bh + 1, 12 + hash(i, r) * 18, 6, 0, 0, Math.PI * 2); g.fill();
        }
      }
    }
    const sg = g.createLinearGradient(0, WALL_BASE - 28, 0, WALL_BASE);
    sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(1, 'rgba(0,0,0,0.7)');
    g.fillStyle = sg; g.fillRect(0, WALL_BASE - 28, W, 28);

    /* iron fence: bars and rails over the void */
    for (let i = 0; i < 30; i++) {
      const bx = 10 + i * 32.6 + (hash(i, 3) - 0.5) * 5;
      g.fillStyle = '#262a23'; g.fillRect(bx, -4, 8, FENCE_H - 10);
      g.strokeStyle = '#000'; g.lineWidth = 2.2; g.strokeRect(bx, -4, 8, FENCE_H - 10);
      g.fillStyle = 'rgba(196,202,176,0.14)'; g.fillRect(bx + 1.5, -4, 1.5, FENCE_H - 10);
    }
    for (const ry of [8, FENCE_H - 34]) {
      g.fillStyle = '#2c3028'; g.fillRect(0, ry, W, 9);
      g.strokeStyle = '#000'; g.lineWidth = 2.4;
      g.beginPath(); g.moveTo(0, ry); g.lineTo(W, ry); g.moveTo(0, ry + 9); g.lineTo(W, ry + 9); g.stroke();
      g.fillStyle = 'rgba(196,202,176,0.14)'; g.fillRect(0, ry + 1.5, W, 1.5);
    }
    /* stone ledge under the bars */
    g.fillStyle = '#282b23'; g.fillRect(0, FENCE_H - 10, W, 12);
    g.strokeStyle = '#000'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, FENCE_H - 10); g.lineTo(W, FENCE_H - 10); g.moveTo(0, FENCE_H + 2); g.lineTo(W, FENCE_H + 2); g.stroke();

    /* blood-red iron grating floor in perspective */
    g.fillStyle = '#140605'; g.fillRect(0, WALL_BASE, W, H - WALL_BASE);
    const depth = H - WALL_BASE;
    const NR = 8, VX = 480, VY = 40;
    const proj = (xb, y) => VX + (xb - VX) * ((y - VY) / (H - VY));
    for (let r = 0; r < NR; r++) {
      const t0 = r / NR, t1 = (r + 1) / NR;
      const y0 = WALL_BASE + depth * Math.pow(t0, 1.5), y1 = WALL_BASE + depth * Math.pow(t1, 1.5);
      for (let c = -6; c < 16; c++) {
        const xb0 = c * 104, xb1 = (c + 1) * 104;
        const ax = proj(xb0, y0), bx = proj(xb1, y0), dx = proj(xb0, y1), cx = proj(xb1, y1);
        if (Math.max(bx, cx) < -20 || Math.min(ax, dx) > W + 20) continue;
        const sh = hash(c + 5, r * 3 + 1), sh2 = hash(c * 3 + 2, r + 8);
        g.fillStyle = 'rgb(' + (58 + Math.floor(sh * 40)) + ',' + (14 + Math.floor(sh2 * 12)) + ',' + (11 + Math.floor(sh * 8)) + ')';
        g.beginPath(); g.moveTo(ax, y0); g.lineTo(bx, y0); g.lineTo(cx, y1); g.lineTo(dx, y1); g.closePath(); g.fill();
        /* grating holes (stipple) */
        for (let k = 0; k < 22; k++) {
          const u = hash(c * 9 + k, r * 5 + 1), v = hash(c * 4 + k * 3, r * 7 + 2);
          const px = (1 - v) * ((1 - u) * ax + u * bx) + v * ((1 - u) * dx + u * cx);
          const py = (1 - v) * y0 + v * y1;
          const rad = 1 + v * 2.1;
          g.fillStyle = 'rgba(8,4,4,0.72)';
          g.fillRect(px - rad, py - rad * 0.7, rad * 2, rad * 1.4);
        }
        if (sh2 > 0.66) {
          const mx = (ax + bx + cx + dx) / 4, my = (y0 + y1) / 2;
          g.fillStyle = 'rgba(156,54,26,0.26)';
          g.beginPath(); g.ellipse(mx + (sh - 0.5) * 20, my, 18 + sh * 16, 3 + sh * 2, 0, 0, Math.PI * 2); g.fill();
        }
        g.strokeStyle = 'rgba(0,0,0,0.92)'; g.lineWidth = 2.8;
        g.beginPath(); g.moveTo(ax, y0); g.lineTo(bx, y0); g.lineTo(cx, y1); g.lineTo(dx, y1); g.closePath(); g.stroke();
      }
    }
    g.strokeStyle = '#000'; g.lineWidth = 6; g.beginPath(); g.moveTo(0, WALL_BASE); g.lineTo(W, WALL_BASE); g.stroke();
    g.strokeStyle = 'rgba(210,200,170,0.10)'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, WALL_BASE + 3); g.lineTo(W, WALL_BASE + 3); g.stroke();

    /* faint ember warmth from the left, cold falloff elsewhere */
    const eg = g.createRadialGradient(170, H - 30, 10, 170, H - 30, 430);
    eg.addColorStop(0, 'rgba(214, 96, 44, 0.15)'); eg.addColorStop(1, 'rgba(214, 96, 44, 0)');
    g.fillStyle = eg; g.fillRect(0, 0, W, H);

    /* vignette */
    const vg = g.createRadialGradient(W / 2, H * 0.45, H * 0.36, W / 2, H * 0.45, W * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.64)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    bgCanvas = c;
  }

  function buildGrain() {
    const c = document.createElement('canvas'); c.width = 192; c.height = 192;
    const g = c.getContext('2d');
    const id = g.createImageData(192, 192);
    for (let i = 0; i < id.data.length; i += 4) {
      const v = Math.floor(Math.random() * 255);
      id.data[i] = v; id.data[i + 1] = v; id.data[i + 2] = v; id.data[i + 3] = 255;
    }
    g.putImageData(id, 0, 0);
    grainCanvas = c;
  }

  /* ---------------------------------------------------------------- */
  /* Blood splats                                                       */
  /* ---------------------------------------------------------------- */
  function addSplat(x, y, size) {
    splats.push({ x, y, r: size || (15 + Math.random() * 14), seed: Math.random() * 1000, t0: nowMs() });
    if (splats.length > 12) splats.shift();
  }

  function drawSplats(ctx, time) {
    for (let i = splats.length - 1; i >= 0; i--) {
      const s = splats[i];
      const age = time - s.t0;
      if (age > 3000) { splats.splice(i, 1); continue; }
      const a = Math.max(0.25, 1 - age / 3000);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = '#96241a';
      ctx.beginPath();
      for (let k = 0; k <= 10; k++) {
        const ang = (k / 10) * Math.PI * 2;
        const rr = s.r * (0.5 + 0.55 * hash(s.seed, k));
        const px = s.x + Math.cos(ang) * rr, py = s.y + Math.sin(ang) * rr * 0.72;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      for (let k = 0; k < 8; k++) {
        const ang = hash(s.seed + 3, k) * Math.PI * 2, d = s.r * (1.05 + hash(s.seed + 7, k) * 1.6);
        ctx.beginPath();
        ctx.ellipse(s.x + Math.cos(ang) * d, s.y + Math.sin(ang) * d * 0.66, 1.4 + hash(k, s.seed) * 3.2, 1 + hash(k, s.seed) * 2.2, ang, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /* ---------------------------------------------------------------- */
  /* Scene                                                              */
  /* ---------------------------------------------------------------- */
  function draw(ctx, view, time) {
    if (!view) return;
    lastView = view; enemyCount = Math.max(1, view.enemies.length);
    if (!bgCanvas) buildBackground();
    if (!grainCanvas) buildGrain();
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(bgCanvas, 0, 0);

    /* enemies behind the party */
    view.enemies.forEach((e, i) => {
      if (!e.alive) { drawFallenEnemy(ctx, e, enemyX(i, view.enemies.length), FLOOR_Y - 8); return; }
      const pose = swingPose('e', i, time);
      drawEnemy(ctx, e, i, enemyX(i, view.enemies.length) + (pose ? pose.dx : 0), FLOOR_Y + (pose ? pose.dy : 0), view, time, pose ? pose.angle : 0);
    });

    /* blood on the floor and the limbs that fell there */
    drawSplats(ctx, time);
    drawGibs(ctx, time);

    /* party */
    view.party.forEach((m, i) => {
      const pose = swingPose('m', i, time);
      drawMember(ctx, m, i, memberX(i) + (pose ? pose.dx : 0), FLOOR_Y + 18 + (pose ? pose.dy : 0), view, time, pose ? pose.angle : 0);
    });

    /* grain + soft top darkening */
    ctx.save();
    ctx.globalAlpha = 0.075;
    ctx.imageSmoothingEnabled = false;
    for (let y = 0; y < H; y += 192) for (let x = 0; x < W; x += 192) ctx.drawImage(grainCanvas, x, y);
    ctx.restore();
    const top = ctx.createLinearGradient(0, 0, 0, 90);
    top.addColorStop(0, 'rgba(0,0,0,0.5)'); top.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = top; ctx.fillRect(0, 0, W, 90);

    /* the dark closes in when the leader's mind is low */
    const L = view.party && view.party[0];
    if (L && L.maxMind && L.mind / L.maxMind < 0.3) {
      const k = (0.3 - L.mind / L.maxMind) / 0.3;
      const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.25, W / 2, H / 2, W * 0.6);
      g.addColorStop(0, 'rgba(50,0,0,0)'); g.addColorStop(1, 'rgba(70,8,10,' + (0.5 * k).toFixed(3) + ')');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }

    /* state markers go on top of the shading so they stay bright */
    view.enemies.forEach((e, i) => {
      if (!e.alive) return;
      const pose = swingPose('e', i, time);
      drawEnemyMarkers(ctx, e, enemyX(i, view.enemies.length) + (pose ? pose.dx : 0), FLOOR_Y + (pose ? pose.dy : 0), time);
    });
  }

  /* Limbs on the floor: they fly out, land with a splat and stay until the fight is over. */
  function roundBox(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawGibs(ctx, time) {
    for (const g of gibs) {
      let t = (time - g.t0) / g.dur;
      if (!g.landed && t >= 1) { g.landed = true; addSplat(g.tx, g.ty, 15 + (g.seed % 8)); }
      if (t < 0) t = 0;
      const k = Math.min(1, t);
      const x = g.x + (g.tx - g.x) * k;
      const y = g.y + (g.ty - g.y) * k - Math.sin(Math.PI * k) * 26;
      const rot = g.rot0 + (g.rot1 - g.rot0) * k;
      ctx.save();
      ctx.translate(x, y);
      /* shadow once it has landed */
      if (g.landed) { ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(0, 8, 20, 6, 0, 0, Math.PI * 2); ctx.fill(); }
      ctx.rotate(rot);
      ctx.lineJoin = 'round'; ctx.strokeStyle = INK; ctx.lineWidth = 3;
      if (g.part === 'armL' || g.part === 'armR') {
        ctx.fillStyle = g.colDark; roundBox(ctx, -18, -6, 24, 12, 6); ctx.fill(); ctx.stroke();
        ctx.fillStyle = g.col; roundBox(ctx, 4, -5, 20, 11, 5); ctx.fill(); ctx.stroke();
        ctx.fillStyle = g.col; ctx.beginPath(); ctx.arc(29, 0, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#7a1810'; ctx.beginPath(); ctx.ellipse(-18, 0, 4, 5.5, 0, 0, Math.PI * 2); ctx.fill();
      } else if (g.part === 'legs') {
        ctx.fillStyle = g.colDark; roundBox(ctx, -20, -7, 30, 14, 5); ctx.fill(); ctx.stroke();
        ctx.fillStyle = g.col; roundBox(ctx, 8, -6, 16, 13, 4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#241b14'; roundBox(ctx, 22, -7, 12, 15, 4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#7a1810'; ctx.beginPath(); ctx.ellipse(-20, 0, 4.5, 6, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        /* a head */
        ctx.fillStyle = g.col; ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#0b0a0a'; ctx.beginPath(); ctx.arc(-4, -2, 2.4, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(4, -2, 2.4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#7a1810'; ctx.beginPath(); ctx.ellipse(-6, 6, 6, 4.5, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
  }

  function enemyX(i, n) {
    if (n <= 1) return 690;
    if (n === 2) return i === 0 ? 600 : 800;
    return 540 + i * 160;
  }

  /* ---------------------------------------------------------------- */
  /* Enemies                                                            */
  /* ---------------------------------------------------------------- */
  function drawFallenEnemy(ctx, e, x, y) {
    ctx.save();
    ctx.fillStyle = 'rgba(80,12,10,0.85)';
    ctx.beginPath(); ctx.ellipse(x, y, 70, 14, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#131211';
    ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(x - 6, y - 8, 46, 12, 0.08, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(150,36,22,0.55)';
    ctx.beginPath(); ctx.ellipse(x + 20, y - 2, 26, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /* State markers: charge "!" and dots, stun dots, enrage ring. Drawn in draw() after the grain and
     top shading so they keep their full colour. Positions come from enemyGeom(e), the same helper
     that places the sprite and its part boxes; y values are relative to the enemy's feet
     (the top of the canvas is at -FLOOR_Y). Small foes stack the "!" above the dots; big bosses use
     a compact side-by-side row just above the head so nothing is clipped or hidden in the mask. */
  function drawEnemyMarkers(ctx, e, x, feetY, time) {
    const charging = Math.max(0, e.charging | 0), stun = e.stun > 0;
    if (!charging && !stun && !e.enraged) return;
    const headTop = enemyGeom(e).headTop;
    const topLimit = 10 - FLOOR_Y;                 // nothing is drawn above local y = 10
    const stacked = headTop - topLimit >= 56;      // room for the "!" above the dots
    const dotsY = stacked ? headTop - 8 : Math.max(headTop - 24, topLimit + 8);
    ctx.save();
    ctx.translate(x, feetY);
    if (e.enraged) {
      const a = 0.45 + 0.35 * Math.sin(time / 180);
      ctx.strokeStyle = 'rgba(224,70,40,' + a.toFixed(2) + ')';
      ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.ellipse(0, -2, 72, 26, 0, 0, Math.PI * 2); ctx.stroke();
    }
    if (charging) {
      const a = 0.5 + 0.5 * Math.sin(time / 140);
      ctx.strokeStyle = 'rgba(224,84,44,' + (0.5 + a * 0.5).toFixed(2) + ')';
      ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.ellipse(0, -2, 64, 22, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#e2542c';
      ctx.font = 'bold 34px Georgia, serif'; ctx.textAlign = 'center';
      const bangX = stacked ? 0 : -26;
      const bangY = stacked ? headTop - 26 : Math.max(headTop - 4, topLimit + 29);
      ctx.fillText('!', bangX, bangY + Math.sin(time / 130) * 4);
      const total = e.chargeTurnsTotal || 3;
      const dotsX = stacked ? 0 : 12;
      for (let i = 0; i < total; i++) {
        ctx.fillStyle = i < charging ? '#e2542c' : 'rgba(226,84,44,0.28)';
        ctx.beginPath(); ctx.arc(dotsX - 16 + i * 16, dotsY, 4.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (stun) {
      ctx.fillStyle = '#efe9d8';
      for (let k = 0; k < 3; k++) {
        const ang = time / 260 + k * 2.1;
        const sx = Math.cos(ang) * 26, sy = dotsY + Math.sin(ang) * 5;
        ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawEnemy(ctx, e, idx, x, feetY, view, time, sw) {
    const g = enemyGeom(e);
    const s = g.s, beast = g.beast, legless = g.legless;
    const pal = e.pal || { body: '#a8a295', cloth: '#1b1a18', eye: '#efeade', accent: '#8a2a1c' };
    const boxes = beast ? BEAST_BOX : HUM_BOX;
    const sel = view.sel && view.sel.enemy === idx ? view.sel.part : null;
    const headless = e.parts.head <= 0;

    ctx.save();
    ctx.translate(x, feetY);

    /* shadow and blood pool */
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath(); ctx.ellipse(0, 4, 56 * s * 0.6, 13, 0, 0, Math.PI * 2); ctx.fill();
    if (legless) {
      ctx.fillStyle = 'rgba(112,18,14,0.85)';
      ctx.beginPath(); ctx.ellipse(0, 2, 56, 15, 0, 0, Math.PI * 2); ctx.fill();
    }

    ctx.save();
    ctx.translate(0, g.yOff);
    ctx.scale(g.sx, g.sy);
    if (beast) drawBeastBody(ctx, e, pal, headless, time);
    else drawHumanoidBody(ctx, e, pal, headless, time, sw);
    ctx.restore();

    /* Part selection boxes (screen coords), from the same geometry as the sprite. */
    const partBox = p => {
      const b = boxes[p];
      return { x: b.x * g.sx, y: b.y * g.sy + g.yOff, w: b.w * g.sx, h: b.h * g.sy };
    };
    if (sel && boxes[sel]) {
      const b = partBox(sel);
      const a = 0.65 + 0.35 * Math.sin(time / 160);
      ctx.strokeStyle = 'rgba(240,234,214,' + a.toFixed(2) + ')';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 4]);
      ctx.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);
      ctx.setLineDash([]);
      ctx.fillStyle = '#e9e4d6';
      ctx.beginPath();
      ctx.moveTo(b.x + b.w / 2 - 7, b.y - 17); ctx.lineTo(b.x + b.w / 2 + 7, b.y - 17); ctx.lineTo(b.x + b.w / 2, b.y - 6); ctx.closePath(); ctx.fill();
    }

    /* blood splats and hit flashes */
    for (const p of ['torso', 'head', 'armL', 'armR', 'legs']) {
      const key = idx + ':' + p;
      const t0 = pulses.en[key];
      if (t0 && seen.en[key] !== t0) {
        seen.en[key] = t0;
        const b = partBox(p);
        addSplat(b.x + b.w / 2 + (hash(idx + 1, t0 % 97) - 0.5) * b.w * 0.6, b.y + b.h * 0.45, 13 + b.w * 0.14 + hash(t0 % 89, idx) * 10);
      }
      const f = flash(time, t0);
      if (f > 0) {
        const b = partBox(p);
        ctx.fillStyle = 'rgba(255,238,210,' + (f * 0.6).toFixed(2) + ')';
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
    }

    /* name */
    ctx.font = 'bold ' + (e.boss ? 17 : 14) + 'px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#000';
    ctx.fillText(e.name, 1.5, 21);
    ctx.fillStyle = e.boss ? '#f2e0c2' : '#e9e4d6';
    ctx.fillText(e.name, 0, 20);
    ctx.restore();
  }

  /* --------- humanoid (ink) --------- */
  function drawHumanoidBody(ctx, e, pal, headless, time, sw) {
    const boss = !!e.boss, fungal = e.kind === 'fungal', brute = boss || e.kind === 'brute';
    const skeleton = !brute && !!e.skeleton;
    const w = boss ? 30 : 22;
    const th = boss ? 58 : 46;
    const ty = -46 - th;
    const skin = pal.body, cloth = pal.cloth, accent = pal.accent;

    /* legs */
    if (e.parts.legs > 0) {
      const lw = w * 0.68;
      for (const lx of [-w * 0.88, w * 0.88 - lw]) {
        ctx.fillStyle = shade(cloth, 0.1);
        ctx.fillRect(lx, -48, lw, 48);
        ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeRect(lx, -48, lw, 48);
        ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(lx + 3 + i * 5, -20); ctx.lineTo(lx + 5 + i * 5, -5); ctx.stroke(); }
      }
      /* wrap at the waist */
      ctx.fillStyle = accent; ctx.fillRect(-w - 4, -54, (w + 4) * 2, 8);
      ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(-w - 4, -54, (w + 4) * 2, 8);
    } else {
      ctx.fillStyle = '#5d1410'; ctx.fillRect(-w * 0.9, -26, w * 0.7, 14); ctx.fillRect(w * 0.14, -26, w * 0.7, 14);
      ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(-w * 0.9, -26, w * 0.7, 14); ctx.strokeRect(w * 0.14, -26, w * 0.7, 14);
    }

    /* far arm */
    drawInkArm(ctx, e, 'armL', w, pal);

    /* torso */
    ctx.fillStyle = fungal ? shade(cloth, 0.05) : skin;
    ctx.beginPath();
    if (brute) {
      ctx.moveTo(-w - 5, -46); ctx.lineTo(-w - 1, ty + 12);
      ctx.quadraticCurveTo(-w * 0.55, ty - 4, 0, ty);
      ctx.quadraticCurveTo(w * 0.55, ty - 4, w + 1, ty + 12);
      ctx.lineTo(w + 5, -46); ctx.closePath();
    } else {
      ctx.moveTo(-w - 2, -46); ctx.lineTo(-w + 1, ty + 5); ctx.lineTo(w - 1, ty + 5); ctx.lineTo(w + 2, -46); ctx.closePath();
    }
    ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 4.5; ctx.stroke();

    /* chest shading: heavy ink hatch on the right, pale on the left */
    ctx.save();
    ctx.beginPath(); ctx.moveTo(-w, ty); ctx.lineTo(w, ty); ctx.lineTo(w, -46); ctx.lineTo(-w, -46); ctx.closePath(); ctx.clip();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath(); ctx.moveTo(w * 0.1, ty); ctx.lineTo(w + 8, ty); ctx.lineTo(w + 8, -46); ctx.lineTo(w * 0.45, -46); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(w * 0.3 + i * 4, ty + 6); ctx.lineTo(w * 0.12 + i * 4, -50); ctx.stroke(); }
    ctx.restore();

    if (skeleton) {
      /* exposed ribs and spine */
      ctx.strokeStyle = 'rgba(7,6,6,0.72)'; ctx.lineWidth = 2.4;
      for (let i = 0; i < 4; i++) {
        const yy = ty + 17 + i * 8;
        ctx.beginPath(); ctx.moveTo(-w * 0.62, yy); ctx.quadraticCurveTo(-w * 0.24, yy + 7, 0, yy + 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(w * 0.62, yy); ctx.quadraticCurveTo(w * 0.24, yy + 7, 0, yy + 2); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(0, ty + 8); ctx.lineTo(0, -50); ctx.stroke();
    }

    if (boss) {
      /* ribs + furnace in the chest, muted ember */
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2.4;
      for (let i = 0; i < 4; i++) {
        const yy = ty + 18 + i * 9;
        ctx.beginPath(); ctx.moveTo(-w * 0.62, yy); ctx.quadraticCurveTo(-w * 0.3, yy + 6, -w * 0.06, yy + 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(w * 0.62, yy); ctx.quadraticCurveTo(w * 0.3, yy + 6, w * 0.06, yy + 2); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(0, ty + 10); ctx.lineTo(0, -50); ctx.stroke();
      const pulse = 0.55 + 0.35 * Math.sin(time / 220);
      const cx = 0, cy = ty + th * 0.52;
      const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 38);
      g.addColorStop(0, 'rgba(236,116,48,' + (0.6 * pulse).toFixed(2) + ')'); g.addColorStop(1, 'rgba(236,116,48,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 38, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e06a2a'; ctx.beginPath(); ctx.ellipse(cx, cy, 7, 11, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffd08a'; ctx.beginPath(); ctx.ellipse(cx, cy, 3, 5, 0, 0, Math.PI * 2); ctx.fill();
    } else if (fungal) {
      /* pale growths */
      ctx.fillStyle = 'rgba(210,200,160,0.35)';
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(-w * 0.5 + i * w * 0.34, ty + 14 + (i % 2) * 12, 5, 0, Math.PI * 2); ctx.fill(); }
    }

    /* accent band at the collar */
    ctx.fillStyle = accent; ctx.fillRect(-w * 0.8, ty + 4, w * 1.6, 4);
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(-w * 0.8, ty + 4, w * 1.6, 1.5);

    /* wounds when hurt */
    const hurt = e.parts.torso / e.max.torso;
    if (hurt < 0.7) {
      ctx.strokeStyle = '#7a1810'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(-w * 0.55, ty + 12); ctx.lineTo(-w * 0.12, ty + th * 0.55); ctx.stroke();
      if (hurt < 0.4) {
        ctx.beginPath(); ctx.moveTo(w * 0.62, ty + 14); ctx.lineTo(w * 0.2, ty + th * 0.82); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-w * 0.4, ty + th * 0.72); ctx.lineTo(w * 0.1, -62); ctx.stroke();
      }
      ctx.fillStyle = '#8f2016';
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse(-w * 0.3 + i * w * 0.4, -50 + i * 3, 3, 6, 0, 0, Math.PI * 2); ctx.fill(); }
    }

    /* near arm (with weapon for brutes) */
    drawInkArm(ctx, e, 'armR', w, pal);
    if (!fungal && e.weapon) drawHeldWeapon(ctx, e, w, boss, brute, sw);

    /* head */
    if (!headless) {
      if (fungal) {
        const hy = ty - 10;
        ctx.fillStyle = '#2a2a20'; ctx.fillRect(-7, hy - 4, 14, 14);
        ctx.fillStyle = pal.eye || '#cfc89a';
        ctx.beginPath(); ctx.ellipse(0, hy - 6, 28, 15, 0, Math.PI, 0); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke();
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(-12, hy - 14, 3.5, 0, Math.PI * 2); ctx.arc(8, hy - 16, 3, 0, Math.PI * 2); ctx.arc(17, hy - 10, 2.5, 0, Math.PI * 2); ctx.fill();
      } else if (boss) {
        /* black beaked mask, bone eye */
        ctx.save();
        ctx.translate(0, ty - 6);
        ctx.fillStyle = '#0b0a0a';
        ctx.beginPath();
        ctx.moveTo(-13, 6); ctx.quadraticCurveTo(-19, -8, -6, -18); ctx.lineTo(10, -16);
        ctx.quadraticCurveTo(21, -4, 15, 10); ctx.closePath();
        ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-9, -10); ctx.quadraticCurveTo(-32, -26, -47, -8); ctx.quadraticCurveTo(-30, -8, -12, 5); ctx.closePath();
        ctx.fillStyle = '#0b0a0a'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = e.enraged ? '#ff7a4a' : (pal.eye || '#f4efe2');
        ctx.beginPath(); ctx.arc(-3, -7, 3.8, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      } else if (skeleton) {
        /* bare skull */
        const hy = ty - 13;
        ctx.fillStyle = pal.body;
        ctx.beginPath(); ctx.ellipse(0, hy + 3, 10.5, 11.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke();
        ctx.fillStyle = pal.body; ctx.fillRect(-6, hy + 10, 12, 7); ctx.strokeRect(-6, hy + 10, 12, 7);
        ctx.fillStyle = '#121110';
        ctx.beginPath(); ctx.arc(-4.5, hy + 1.5, 2.9, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(4.5, hy + 1.5, 2.9, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(0, hy + 5); ctx.lineTo(-1.8, hy + 8.5); ctx.lineTo(1.8, hy + 8.5); ctx.closePath(); ctx.fill();
        ctx.fillStyle = e.enraged ? '#ff6a3a' : (pal.eye || '#e2542c');
        ctx.beginPath(); ctx.arc(-4.5, hy + 1.5, 1.15, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(4.5, hy + 1.5, 1.15, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (const tx of [-3, 0, 3]) { ctx.moveTo(tx, hy + 10.5); ctx.lineTo(tx, hy + 16); }
        ctx.stroke();
      } else {
        const hy = ty - 13;
        ctx.fillStyle = shade(cloth, 0.05);
        ctx.beginPath();
        ctx.moveTo(-15, hy + 16); ctx.lineTo(-15, hy - 2); ctx.quadraticCurveTo(-13, hy - 17, 0, hy - 18);
        ctx.quadraticCurveTo(13, hy - 17, 15, hy - 2); ctx.lineTo(15, hy + 16); ctx.closePath();
        ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke();
        ctx.fillStyle = mix(skin, '#000000', 0.22);
        ctx.beginPath(); ctx.ellipse(-1, hy + 3, 8.5, 10, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = e.enraged ? '#ff6a3a' : (pal.eye || '#efe9da');
        ctx.beginPath(); ctx.arc(-5, hy + 2, 2.1, 0, Math.PI * 2); ctx.arc(3.5, hy + 2, 2.1, 0, Math.PI * 2); ctx.fill();
      }
    } else if (e.undead) {
      ctx.fillStyle = '#5d1410'; ctx.fillRect(-7, ty - 7, 14, 9);
      ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(-7, ty - 7, 14, 9);
    }
  }

  function drawInkArm(ctx, e, part, w, pal) {
    const x0 = part === 'armL' ? -w - 17 : w + 2;
    const fill = pal.body;
    if (e.parts[part] > 0) {
      ctx.fillStyle = fill;
      ctx.fillRect(x0, -95, 15, 46);
      ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeRect(x0, -95, 15, 46);
      ctx.fillStyle = shade(pal.cloth, 0.05); ctx.fillRect(x0 - 1, -70, 17, 12);
      ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(x0 - 1, -70, 17, 12);
      ctx.fillStyle = mix(fill, '#000000', 0.18); ctx.fillRect(x0 + 1, -52, 13, 9);
      ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(x0 + 1, -52, 13, 9);
    } else {
      ctx.fillStyle = fill; ctx.fillRect(x0, -95, 15, 15);
      ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.strokeRect(x0, -95, 15, 15);
      ctx.fillStyle = '#6d140e'; ctx.fillRect(x0 + 2, -82, 11, 7);
    }
  }

  /* --------- rusted held weapons (ink) --------- */
  const RUST_EDGE = '#a1998a', RUST_DARK = '#5c4a3c', RUST_SPOT = '#8a4826', HAFT = '#4a3a2a';
  function inkStroke(ctx, lw) { ctx.strokeStyle = INK; ctx.lineWidth = lw; ctx.stroke(); }

  function drawAxeShape(ctx, k) {
    /* haft and a broad rusted head with a back spike */
    ctx.fillStyle = HAFT; ctx.fillRect(-3 * k, -14 * k, 6 * k, 92 * k);
    ctx.strokeStyle = INK; ctx.lineWidth = 3.4 * Math.max(0.7, k); ctx.strokeRect(-3 * k, -14 * k, 6 * k, 92 * k);
    const hy = 58 * k;
    ctx.fillStyle = RUST_EDGE; ctx.beginPath();
    ctx.moveTo(-3 * k, hy - 17 * k); ctx.lineTo(19 * k, hy - 21 * k); ctx.lineTo(30 * k, hy - 2 * k); ctx.lineTo(19 * k, hy + 17 * k); ctx.lineTo(-3 * k, hy + 13 * k); ctx.closePath();
    ctx.fill(); inkStroke(ctx, 3.5 * Math.max(0.7, k));
    ctx.fillStyle = RUST_DARK; ctx.beginPath(); ctx.moveTo(-3 * k, hy - 7 * k); ctx.lineTo(-12 * k, hy); ctx.lineTo(-3 * k, hy + 7 * k); ctx.closePath(); ctx.fill(); inkStroke(ctx, 2.6 * Math.max(0.7, k));
    ctx.fillStyle = RUST_SPOT; ctx.beginPath(); ctx.ellipse(11 * k, hy + 1 * k, 5 * k, 4 * k, 0, 0, Math.PI * 2); ctx.fill();
  }

  function drawWeaponShape(ctx, type) {
    ctx.lineJoin = 'round';
    if (type === 'sword_shield') {
      ctx.fillStyle = HAFT; ctx.fillRect(-3.5, -12, 7, 18); ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(-3.5, -12, 7, 18);
      ctx.fillStyle = RUST_DARK; ctx.fillRect(-15, 6, 30, 6); ctx.strokeRect(-15, 6, 30, 6);
      ctx.fillStyle = RUST_EDGE; ctx.beginPath();
      ctx.moveTo(-6, 12); ctx.lineTo(6, 12); ctx.lineTo(5, 62); ctx.lineTo(0, 76); ctx.lineTo(-5, 62); ctx.closePath();
      ctx.fill(); inkStroke(ctx, 3.5);
      ctx.fillStyle = RUST_SPOT; ctx.fillRect(-4, 24, 4, 9); ctx.fillRect(2, 42, 3, 8); ctx.fillRect(-3, 54, 3, 6);
    } else if (type === 'spear') {
      ctx.fillStyle = HAFT; ctx.fillRect(-3, -42, 6, 114); ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(-3, -42, 6, 114);
      ctx.fillStyle = RUST_EDGE; ctx.beginPath();
      ctx.moveTo(-8, 70); ctx.lineTo(0, 100); ctx.lineTo(8, 70); ctx.lineTo(0, 78); ctx.closePath();
      ctx.fill(); inkStroke(ctx, 3.5);
      ctx.fillStyle = RUST_DARK; ctx.fillRect(-4.5, 64, 9, 8); ctx.strokeRect(-4.5, 64, 9, 8);
      ctx.fillStyle = RUST_SPOT; ctx.fillRect(-3, 26, 3, 11); ctx.fillRect(1, 46, 3, 8);
    } else if (type === 'claymore') {
      ctx.fillStyle = HAFT; ctx.fillRect(-4, -22, 8, 32); ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(-4, -22, 8, 32);
      ctx.fillStyle = RUST_SPOT; ctx.beginPath(); ctx.arc(0, -22, 5, 0, Math.PI * 2); ctx.fill(); inkStroke(ctx, 3);
      ctx.fillStyle = RUST_DARK; ctx.fillRect(-19, 9, 38, 7); ctx.strokeRect(-19, 9, 38, 7);
      ctx.fillStyle = RUST_EDGE; ctx.beginPath();
      ctx.moveTo(-9, 16); ctx.lineTo(9, 16); ctx.lineTo(8, 88); ctx.lineTo(0, 108); ctx.lineTo(-8, 88); ctx.closePath();
      ctx.fill(); inkStroke(ctx, 4);
      ctx.strokeStyle = 'rgba(7,6,6,0.45)'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(0, 24); ctx.lineTo(0, 90); ctx.stroke();
      ctx.fillStyle = RUST_SPOT; ctx.fillRect(-6, 34, 5, 11); ctx.fillRect(3, 58, 4, 10); ctx.fillRect(-4, 76, 4, 8);
    } else if (type === 'battle_axe') drawAxeShape(ctx, 1);
    else if (type === 'dual_axes') drawAxeShape(ctx, 0.56);
  }

  function drawHeldWeapon(ctx, e, w, boss, brute, sw) {
    const sc = boss ? 1.42 : brute ? 1.16 : 0.8;
    const hy = brute ? -52 : -47;
    const ang = brute ? 0.24 : 0.34;
    const right = e.parts.armR > 0, left = e.parts.armL > 0;
    const main = (x, dir) => {
      ctx.save(); ctx.translate(x, hy); ctx.rotate(dir * ang + (sw || 0)); ctx.scale(sc * dir, sc);
      drawWeaponShape(ctx, e.weapon);
      ctx.restore();
    };
    if (right) main(w + 11, 1);
    else if (left) main(-w - 11, -1);
    if (e.weapon === 'dual_axes' && right && left) main(-w - 11, -1);
    if (e.weapon === 'sword_shield' && left) {
      /* battered round shield on the far arm */
      ctx.save(); ctx.translate(-w - 21, -70); const s = brute ? 1.25 : 0.92; ctx.scale(s, s);
      ctx.fillStyle = RUST_DARK; ctx.beginPath(); ctx.ellipse(0, 0, 17, 22, 0, 0, Math.PI * 2); ctx.fill(); inkStroke(ctx, 4);
      ctx.fillStyle = RUST_EDGE; ctx.beginPath(); ctx.ellipse(0, 0, 11, 14, 0, 0, Math.PI * 2); ctx.fill(); inkStroke(ctx, 2.4);
      ctx.fillStyle = RUST_SPOT; ctx.beginPath(); ctx.arc(-3, -4, 3, 0, Math.PI * 2); ctx.arc(4, 5, 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  /* --------- beast (ink) --------- */
  function drawBeastBody(ctx, e, pal, headless, time) {
    const fur = pal.body, dark = shade(fur, 0.35);
    /* tail */
    ctx.strokeStyle = '#000'; ctx.lineWidth = 11; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-46, -46); ctx.quadraticCurveTo(-64, -58, -58, -76); ctx.stroke();
    ctx.strokeStyle = dark; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(-46, -46); ctx.quadraticCurveTo(-64, -58, -58, -76); ctx.stroke();
    /* hind legs */
    if (e.parts.legs > 0) {
      ctx.fillStyle = dark;
      for (const lx of [-42, -25]) {
        ctx.beginPath(); ctx.moveTo(lx, -36); ctx.lineTo(lx + 13, -36); ctx.lineTo(lx + 10, 0); ctx.lineTo(lx - 2, 0); ctx.closePath();
        ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.stroke();
      }
    } else {
      ctx.fillStyle = '#6d140e'; ctx.beginPath(); ctx.ellipse(-32, -26, 18, 7, 0, 0, Math.PI * 2); ctx.fill();
    }
    /* torso */
    ctx.fillStyle = fur;
    ctx.beginPath(); ctx.ellipse(-8, -44, 42, 23, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke();
    /* ribs + spine spikes */
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2.2;
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(-32 + i * 13, -58); ctx.quadraticCurveTo(-36 + i * 13, -44, -32 + i * 13, -31); ctx.stroke(); }
    ctx.fillStyle = pal.accent || '#7a2a1e';
    for (let i = 0; i < 5; i++) { const sx = -34 + i * 14; ctx.beginPath(); ctx.moveTo(sx - 5, -62); ctx.lineTo(sx, -76 - (i % 2) * 4); ctx.lineTo(sx + 5, -62); ctx.closePath(); ctx.fill(); }
    /* front legs */
    for (const [p, lx] of [['armL', 10], ['armR', 28]]) {
      if (e.parts[p] > 0) {
        ctx.fillStyle = dark;
        ctx.beginPath(); ctx.moveTo(lx, -34); ctx.lineTo(lx + 11, -34); ctx.lineTo(lx + 9, 0); ctx.lineTo(lx - 1, 0); ctx.closePath();
        ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.stroke();
      } else {
        ctx.fillStyle = '#6d140e'; ctx.beginPath(); ctx.ellipse(lx + 5, -30, 8, 5, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    /* head */
    if (!headless) {
      ctx.fillStyle = fur;
      ctx.beginPath(); ctx.arc(36, -64, 17, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(44, -70); ctx.lineTo(68, -62); ctx.lineTo(60, -50); ctx.lineTo(42, -52); ctx.closePath();
      ctx.fill(); ctx.stroke();
      /* ear */
      ctx.beginPath(); ctx.moveTo(24, -78); ctx.lineTo(30, -94); ctx.lineTo(38, -79); ctx.closePath();
      ctx.fillStyle = dark; ctx.fill(); ctx.stroke();
      /* teeth */
      ctx.fillStyle = '#efe9d8';
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(50 + i * 5, -55); ctx.lineTo(53 + i * 5, -48); ctx.lineTo(56 + i * 5, -55); ctx.closePath(); ctx.fill(); }
      /* eye */
      ctx.fillStyle = e.enraged ? '#ff5a2a' : (pal.eye || '#e2542c');
      ctx.beginPath(); ctx.arc(41, -68, 3, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = '#6d140e'; ctx.beginPath(); ctx.arc(26, -60, 9, 0, Math.PI * 2); ctx.fill();
    }
  }

  /* ---------------------------------------------------------------- */
  /* Party                                                              */
  /* ---------------------------------------------------------------- */
  function drawMember(ctx, m, i, x, feetY, view, time, sw) {
    const sel = view.selAlly === i;
    const isActor = view.actor === i;
    const limbs = m.limbs;
    const legsLost = !!(limbs && limbs.legs.lost);
    const armLLost = !!(limbs && limbs.armL.lost);
    const armRLost = !!(limbs && limbs.armR.lost);
    const col = m.color || '#a08a6a';
    const cloak = shade(col, 0.62), clothMid = shade(col, 0.3);

    ctx.save();
    ctx.translate(x, feetY);
    if (!m.alive) {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = 'rgba(80,12,10,0.8)';
      ctx.beginPath(); ctx.ellipse(0, 0, 42, 10, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = cloak;
      ctx.beginPath(); ctx.ellipse(0, -8, 30, 12, 0.1, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.stroke();
      ctx.restore();
      return;
    }

    /* shadow and blood */
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath(); ctx.ellipse(0, 4, 30, 8, 0, 0, Math.PI * 2); ctx.fill();
    if (legsLost) {
      ctx.fillStyle = 'rgba(112,18,14,0.85)';
      ctx.beginPath(); ctx.ellipse(0, 2, 40, 11, 0, 0, Math.PI * 2); ctx.fill();
    }

    const s = 1.35;
    ctx.save();
    if (legsLost) ctx.scale(s * 1.1, s * 0.6);
    else ctx.scale(s, s);

    /* legs */
    if (!legsLost) {
      ctx.fillStyle = '#1b1917';
      ctx.fillRect(-13, -30, 11, 30); ctx.fillRect(3, -30, 11, 30);
      ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(-13, -30, 11, 30); ctx.strokeRect(3, -30, 11, 30);
    }
    /* left arm */
    if (!armLLost) {
      ctx.fillStyle = clothMid; ctx.fillRect(-23, -58, 10, 30);
      ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(-23, -58, 10, 30);
      ctx.fillStyle = '#d3c6ae'; ctx.fillRect(-23, -31, 10, 7);
      ctx.strokeRect(-23, -31, 10, 7);
    } else {
      ctx.fillStyle = clothMid; ctx.fillRect(-22, -58, 10, 13);
      ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(-22, -58, 10, 13);
      ctx.fillStyle = '#6d140e'; ctx.fillRect(-22, -46, 10, 5);
    }
    /* cloak body */
    ctx.fillStyle = cloak;
    ctx.beginPath();
    ctx.moveTo(-19, -24); ctx.lineTo(-14, -60); ctx.quadraticCurveTo(0, -69, 14, -60); ctx.lineTo(19, -24); ctx.closePath();
    ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke();
    /* cloak fold + trim */
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(2, -58); ctx.quadraticCurveTo(7, -42, 5, -26); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-6, -56); ctx.quadraticCurveTo(-10, -40, -8, -26); ctx.stroke();
    ctx.fillStyle = col; ctx.fillRect(-15, -59, 30, 4);
    /* belt */
    ctx.fillStyle = '#2b2118'; ctx.fillRect(-17, -37, 34, 5);
    ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.strokeRect(-17, -37, 34, 5);
    ctx.fillStyle = '#b9ad8a'; ctx.fillRect(-3, -38, 6, 7);

    /* head: hood + pale face */
    ctx.fillStyle = cloak;
    ctx.beginPath(); ctx.moveTo(-13, -68); ctx.quadraticCurveTo(-14, -86, 0, -87); ctx.quadraticCurveTo(14, -86, 13, -68); ctx.lineTo(9, -63); ctx.lineTo(-9, -63); ctx.closePath();
    ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.stroke();
    ctx.fillStyle = '#d6c9b1';
    ctx.beginPath(); ctx.ellipse(0, -71, 7.5, 8.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#161210';
    ctx.fillRect(-4.5, -73, 2.6, 2.6); ctx.fillRect(2, -73, 2.6, 2.6);
    ctx.fillStyle = col; ctx.fillRect(-8, -84, 16, 3);

    /* right arm and weapon */
    if (!armRLost) {
      ctx.fillStyle = clothMid; ctx.fillRect(13, -58, 10, 30);
      ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(13, -58, 10, 30);
      ctx.fillStyle = '#d3c6ae'; ctx.fillRect(13, -31, 10, 7);
      ctx.strokeStyle = INK; ctx.strokeRect(13, -31, 10, 7);
      drawWeapon(ctx, m, time, sw);
    } else {
      ctx.fillStyle = clothMid; ctx.fillRect(12, -58, 10, 13);
      ctx.strokeStyle = INK; ctx.lineWidth = 3.5; ctx.strokeRect(12, -58, 10, 13);
      ctx.fillStyle = '#6d140e'; ctx.fillRect(12, -46, 10, 5);
    }
    ctx.restore();

    /* guard shield */
    if (m.guard) {
      const a = 0.75 + 0.25 * Math.sin(time / 150);
      ctx.fillStyle = 'rgba(150,184,226,' + (0.2 * a + 0.08).toFixed(2) + ')';
      ctx.strokeStyle = 'rgba(190,214,240,' + (0.65 + 0.3 * a).toFixed(2) + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(34, -48, 15, 38, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    /* acting ring */
    if (isActor) {
      const a = 0.5 + 0.4 * Math.sin(time / 170);
      ctx.strokeStyle = 'rgba(233,228,214,' + a.toFixed(2) + ')';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.ellipse(0, 4, 34, 10, 0, 0, Math.PI * 2); ctx.stroke();
    }
    /* ally selection */
    if (sel) {
      const a = 0.65 + 0.35 * Math.sin(time / 160);
      ctx.strokeStyle = 'rgba(156,196,240,' + a.toFixed(2) + ')';
      ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.ellipse(0, -38, 38, 54, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    /* blood + hit flash */
    const t0 = pulses.mem[i];
    if (t0 && seen.mem[i] !== t0) {
      seen.mem[i] = t0;
      addSplat(-4 + (hash(i + 3, t0 % 91) - 0.5) * 26, -54 + (hash(i + 7, t0 % 83) - 0.5) * 26, 13 + hash(t0 % 79, i) * 9);
    }
    const f = flash(time, t0);
    if (f > 0) {
      ctx.fillStyle = 'rgba(255,238,214,' + (f * 0.55).toFixed(2) + ')';
      ctx.beginPath(); ctx.ellipse(0, legsLost ? -26 : -46, 30, legsLost ? 34 : 52, 0, 0, Math.PI * 2); ctx.fill();
    }
    /* name */
    ctx.font = 'bold 13px Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#000'; ctx.fillText(m.name, 1.5, 16);
    ctx.fillStyle = m.isLeader ? '#f4efe1' : '#d2ccbd'; ctx.fillText(m.name, 0, 15);
    ctx.restore();
  }

  function drawWeapon(ctx, m, time, sw) {
    const cls = m.cls;
    ctx.save();
    ctx.translate(19, -27);
    const steel = '#cfd0c8';
    if (cls === 'sellsword') {
      ctx.save(); ctx.rotate(sw);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(9, -40); ctx.stroke();
      ctx.strokeStyle = steel; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(9, -40); ctx.stroke();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(5, 5); ctx.stroke();
      ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(5, 5); ctx.stroke();
      ctx.restore();
    } else if (cls === 'warden') {
      /* round shield on the far arm (it stays put while the mace swings) */
      ctx.fillStyle = '#3d4046'; ctx.beginPath(); ctx.arc(-46, -22, 12, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 3.5; ctx.stroke();
      ctx.strokeStyle = '#9c9482'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(-46, -22, 7.5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#cfc7b0'; ctx.beginPath(); ctx.arc(-46, -22, 2.4, 0, Math.PI * 2); ctx.fill();
      /* mace */
      ctx.save(); ctx.rotate(sw);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(0, 3); ctx.lineTo(8, -34); ctx.stroke();
      ctx.strokeStyle = '#6a5a44'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, 3); ctx.lineTo(8, -34); ctx.stroke();
      ctx.fillStyle = '#44474d'; ctx.beginPath(); ctx.arc(9, -38, 9, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = '#d6d7cf';
      ctx.beginPath(); ctx.moveTo(13, -48); ctx.lineTo(17, -44); ctx.lineTo(10, -38); ctx.lineTo(6, -42); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(18, -34); ctx.lineTo(15, -28); ctx.lineTo(11, -32); ctx.closePath(); ctx.fill();
      ctx.restore();
    } else if (cls === 'augur') {
      ctx.save(); ctx.rotate(sw);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(0, 5); ctx.lineTo(5, -44); ctx.stroke();
      ctx.strokeStyle = '#5a4c3a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, 5); ctx.lineTo(5, -44); ctx.stroke();
      const p = 0.65 + 0.3 * Math.sin(time / 180);
      const g = ctx.createRadialGradient(5, -47, 1, 5, -47, 14);
      g.addColorStop(0, 'rgba(236,140,70,' + p.toFixed(2) + ')');
      g.addColorStop(1, 'rgba(236,120,50,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(5, -47, 14, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffcf86'; ctx.beginPath(); ctx.arc(5, -47, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (cls === 'cutpurse') {
      ctx.save(); ctx.rotate(sw);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 7.5; ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(8, -18); ctx.moveTo(-5, 0); ctx.lineTo(-10, -15); ctx.stroke();
      ctx.strokeStyle = steel; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(8, -18); ctx.moveTo(-5, 0); ctx.lineTo(-10, -15); ctx.stroke();
      ctx.restore();
    } else if (cls === 'Apostate') {
      ctx.save(); ctx.rotate(sw);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(2, 5); ctx.lineTo(6, -48); ctx.stroke();
      ctx.strokeStyle = '#6b5a44'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(2, 5); ctx.lineTo(6, -48); ctx.stroke();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(10, -50, 8, Math.PI, 0); ctx.stroke();
      ctx.strokeStyle = '#cfc4a0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(10, -50, 8, Math.PI, 0); ctx.stroke();
      ctx.restore();
    } else if (cls === 'Gravedigger') {
      ctx.save(); ctx.rotate(sw);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(0, 5); ctx.lineTo(8, -44); ctx.stroke();
      ctx.strokeStyle = '#6b5a44'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, 5); ctx.lineTo(8, -44); ctx.stroke();
      ctx.fillStyle = '#9a9c98';
      ctx.beginPath(); ctx.moveTo(1, -43); ctx.lineTo(17, -47); ctx.lineTo(15, -60); ctx.lineTo(4, -52); ctx.closePath();
      ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.stroke();
      ctx.restore();
    } else {
      ctx.save(); ctx.rotate(sw);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(8, -36); ctx.stroke();
      ctx.strokeStyle = steel; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(8, -36); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  return { reset, pulseEnemy, pulseMember, swing, sever, draw };
})();
