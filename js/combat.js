'use strict';
/* GRAVEWELL — turn-based combat. The leader acts, followers follow orders, then the enemy acts. */

const Combat = (() => {
  let B = null;
  let lastBattle = null;   // { outcome, round, enemy, boss } of the most recent fight, for the end screen

  /* ---------------------------------------------------------------- */
  /* Small helpers                                                      */
  /* ---------------------------------------------------------------- */
  function log(s) { if (B) B.log.push(s); }
  function note(s) { log(s); UI.refresh(); }
  function fmt(n) { return String(Math.round(n * 10) / 10); }
  function living() { return B.party.filter(m => m.alive && !m.gone); }
  function idxOf(en) { return B.enemies.indexOf(en); }
  function firstAliveIdx() { const i = B.enemies.findIndex(e => e.alive); return i < 0 ? 0 : i; }
  function partNames(en) {
    const base = { torso: 'Torso', head: 'Head', armL: 'Left Arm', armR: 'Right Arm', legs: 'Legs' };
    return Object.assign(base, en.def.partNames || {});
  }
  function limbName(part) {
    return part === 'armL' ? 'left arm' : part === 'armR' ? 'right arm' : 'legs';
  }
  function pickAlly() {
    const ls = living();
    if (!ls.length) return null;
    let total = 0;
    for (const m of ls) total += m.isLeader ? 3 : 1.5;
    let r = Math.random() * total;
    for (const m of ls) { r -= (m.isLeader ? 3 : 1.5); if (r <= 0) return m; }
    return ls[ls.length - 1];
  }

  /* Sound is an optional layer: every call is guarded so combat never depends on it. */
  function sfx(name) { try { if (typeof Sound !== 'undefined') Sound.sfx(name); } catch (e) { /* sound is optional */ } }
  function notifyHit(raw) { sfx(raw >= 18 ? 'crit' : 'hit'); }

  /* One swing: the attacker steps up and swings, the hit lands at the contact moment, then it steps back.
     from / to are { side: 'm' | 'e', i }: party member or foe. BattleScene sets the timing. */
  async function attackAnim(from, to, apply) {
    const t = BattleScene.swing(from, to);
    UI.refresh();
    await UI.sleep(t.hit);
    const out = apply();
    UI.refresh();
    await UI.sleep(t.rest);
    return out;
  }

  /* Hero damage: weapon + attack, then sanity, limbs and hunger. */
  function rawPlayerDamage(m, mult) {
    mult = mult || 1;
    const ins = insanityOf(m);
    let dmg = heroHit(m) * mult;
    if (m.passive === 'sight') dmg *= 1 + 0.4 * ins;
    else dmg *= 1 - 0.15 * ins;
    if (m.limbs) {
      const lost = (m.limbs.armL.lost ? 1 : 0) + (m.limbs.armR.lost ? 1 : 0);
      if (lost === 1) dmg *= 0.67;
      else if (lost >= 2) dmg *= 0.5;
    }
    if (m.hunger <= 0) dmg *= 0.5;
    else if (m.hunger <= 50) dmg *= 0.75;
    return Math.max(1, Math.round(dmg));
  }

  function coinChance() {
    let mx = 0;
    for (const m of living()) mx = Math.max(mx, insanityOf(m));
    return Math.min(0.75, 0.5 + 0.25 * mx);
  }

  /* ---------------------------------------------------------------- */
  /* Building the fight                                                 */
  /* ---------------------------------------------------------------- */
  /* Humanoid foes (and brutes) carry a random rusted weapon. Beasts, fungal things and hidden bosses
   * carry none. The weapon does not change the foe's damage; it shows what the foe holds and can drop. */
  function rollWeapon(def) {
    if (def.hidden || (def.kind !== 'humanoid' && def.kind !== 'brute')) return null;
    const w = RUSTED_WEAPONS[Math.floor(Math.random() * RUSTED_WEAPONS.length)];
    /* A copy, so saved gear never shares an object with the constant table. */
    return { type: w.type, wields: w.wields, drop: w.drop };
  }

  /* The saved gear object lives in the run flags under this key, one per foe. */
  function gearKey(fi, entId) { return 'gear_' + fi + ':' + entId; }

  /* Each foe's weapon, armor and loot are rolled once and kept in the run flags. A foe that gets
   * away and is fought again holds the same weapon and the same (perhaps already robbed) loot.
   * The fight edits that saved object directly, so a stolen item or coin stays recorded. */
  function gearFor(ent, def) {
    const key = gearKey(Game.state.floor, ent.id);
    const flags = Game.state.flags;
    if (!flags[key]) {
      const weapon = rollWeapon(def);
      const armored = !!(weapon && def.armored);
      const drops = [];
      if (weapon && Math.random() < (def.boss ? 1 : RUSTED_DROP_CHANCE)) drops.push(weapon.drop);
      if (armored && Math.random() < (def.boss ? BOSS_ARMOR_CHANCE : RUSTED_ARMOR_CHANCE)) drops.push(Math.random() < 0.5 ? 'rusted_vambraces' : 'rusted_greaves');
      flags[key] = { weapon, armored, loot: (def.loot || []).concat(drops) };
    }
    return flags[key];
  }

  /* A beaten foe is gone for good: drop its saved gear and anything still on it. */
  function releaseGear(fi, entId) { delete Game.state.flags[gearKey(fi, entId)]; }

  function createEnemy(ent) {
    const def = ENEMIES[ent.key];
    return {
      entId: ent.id, key: ent.key, def, name: def.name, kind: def.kind,
      torso: def.torso, torsoMax: def.torso, head: def.head, headMax: def.head,
      armL: def.armL, armLMax: def.armL, armR: def.armR, armRMax: def.armR,
      legs: def.legs, legsMax: def.legs,
      atk: def.atk, alive: true, fled: false, stun: 0, enraged: false,
      gear: gearFor(ent, def),
      moves: def.moves.slice(), charge: def.charge ? Object.assign({}, def.charge) : null,
      chargeCd: 1, charging: false, intent: null,
    };
  }

  function planNext(en) {
    if (!en.alive) return;
    const c = en.charge;
    const armless = en.armL <= 0 && en.armR <= 0;
    const legless = en.legs <= 0;
    const canCharge = c && en.chargeCd <= 0 && !en.charging &&
      ((c.kind === 'grab' && !armless) || (c.kind === 'lunge' && !legless)) &&
      Math.random() < c.chance;
    if (canCharge) {
      en.charging = true;
      en.chargeCd = c.cd;
      en.intent = { type: 'charge', charge: c, left: c.turns };
      log(`${en.name} draws itself up: ${c.name}! (${c.turns} turns)`);
      sfx('charge');
      return;
    }
    /* Without arms a foe can only bite, or tackle with its whole body. A foe with no head and no
       arms has already fallen apart, so it never gets here. */
    const avail = armless
      ? en.moves.filter(m => m.noArms && (!m.bite || en.head > 0))
      : en.moves.filter(m => !m.noArms && !(m.heal && en.torso >= en.torsoMax));
    if (!avail.length) {
      en.intent = { type: 'move', move: { name: 'Tackle', kind: 'hit', mult: 0.9, w: 1, text: '{E} throws its whole weight at {T}.' } };
      return;
    }
    const total = avail.reduce((s, m) => s + m.w, 0);
    let r = Math.random() * total;
    let pick = avail[avail.length - 1];
    for (const m of avail) { r -= m.w; if (r <= 0) { pick = m; break; } }
    en.intent = { type: 'move', move: pick };
  }

  /* ---------------------------------------------------------------- */
  /* Harm to heroes and enemies                                         */
  /* ---------------------------------------------------------------- */
  function harmBody(m, dmg) {
    if (m.isLeader && m.limbs && m.limbs.legs.lost) dmg *= 1.2;
    m.hp -= dmg;
    const i = B.party.indexOf(m);
    if (i >= 0) BattleScene.pulseMember(i);
    log(`${m.name} takes ${fmt(dmg)} damage.`);
    if (m.hp <= 0) {
      m.hp = 0; m.alive = false;
      log(m.isLeader ? `${m.name} falls. The dark closes in.` : `${m.name} falls!`);
      if (!m.isLeader) { sfx('ally_down'); }
    } else if (dmg > 0) {
      if (m.isLeader) sfx('hurt');
    }
    return dmg;
  }

  /* opts: { attack, part } */
  function hurtMember(m, raw, opts) {
    opts = opts || {};
    let dmg = raw;
    /* A guarding follower jumps in front of a blow meant for the leader. */
    if (opts.attack && m.isLeader && dmg > 0) {
      const guards = B.party.filter(x => !x.isLeader && x.alive && !x.gone && x.order === 'guard');
      if (guards.length && Math.random() < 0.35) {
        const g = guards[Math.floor(Math.random() * guards.length)];
        const gd = Math.max(1, dmg - 1);
        log(`${g.name} steps in front of ${m.name}!`);
        return harmBody(g, gd);
      }
    }
    if (opts.attack) {
      if (B.bulwark) dmg *= 0.6;
      if (m.guard) dmg *= 0.5;
    }
    if (!m.isLeader || !m.limbs) return harmBody(m, dmg);
    const part = opts.part || 'torso';
    if (part === 'torso') return harmBody(m, dmg);
    const limb = m.limbs[part];
    if (!limb || limb.lost) return harmBody(m, dmg * 0.8);
    if (m.limbs.legs.lost) dmg *= 1.25;
    const slot = part === 'legs' ? 'legs' : 'arm';
    const ar = m.armor && m.armor[slot];
    if (ar) {
      const item = ITEMS[ar.id];
      dmg *= 1 - item.absorb;
      ar.dur -= raw;
      if (ar.dur <= 0) {
        m.armor[slot] = null;
        log(`${m.name}'s ${item.name} ${slot === 'legs' ? 'fall apart' : 'breaks apart'}.`);
      }
    }
    limb.hp -= dmg;
    BattleScene.pulseMember(B.party.indexOf(m));
    log(`The blow lands on ${m.name}'s ${limbName(part)} for ${fmt(dmg)}.`);
    if (limb.hp <= 0) {
      limb.hp = 0; limb.lost = true;
      log(part === 'legs' ? `${m.name}'s legs give way!` : `${m.name}'s ${limbName(part)} is severed!`);
      BattleScene.sever('m', B.party.indexOf(m), part);
    }
    return dmg;
  }

  function breakChargeIf(en) {
    const it = en.intent;
    if (!it || it.type !== 'charge') return;
    const c = it.charge;
    if ((c.kind === 'grab' && en.armL <= 0 && en.armR <= 0) || (c.kind === 'lunge' && en.legs <= 0)) {
      en.intent = null; en.charging = false;
      log(`${en.name} can no longer use ${c.name}. The charge breaks!`);
      planNext(en);
    }
  }

  function killEnemy(en) {
    if (!en.alive) return;
    en.alive = false; en.torso = 0;
    en.intent = null; en.charging = false;
    log(`${en.name} falls!`);
  }

  /* A foe with no head and no arms has nothing left to fight with. Most foes die when the head is
     destroyed; the walking dead keep moving until both arms are gone too, and then they fall apart.
     Logs `line` and kills the foe when that happens. Returns true when the foe fell. */
  function killFallsApart(en, line) {
    if (!(en.head <= 0 && en.armL <= 0 && en.armR <= 0)) return false;
    log(line);
    killEnemy(en);
    return true;
  }

  /* A foe roars in fury when its torso is badly hurt OR half its head is gone. */
  function maybeEnrage(en, def) {
    if (!def.enrageAt || en.enraged) return;
    const torsoLow = en.torso / en.torsoMax <= def.enrageAt;
    const headLow = en.head > 0 && en.head <= en.headMax * 0.5;
    if (!torsoLow && !headLow) return;
    en.enraged = true;
    en.atk = def.atk + (def.enrageAdd || 2);
    log(`${en.name} roars in fury! Its blows grow heavier.`);
    sfx('enrage');
  }

  function hurtEnemyPart(en, part, dmg) {
    if (!en.alive) return;
    const def = en.def;
    const names = partNames(en);
    if (part !== 'torso' && en[part] <= 0) part = 'torso';
    const i = idxOf(en);
    if (part === 'torso') {
      let d = dmg;
      if (en.legs <= 0) d = Math.round(d * 1.25);
      en.torso -= d;
      if (i >= 0) BattleScene.pulseEnemy(i, 'torso');
      if (en.torso <= 0) { en.torso = 0; killEnemy(en); return; }
      maybeEnrage(en, def);
      return;
    }
    if (part === 'head') {
      en.head -= dmg;
      if (i >= 0) BattleScene.pulseEnemy(i, 'head');
      if (en.head <= 0) {
        en.head = 0;
        if (i >= 0) BattleScene.sever('e', i, 'head');
        if (def.undead) {
          /* The walking dead keep fighting without a head, unless both arms are gone too. */
          if (!killFallsApart(en, `${en.name}'s head is destroyed — with no arms left, it falls apart!`))
            log(`${en.name}'s head is destroyed — but it keeps moving!`);
        } else { log(`${en.name}'s head is destroyed!`); killEnemy(en); }
      } else maybeEnrage(en, def);
      return;
    }
    if (part === 'armL' || part === 'armR') {
      en[part] -= dmg;
      if (i >= 0) BattleScene.pulseEnemy(i, part);
      if (en[part] <= 0) {
        en[part] = 0;
        log(`${en.name}'s ${names[part].toLowerCase()} is severed!`);
        if (i >= 0) BattleScene.sever('e', i, part);
        if (en.armL <= 0 && en.armR <= 0) {
          if (!killFallsApart(en, `${en.name} has no head and no arms left. It falls apart!`))
            log(`${en.name} has no arms left.`);
        }
        if (en.alive) breakChargeIf(en);
      }
      return;
    }
    if (part === 'legs') {
      en.legs -= dmg;
      if (i >= 0) BattleScene.pulseEnemy(i, 'legs');
      if (en.legs <= 0) {
        en.legs = 0;
        log(`${en.name}'s ${names.legs.toLowerCase()} give way! It is downed and takes more damage.`);
        if (i >= 0) BattleScene.sever('e', i, 'legs');
        breakChargeIf(en);
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* The leader's turn                                                  */
  /* ---------------------------------------------------------------- */
  async function playerStrike(m, en, part) {
    part = part || 'torso';
    const miss = part === 'head' && Math.random() < 0.4;
    await attackAnim({ side: 'm', i: B.party.indexOf(m) }, { side: 'e', i: idxOf(en) }, () => {
      if (miss) {
        log(`${m.name} strikes at ${en.name}'s head and misses.`);
        return;
      }
      const raw = rawPlayerDamage(m, 1);
      const names = partNames(en);
      if (part === 'torso') log(`${m.name} strikes ${en.name} for ${raw}.`);
      else log(`${m.name} strikes ${en.name}'s ${names[part].toLowerCase()} for ${raw}.`);
      notifyHit(raw);
      hurtEnemyPart(en, part, raw);
    });
  }

  function doSteal(L, en) {
    if (Math.random() < 0.25) { log(`${L.name} reaches for ${en.name}'s things and misses.`); return; }
    const loot = en.gear.loot;
    if (loot.length) {
      const id = loot.splice(Math.floor(Math.random() * loot.length), 1)[0];
      Game.giveItem(id);
      log(`${L.name} snatches ${ITEMS[id].name} from ${en.name}.`);
    } else if (!en.gear.coin) {
      /* One coin at most from a foe with empty pockets, so steal cannot be farmed for gold. */
      en.gear.coin = true;
      Game.addCoins(1);
      log(`${L.name} lifts a single coin out of ${en.name}'s pockets.`);
    } else {
      log(`${L.name} finds nothing left to steal from ${en.name}.`);
    }
  }

  async function useSkill(L, id) {
    const sk = SKILLS[id];
    if (!sk) return 'again';
    if (sk.once && L.once[id]) { log(`${sk.name} is spent for this battle.`); UI.refresh(); return 'again'; }
    if ((L.cd[id] || 0) > 0) { log(`${sk.name} is not ready (${L.cd[id]} round${L.cd[id] > 1 ? 's' : ''}).`); UI.refresh(); return 'again'; }
    if (id === 'rally') {
      const h = Math.round(L.maxHp * 0.25);
      L.hp = Math.min(L.maxHp, L.hp + h);
      L.once[id] = true;
      log(`${L.name} shakes off the pain. Rally: +${h} health.`);
      UI.refresh(); await UI.sleep(280); return true;
    }
    if (id === 'bulwark') {
      B.bulwark = true; L.cd[id] = sk.cd;
      log(`${L.name} sets their stance. The next enemy blows will be weaker.`);
      UI.refresh(); await UI.sleep(280); return true;
    }
    if (id === 'bloodrite') {
      if (L.hp <= 4) { log(`${L.name} is too hurt to pay blood.`); UI.refresh(); return 'again'; }
      L.hp -= 4; L.cd[id] = sk.cd;
      for (const m of living()) { m.hp = Math.min(m.maxHp, m.hp + 10); m.mind = Math.min(m.maxMind, m.mind + 8); }
      log(`${L.name} pays 4 health. Dark light washes over the party: +10 health, +8 mind.`);
      UI.refresh(); await UI.sleep(300); return true;
    }
    if (id === 'popoff') {
      L.once[id] = true;
      for (const m of living()) { m.hp = Math.min(m.maxHp, m.hp + POPOFF_HEAL); m.mind = Math.min(m.maxMind, m.mind + POPOFF_MIND); }
      log(`${L.name} throws his arms wide. The crowd answers! Pop Off: +${POPOFF_HEAL} health, +${POPOFF_MIND} mind.`);
      sfx('heal');
      UI.refresh(); await UI.sleep(300); return true;
    }
    const titles = { cleave: 'CLEAVE', crush: 'CRUSH', smite: 'SMITE', backstab: 'BACKSTAB', steal: 'STEAL', sendit: 'SEND IT' };
    if (!titles[id]) return 'again';
    const t = await UI.chooseTarget(getView(), { parts: false, title: titles[id] });
    if (!t) return 'again';
    const en = B.enemies[t.enemy];
    if (!en || !en.alive) return 'again';
    B.sel.enemy = idxOf(en);
    L.cd[id] = sk.cd;
    await attackAnim({ side: 'm', i: B.party.indexOf(L) }, { side: 'e', i: idxOf(en) }, () => {
      if (id === 'cleave') {
        const raw = Math.round(rawPlayerDamage(L, 1) * 0.9);
        log(`${L.name} sweeps Cleave through ${en.name}!`);
        notifyHit(raw);
        hurtEnemyPart(en, 'torso', raw);
        if (en.alive) {
          const arm = en.armR > 0 ? 'armR' : en.armL > 0 ? 'armL' : 'torso';
          hurtEnemyPart(en, arm, raw);
        }
      } else if (id === 'crush' || id === 'smite') {
        const raw = Math.round(rawPlayerDamage(L, id === 'crush' ? 1.5 : 1.2));
        log(`${L.name} uses ${sk.name} on ${en.name} for ${raw}.`);
        notifyHit(raw);
        hurtEnemyPart(en, 'torso', raw);
        if (en.alive && Math.random() < (id === 'crush' ? 0.6 : 0.5)) {
          en.stun = 1;
          if (en.intent && en.intent.type === 'charge') {
            en.intent = null; en.charging = false;
            log(`${en.name} reels. Its charge is broken!`);
            planNext(en);
          } else log(`${en.name} is stunned and will lose its next turn.`);
          sfx('stun');
        }
      } else if (id === 'sendit') {
        const heads = Math.random() < 0.5;
        if (heads) {
          const raw = Math.round(rawPlayerDamage(L, SENDIT_MULT));
          log(`${L.name} calls it: heads! Send It hits ${en.name} for ${raw}.`);
          notifyHit(raw);
          hurtEnemyPart(en, 'torso', raw);
        } else {
          log(`${L.name} calls it: tails. Send It goes wide! ${L.name} takes ${SENDIT_SELF} damage.`);
          harmBody(L, SENDIT_SELF);
          sfx('hurt');
        }
      } else if (id === 'backstab') {
        const bonus = (en.intent && en.intent.type === 'charge') ? 1.8 : 1.4;
        const raw = Math.round(rawPlayerDamage(L, bonus));
        log(`${L.name} slips behind ${en.name} and strikes for ${raw}.`);
        notifyHit(raw);
        hurtEnemyPart(en, 'torso', raw);
      } else if (id === 'steal') {
        doSteal(L, en);
      }
    });
    if (!en.alive) { const i = firstAliveIdx(); B.sel.enemy = i; B.sel.part = null; }
    UI.refresh(); await UI.sleep(60);
    return true;
  }

  function applyItemBattle(actor, id, target) {
    const it = ITEMS[id];
    const st = Game.state;
    if (!it || !(st.pack[id] > 0)) return;
    st.pack[id]--;
    if (st.pack[id] <= 0) delete st.pack[id];
    if (it.dmg) {
      log(`${actor.name} hurls the ${it.name} at ${target.name}.`);
      hurtEnemyPart(target, 'torso', it.dmg);
      return;
    }
    if (it.light) {
      st.torch = TORCH_STEPS;
      log(`${actor.name} lights a ${it.name}. The dark pulls back.`);
      return;
    }
    const m = target || actor;
    const msg = [];
    const hadAil = cureCovers(it, m);
    if (it.hunger) msg.push(`+${it.hunger} hunger`);
    const res = applyConsumable(m, it);
    if (it.hp) msg.push(`+${res.hp} health`);
    if (it.mind) msg.push(it.mind > 0 ? `+${res.mind} mind` : 'the whispers rush in');
    if (it.atkUp) msg.push(`+${it.atkUp} Attack`);
    if (it.cure) msg.push(hadAil ? 'wounds cleaned' : 'nothing to clean');
    log(`${actor.name} uses the ${it.name} on ${m.name}. ${msg.join(', ')}.`);
  }

  function tryFlee(L) {
    const legsLost = L.limbs && L.limbs.legs.lost;
    const p = legsLost ? 0.1 : 0.55;
    if (Math.random() < p) { log(`${L.name} breaks away and runs!`); return true; }
    log(`${L.name} tries to flee, but there is no way out.`);
    return false;
  }

  /* Dark urge: a Broken leader turns on a living follower. */
  async function darkUrge(L) {
    const fol = B.party.find(x => !x.isLeader && x.alive && !x.gone);
    if (!fol) return false;
    if (Math.random() >= 0.5) return false;
    log(`${L.name}'s eyes go black. The whispers point at ${fol.name}. ${L.name} turns on ${fol.name}!`);
    UI.refresh(); await UI.sleep(350);
    await attackAnim({ side: 'm', i: 0 }, { side: 'm', i: B.party.indexOf(fol) }, () => {
      const raw = rawPlayerDamage(L, 1.5);
      BattleScene.pulseMember(B.party.indexOf(fol));
      harmBody(fol, raw);
      if (fol.hp <= 0) {
        log(`${fol.name} falls under your hands. The dark has you now.`);
      } else {
        fol.gone = true;
        log(`${fol.name} backs away from you and leaves. The dark has you now.`);
      }
    });
    return true;
  }

  /* Returns true when the leader used their action. */
  async function leaderTurn(L) {
    if (!L.alive) return false;
    B.actor = 0;
    if (isBroken(L) && await darkUrge(L)) { B.actor = null; return false; }

    const ins = insanityOf(L);
    if (Math.random() < ins * (L.darkGift ? 0.10 : 0.35)) {
      log(`${L.name} freezes. The whispers are too loud to move.`);
      B.actor = null;
      UI.refresh(); await UI.sleep(350);
      return false;
    }

    while (true) {
      const act = await UI.chooseAction(getView());
      if (!act) continue;
      if (act.type === 'guard') {
        L.guard = true;
        log(`${L.name} braces for the enemy's blows.`);
        B.actor = null;
        UI.refresh(); await UI.sleep(220);
        return true;
      }
      if (act.type === 'flee') {
        const ok = tryFlee(L);
        B.actor = null;
        UI.refresh(); await UI.sleep(260);
        if (ok) { B.over = 'flee'; return false; }
        return true;
      }
      if (act.type === 'attack') {
        const t = await UI.chooseTarget(getView(), { parts: true, title: 'ATTACK' });
        if (!t) continue;
        const en = B.enemies[t.enemy];
        if (!en || !en.alive) continue;
        B.sel.enemy = idxOf(en); B.sel.part = null;
        await playerStrike(L, en, t.part);
        if (!en.alive) B.sel.enemy = firstAliveIdx();
        UI.refresh(); await UI.sleep(60);
        B.actor = null;
        return true;
      }
      if (act.type === 'skill') {
        const res = await useSkill(L, act.skill);
        if (res === 'again') continue;
        B.actor = null;
        return res;
      }
      if (act.type === 'item') {
        const it = ITEMS[act.id];
        if (!it || !(Game.state.pack[act.id] > 0)) continue;
        let target = null;
        if (it.dmg) {
          const t = await UI.chooseTarget(getView(), { parts: false, title: 'THROW' });
          if (!t) continue;
          target = B.enemies[t.enemy];
        } else if (it.atkUp || it.hp || it.mind || it.hunger || it.cure) {
          const a = await UI.chooseAlly(getView(), `Use ${it.name} on which ally?`);
          if (a == null) continue;
          target = B.party[a];
        }
        const threw = !!it.dmg;
        if (threw) await attackAnim({ side: 'm', i: 0 }, { side: 'e', i: idxOf(target) }, () => applyItemBattle(L, act.id, target));
        else applyItemBattle(L, act.id, target);
        if (target && !target.alive && target.entId) B.sel.enemy = firstAliveIdx();
        UI.refresh(); await UI.sleep(threw ? 60 : 280);
        B.actor = null;
        return true;
      }
    }
  }

  async function followerStrikes() {
    const chosen = B.enemies[B.sel.enemy];
    for (let i = 1; i < B.party.length; i++) {
      const f = B.party[i];
      if (!f.alive || f.gone || f.order !== 'strike') continue;
      const en = (chosen && chosen.alive) ? chosen : B.enemies.find(e => e.alive);
      if (!en) break;
      const hg = f.hunger <= 0 ? 0.5 : f.hunger <= 50 ? 0.75 : 1;
      const dmg = Math.max(1, Math.round(heroHit(f) * hg));
      await attackAnim({ side: 'm', i }, { side: 'e', i: idxOf(en) }, () => {
        log(`${f.name} strikes ${en.name} for ${dmg}.`);
        notifyHit(dmg);
        hurtEnemyPart(en, 'torso', dmg);
      });
      UI.refresh(); await UI.sleep(60);
      if (checkEnd()) return;
    }
  }

  /* ---------------------------------------------------------------- */
  /* The enemy's turn                                                   */
  /* ---------------------------------------------------------------- */
  async function releaseCharge(en, c) {
    const grab = c.kind === 'grab';
    const ei = idxOf(en);
    /* A guarded leader meets the charge head on: it breaks for a graze of 1. */
    if (B.party[0].alive && B.party[0].guard) {
      await attackAnim({ side: 'e', i: ei }, { side: 'm', i: 0 }, () => {
        log(`${B.party[0].name} stands firm! ${c.name} breaks on the guard and only grazes ${B.party[0].name}.`);
        hurtMember(B.party[0], 1, { attack: false, part: 'torso' });
      });
      sfx('guard');
      UI.refresh();
      return;
    }
    const m = pickAlly();
    if (!m) return;
    let right;
    if (B.luckyLeft > 0 && m.isLeader) {
      B.luckyLeft--;
      right = true;
      log(`${m.name}'s lucky coin turns up true.`);
    } else {
      const p = coinChance();
      right = await UI.coinFlip(`${en.name}: ${c.name}! Call the Coin of Judgement.`, `A right call is ${Math.round(p * 100)}% likely.`);
    }
    if (right) {
      log(`${m.name} calls it right and ${grab ? 'twists free' : 'rolls clear'}!`);
      sfx('coin_win');
      UI.refresh();
      return;
    }
    sfx('coin_lose');
    await attackAnim({ side: 'e', i: ei }, { side: 'm', i: B.party.indexOf(m) }, () => {
      if (grab) {
        const dmg = Math.round(m.maxHp * c.crit);
        log(`${m.name}'s call is wrong. ${c.name} crushes ${m.name}!`);
        harmBody(m, dmg);
      } else {
        const dmg = Math.max(1, Math.round(en.atk * c.mult) - (m.def || 0));
        log(`${m.name}'s call is wrong. ${c.name} lands full on ${m.name}!`);
        hurtMember(m, dmg, { attack: false, part: 'torso' });
      }
      if (m.alive && c.bleed && Math.random() < c.bleed) {
        m.bleed = Math.max(m.bleed || 0, 3);
        log(`${m.name} is bleeding!`);
      }
    });
    UI.refresh();
  }

  /* A foe with exactly one arm (or front leg) left hits softer with arm moves. */
  function moveMult(en, m) {
    const oneArm = (en.armL <= 0) !== (en.armR <= 0);
    return oneArm && !m.noArms ? m.mult * 0.8 : m.mult;
  }

  async function doMove(en, m) {
    const ei = idxOf(en);
    if (m.kind === 'heal') {
      en.torso = Math.min(en.torsoMax, en.torso + m.heal);
      log(m.text.replace('{E}', en.name));
      BattleScene.pulseEnemy(ei, 'torso');
      UI.refresh(); await UI.sleep(240);
      return;
    }
    if (m.kind === 'mind') {
      log(m.text.replace('{E}', en.name));
      for (const t of living()) {
        /* A guarding leader shrugs off half the mind damage. */
        t.mind = Math.max(0, t.mind - (m.mind || 0) * (t.isLeader ? 1 : 0.7) * (t.guard ? 0.5 : 1));
        if (m.poison && Math.random() < m.poison && !t.poison) { t.poison = 4; log(`${t.name} is poisoned.`); }
      }
      const lead = living()[0];
      log(`The party loses ${fmt((m.mind || 0) * (lead && lead.guard ? 0.5 : 1))} mind.`);
      UI.refresh(); await UI.sleep(240);
      return;
    }
    if (m.kind === 'aoe') {
      const first = living()[0];
      if (!first) return;
      await attackAnim({ side: 'e', i: ei }, { side: 'm', i: B.party.indexOf(first) }, () => {
        log(m.text.replace('{E}', en.name));
        const mult = moveMult(en, m);
        for (const t of living()) {
          const raw = Math.max(1, Math.round(en.atk * mult) - (t.def || 0));
          hurtMember(t, raw, { attack: true, part: 'torso' });
          if (m.mind) t.mind = Math.max(0, t.mind - m.mind * (t.guard ? 0.5 : 1));
        }
      });
      return;
    }
    /* single hit */
    const t = pickAlly();
    if (!t) return;
    await attackAnim({ side: 'e', i: ei }, { side: 'm', i: B.party.indexOf(t) }, () => {
      log(m.text.replace('{E}', en.name).replace('{T}', t.name));
      const raw = Math.max(1, Math.round(en.atk * moveMult(en, m)) - (t.def || 0));
      let part = 'torso';
      if (m.woundArm && !t.guard && Math.random() < m.woundArm && t.isLeader && t.limbs) {
        const arms = ['armL', 'armR'].filter(p => !t.limbs[p].lost);
        if (arms.length) part = arms[Math.floor(Math.random() * arms.length)];
      }
      if (part === 'torso' && m.woundLeg && !t.guard && Math.random() < m.woundLeg && t.isLeader && t.limbs && !t.limbs.legs.lost) {
        part = 'legs';
      }
      hurtMember(t, raw, { attack: true, part });
      if (m.mind && t.alive) t.mind = Math.max(0, t.mind - m.mind * (t.guard ? 0.5 : 1));
      if (t.alive) {
        if (m.bleed && Math.random() < m.bleed && !t.bleed) { t.bleed = 3; log(`${t.name} is bleeding.`); }
        if (m.poison && Math.random() < m.poison && !t.poison) { t.poison = 4; log(`${t.name} is poisoned.`); }
      }
    });
  }

  async function enemyPhase() {
    for (const en of B.enemies) {
      if (!en.alive || B.over) continue;
      if (!B.party[0].alive) return;
      if (en.stun > 0) {
        en.stun--;
        log(`${en.name} is stunned and loses its turn.`);
        UI.refresh(); await UI.sleep(240);
        continue;
      }
      /* A hound with both front legs gone tries to crawl away. Without hind legs it cannot. */
      if (en.kind === 'beast' && en.armL <= 0 && en.armR <= 0 && en.legs > 0 && Math.random() < 0.35) {
        en.fled = true; en.alive = false; en.intent = null; en.charging = false;
        log(`${en.name} drags itself away into the dark.`);
        UI.refresh(); await UI.sleep(300);
        continue;
      }
      if (!en.intent) planNext(en);
      const intent = en.intent;
      if (intent.type === 'charge') {
        const c = intent.charge;
        if ((c.kind === 'grab' && en.armL <= 0 && en.armR <= 0) || (c.kind === 'lunge' && en.legs <= 0)) {
          en.intent = null; en.charging = false;
          log(`${en.name} can no longer use ${c.name}. The charge breaks.`);
          planNext(en);
          UI.refresh(); await UI.sleep(240);
          continue;
        }
        if (intent.left > 1) {
          intent.left--;
          log(`${en.name} is gathering power for ${c.name}. ${intent.left} turn${intent.left > 1 ? 's' : ''} left.`);
          UI.refresh(); await UI.sleep(260);
          continue;
        }
        log(`${en.name} unleashes ${c.name}!`);
        B.sel.enemy = idxOf(en); B.sel.part = null;
        UI.refresh(); await UI.sleep(320);
        en.charging = false; en.intent = null;
        await releaseCharge(en, c);
        if (checkEnd()) return;
        if (en.alive) planNext(en);
        UI.refresh(); await UI.sleep(240);
        continue;
      }
      await doMove(en, intent.move);
      UI.refresh(); await UI.sleep(80);
      if (checkEnd()) return;
      if (en.alive) { planNext(en); UI.refresh(); }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Round start and end                                                */
  /* ---------------------------------------------------------------- */
  function startOfRound() {
    log(`— Round ${B.round} —`);
    const L = B.party[0];
    for (const k in L.cd) if (L.cd[k] > 0) L.cd[k]--;
    for (const m of B.party) m.guard = false;
    B.bulwark = false;
    for (const m of B.party) {
      if (!m.alive || m.gone) continue;
      if (m.bleed > 0) {
        m.bleed--;
        log(`${m.name} is bleeding.`);
        harmBody(m, 3);
        if (!B.party[0].alive) return;
      }
      if (m.alive && m.poison > 0) {
        m.poison--;
        log(`${m.name} suffers from poison.`);
        harmBody(m, 4);
        if (!B.party[0].alive) return;
      }
      /* Fever climbs every round. At FEVER_MAX the hero dies. */
      if (m.alive && m.fever > 0) {
        m.fever++;
        log(`${m.name} burns with fever (${m.fever}/${FEVER_MAX}).`);
        if (m.fever >= FEVER_MAX) {
          m.fever = FEVER_MAX;
          log(`${m.name} is taken by the fever.`);
          m.hp = 0; m.alive = false;
          if (m.isLeader) { B.feverDeath = true; return; }
        } else {
          harmBody(m, 2);
          if (!B.party[0].alive) return;
        }
      }
    }
    for (const en of B.enemies) {
      if (en.alive && (!en.intent || en.intent.type !== 'charge') && en.chargeCd > 0) en.chargeCd--;
    }
  }

  function endOfRound() {
    for (let i = 1; i < B.party.length; i++) {
      const f = B.party[i];
      if (!f.alive || f.gone || f.order !== 'torch') continue;
      for (const m of living()) m.mind = Math.min(m.maxMind, m.mind + 3);
      log(`${f.name} holds the torch high. The party steadies (+3 mind).`);
    }
  }

  function checkEnd() {
    if (B.over) return B.over;
    if (!B.party[0].alive) { B.over = 'lose'; return 'lose'; }
    if (B.enemies.every(e => !e.alive)) { B.over = 'win'; return 'win'; }
    return null;
  }

  /* ---------------------------------------------------------------- */
  /* Public                                                             */
  /* ---------------------------------------------------------------- */
  async function run(ents) {
    const state = Game.state;
    B = {
      enemies: ents.map(createEnemy),
      party: state.party,
      round: 1, log: [], sel: { enemy: 0, part: null }, selAlly: null, actor: 0,
      luckyLeft: 0, bulwark: false, over: null, feverDeath: false,
    };
    B.luckyLeft = B.party[0].passive === 'lucky' ? 1 : 0;
    BattleScene.reset();
    for (const m of B.party) {
      m.guard = false;
      m.cd = {};
      m.once = {};
    }
    log('— Round 1 —');
    for (const en of B.enemies) {
      if (en.def.intro) log(en.def.intro);
      const w = en.gear.weapon;
      log(w ? `${en.name} stands in your way. It wields ${w.wields}.` : `${en.name} stands in your way.`);
      planNext(en);
    }
    UI.refresh();
    await UI.sleep(350);

    while (!B.over) {
      await leaderTurn(B.party[0]);
      if (checkEnd()) break;
      await followerStrikes();
      if (checkEnd()) break;
      await enemyPhase();
      if (checkEnd()) break;
      endOfRound();
      if (checkEnd()) break;
      B.round++;
      startOfRound();
      if (checkEnd()) break;
      UI.refresh();
      await UI.sleep(100);
    }

    const outcome = B.over || 'lose';
    const aliveFoe = B.enemies.find(e => e.alive);
    const bossFight = B.enemies.some(e => e.def.boss);
    const feverLost = outcome === 'lose' && !!B.feverDeath;
    lastBattle = {
      outcome, round: feverLost ? 0 : B.round,
      enemy: feverLost ? 'Fever' : (aliveFoe ? aliveFoe.name : ''),
      boss: bossFight,
    };
    if (outcome === 'win') { sfx('win'); }
    else if (outcome === 'lose') { sfx('defeat'); }
    const res = {
      outcome,
      kills: B.enemies.filter(e => !e.alive).map(e => ({ entId: e.entId, key: e.key, boss: !!e.def.boss, fled: !!e.fled, loot: e.fled ? [] : e.gear.loot.slice() })),
    };
    B = null;
    return res;
  }

  function intentLabel(e) {
    if (!e.alive) return '';
    if (e.stun > 0) return 'STUNNED — skips its turn';
    const it = e.intent;
    if (!it) return '';
    if (it.type === 'charge') {
      return `GATHERING: ${it.charge.name} in ${it.left} turn${it.left > 1 ? 's' : ''}!`;
    }
    /* Name only: learn what each move does by watching the fight. Charge countdowns and stun states stay exact. */
    return it.move.name;
  }

  function getView() {
    if (!B) return null;
    return {
      round: B.round,
      log: B.log.slice(-24),
      sel: { enemy: B.sel.enemy, part: B.sel.part },
      selAlly: B.selAlly,
      actor: B.actor,
      enemies: B.enemies.map((e, i) => {
        const w = e.gear.weapon;
        return {
          i, name: e.name, kind: e.kind, pal: e.def.palette, boss: !!e.def.boss,
          scale: e.def.scale || 1, undead: !!e.def.undead, skeleton: !!e.def.skeleton,
          weapon: w ? w.type : null,
          wields: w ? w.wields : '',
          armored: !!e.gear.armored,
          parts: { torso: e.torso, head: e.head, armL: e.armL, armR: e.armR, legs: e.legs },
          max: { torso: e.torsoMax, head: e.headMax, armL: e.armLMax, armR: e.armRMax, legs: e.legsMax },
          names: partNames(e),
          alive: e.alive, stun: e.stun, enraged: e.enraged,
          charging: e.intent && e.intent.type === 'charge' ? e.intent.left : 0,
          chargeTurnsTotal: e.charge ? e.charge.turns : 3,
          intentText: intentLabel(e),
          intentKind: !e.intent ? '' : e.intent.type === 'charge' ? 'charge' : e.intent.move.kind,
          sel: B.sel.enemy === i,
        };
      }),
      party: B.party.map((m, i) => ({
        i, name: m.name, cls: m.cls || '', color: m.color, isLeader: !!m.isLeader,
        alive: !!(m.alive && !m.gone), hp: m.hp, maxHp: m.maxHp, mind: m.mind, maxMind: m.maxMind,
        limbs: m.limbs || null, guard: !!m.guard,
        order: m.order || null, bleed: m.bleed || 0, poison: m.poison || 0, fever: m.fever || 0, darkGift: !!m.darkGift,
      })),
    };
  }

  function setSel(sel) {
    if (!B) return;
    if (sel) B.sel = { enemy: sel.enemy || 0, part: sel.part || null };
    if (!B.enemies[B.sel.enemy] || !B.enemies[B.sel.enemy].alive) {
      B.sel.enemy = firstAliveIdx();
      B.sel.part = null;
    }
    UI.refresh();
  }
  function setSelAlly(i) { if (B) { B.selAlly = i; UI.refresh(); } }

  return { run, getView, setSel, setSelAlly, note, coinChance, releaseGear, get lastBattle() { return lastBattle; } };
})();
