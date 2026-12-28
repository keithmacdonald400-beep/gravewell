'use strict';
/* GRAVEWELL — game data. All text, names and numbers are original. */

/* ---------------------------------------------------------------- */
/* Pacing constants                                                   */
/* ---------------------------------------------------------------- */
const TORCH_STEPS = 150;      // steps a lit torch burns
const HUNGER_EVERY = 8;       // steps between hunger loss
const STARVE_EVERY = 4;       // steps between health loss while starving
const DARK_STEP = 6;          // steps in darkness between mind loss
const TORCH_LIGHT = 7.4;      // light radius in tiles while a torch burns
const DARK_LIGHT = 3.2;       // light radius in tiles without a torch
const GIFT_LIGHT = 4.6;       // light radius in tiles with the Dark Gift
const BRAZIER_LIGHT = 4.6;    // light radius of a brazier or altar in tiles
const LIMB_ARM = 24;          // limb health of a hero's arm
const LIMB_LEG = 28;          // limb health of a hero's legs
const BROKEN_AT = 0.95;       // insanity at which a hero is Broken
const REROLL_COST = 1;        // coins for one reroll of a search die

/* Foe awareness. Distances are in tiles (the larger of the row and column gap). */
const FOE_SIGHT = 6;          // a foe sees the hero up to this many tiles ahead, in a 90-degree cone in front of it
const FOE_SENSE = 2;          // a foe senses the hero this many tiles away, from any side
const FOE_TURN_MS = 500;      // ms a foe needs to turn around toward a hero it sensed behind its back
const FOE_ALERT_MS = 70;      // ms a foe waits after it sees the hero, or finishes turning, before it hunts
const FOE_BOSS_WAKE_MS = 160; // ms a boss waits after it notices the hero before it strikes
const FOE_CHASE_MS = 340;     // ms to walk one tile while hunting the hero
const FOE_DIRS = [[0, -1], [0, 1], [-1, 0], [1, 0]];   // facing order: up, down, left, right

/* Fever: a wound that festers. One fight round and one tick every FEVER_STEPS map steps. */
const FEVER_MAX = 8;             // fever level that kills a hero
const FEVER_STEPS = 12;          // map steps between fever ticks
const FEVER_BLEED_CHANCE = 0.5;  // chance a hero still bleeding or poisoned when a fight ends starts a fever
const FEVER_LIMB_CHANCE = 0.75;  // chance a hero with a severed limb when a fight ends starts a fever

/* The Juicer. */
const SENDIT_MULT = 2.2;         // Send It damage on heads
const SENDIT_SELF = 4;           // damage the Juicer takes on tails
const POPOFF_HEAL = 10;          // Pop Off party heal
const POPOFF_MIND = 6;           // Pop Off party mind

/* Marriage of Flesh at the blood circle. */
const WEDDING_HP = 8;            // max health gained from a blood wedding

/* Scarce encounters. Each list gives the chance per floor, starting at Floor I. */
const MERCHANT_SPAWN = [0.25, 0.4, 0.55];   // a peddler waits on some floors, more often deeper down
const FOLLOWER_SPAWN = [0.45, 0.4, 0.55];    // a captive waits on Floors I and II; Floor III may still hold the one who never joined
const CIRCLE_SPAWN = [0.35, 0.3, 0.3];      // a blood circle lies in wait on very few floors
const RUSTED_DROP_CHANCE = 0.3;             // chance a humanoid foe drops its weapon
const RUSTED_ARMOR_CHANCE = 0.2;            // chance an armored foe drops a rusted armor piece
const BOSS_ARMOR_CHANCE = 0.5;              // bosses always drop their weapon and may drop one armor piece
const SELL_PRICE = 1;                       // coins the merchant pays for one piece of rusted gear

/* ---------------------------------------------------------------- */
/* Shared status helpers                                              */
/* ---------------------------------------------------------------- */

/* Insanity: 0 = calm, 1 = full insanity (Mind is empty). */
function insanityOf(m) {
  return m.maxMind ? Math.max(0, Math.min(1, 1 - Math.max(0, m.mind) / m.maxMind)) : 0;
}
function isBroken(m) { return insanityOf(m) >= BROKEN_AT; }
function insanityTag(m) {
  const i = insanityOf(m);
  if (i >= 0.95) return '<span class="tag stun">Broken</span>';
  if (i >= 0.75) return '<span class="tag stun">Unraveling</span>';
  if (i >= 0.5) return '<span class="tag stun">Shaken</span>';
  if (i >= 0.25) return '<span class="tag">Uneasy</span>';
  return '';
}
function hungerTag(m) {
  if (m.hunger <= 0) return '<span class="tag stun">Starving</span>';
  if (m.hunger <= 25) return '<span class="tag">Very hungry</span>';
  if (m.hunger <= 50) return '<span class="tag">Hungry</span>';
  return '';
}
function armorTags(m) {
  const out = [];
  for (const slot of ['arm', 'legs']) {
    const a = m.armor && m.armor[slot];
    if (a) out.push(`<span class="tag">${ITEMS[a.id].name} ${a.dur}/${a.max}</span>`);
  }
  return out;
}

/* A hero's hit damage before battle penalties: weapon damage plus Attack (boons, whetstone), never below 1.
   The HUD, the pack Equip flow and combat all read this one rule. */
function heroHit(m, w) { return Math.max(1, (w || m.weapon).dmg + (m.atk || 0)); }

/* Apply a consumable's effect to one hero. Returns the health and mind gained, for the log text. */
function applyConsumable(m, it) {
  if (it.hunger) m.hunger = Math.min(100, m.hunger + it.hunger);
  let hp = 0, mind = 0;
  if (it.hp) { const b = m.hp; m.hp = Math.min(m.maxHp, m.hp + it.hp); hp = Math.round(m.hp - b); }
  if (it.mind) { const b = m.mind; m.mind = Math.max(0, Math.min(m.maxMind, m.mind + it.mind)); mind = Math.round(m.mind - b); }
  if (it.atkUp) m.atk += it.atkUp;
  if (it.cure) {
    if (it.cure.includes('bleed')) m.bleed = 0;
    if (it.cure.includes('poison')) m.poison = 0;
    if (it.cure.includes('fever')) { m.fever = 0; m.feverClock = 0; }
  }
  return { hp, mind };
}

/* True when a consumable's cure list matches an ailment the hero actually has. */
function cureCovers(it, m) {
  if (!it || !it.cure || !m) return false;
  return (it.cure.includes('bleed') && m.bleed > 0) || (it.cure.includes('poison') && m.poison > 0) || (it.cure.includes('fever') && m.fever > 0);
}

/* ---------------------------------------------------------------- */
/* Text                                                               */
/* ---------------------------------------------------------------- */

const INTRO_TEXT = [
  'The city of Halvren threw its debtors, its killers and its unwanted into the Gravewell. No one was meant to climb out.',
  'You are not here by sentence. You came for the Ember below — the fire the old kings sealed at the bottom of the shaft.',
  'Three floors lie between you and the Ember. The dark is the first enemy. It eats at your mind, one small step at a time.',
  'The well keeps what it takes.',
];

const CLASSES = {
  sellsword: {
    id: 'sellsword', name: 'The Sellsword', hero: 'Kael', role: 'Blade for hire', color: '#b25a3c',
    hp: 55, mind: 80, atk: 5, def: 5, weapon: { name: 'Notched Blade', dmg: 5 },
    blurb: 'A scarred blade who sold his sword to the wrong lord. Strong arms, steady nerves.',
    skills: ['cleave', 'rally'],
  },
  warden: {
    id: 'warden', name: 'The Warden', hero: 'Bram', role: 'Disgraced jailer', color: '#8095ad',
    hp: 65, mind: 90, atk: 5, def: 8, weapon: { name: "Jailer's Mace", dmg: 5 },
    blurb: 'He kept the keys of the Gravewell once. The keys did not keep him.',
    skills: ['bulwark', 'crush'],
  },
  augur: {
    id: 'augur', name: 'The Augur', hero: 'Ysolde', role: 'Blind seer', color: '#9c8bb4',
    hp: 45, mind: 115, atk: 5, def: 3, weapon: { name: 'Cinder Staff', dmg: 5 },
    blurb: 'She reads the future in embers. The embers told her to come down.',
    skills: ['bloodrite', 'smite'], passive: 'sight',
  },
  cutpurse: {
    id: 'cutpurse', name: 'The Cutpurse', hero: 'Wren', role: 'Lucky thief', color: '#b39a5e',
    hp: 46, mind: 100, atk: 5, def: 4, weapon: { name: 'Quick Knives', dmg: 5 },
    blurb: 'Quick hands, quicker mouth. Her coin lands how she wants it. Usually.',
    skills: ['backstab', 'steal'], passive: 'lucky',
  },
  juicer: {
    id: 'juicer', name: 'The Juicer', hero: 'Kaz', role: 'Pit showman', color: '#bf5f86',
    hp: 52, mind: 95, atk: 5, def: 4, weapon: { name: "Ringer's Maul", dmg: 5 },
    blurb: 'He fought for coin in the pits under Halvren and never once fought quiet. The crowd is still out there somewhere, listening.',
    skills: ['sendit', 'popoff'], passive: 'showman',
  },
};

const PASSIVES = {
  lucky: ['Lucky Coin', 'Once per battle, her coin wins one coin call for certain.'],
  sight: ['Ember Sight', 'Her blows gain damage as her mind falls: up to +40% at full insanity.'],
  showman: ['Showman', 'A pit fighter with a hungry crowd. He has no passive.'],
};

/* Skills. cd = cooldown in rounds after use. once = once per battle. */
const SKILLS = {
  cleave:     { name: 'Cleave',      cd: 2, desc: 'Strike the torso and one arm of a foe. 90% damage to each.' },
  rally:      { name: 'Rally',       cd: 0, once: true, desc: 'Shake off pain. Heal 25% of your health. Once per battle.' },
  bulwark:    { name: 'Bulwark',     cd: 3, desc: 'Brace the whole party. Ordinary blows in the next enemy phase do 40% less damage. Charged attacks are not softened.' },
  crush:      { name: 'Crush',       cd: 2, desc: 'A heavy blow to the torso. 150% damage. May stun and break a charge.' },
  bloodrite:  { name: 'Blood Rite',  cd: 3, desc: 'Pay 4 health. Heal the party for 10 and restore 8 mind.' },
  smite:      { name: 'Smite',       cd: 2, desc: 'Holy strike on the torso. 120% damage. May stun and break a charge.' },
  backstab:   { name: 'Backstab',    cd: 2, desc: '140% damage to the torso. 180% against foes building a charge.' },
  steal:      { name: 'Steal',       cd: 2, desc: 'Try to snatch an item from a foe. If it has nothing, a single coin. No damage.' },
  sendit:     { name: 'Send It',     cd: 1, desc: 'Call a coin. Heads: 220% damage to the torso. Tails: the blow goes wide and you hurt yourself for 4.' },
  popoff:     { name: 'Pop Off',     cd: 0, once: true, desc: 'Play to the crowd. Every living hero heals 10 health and gains 6 mind. Once per battle.' },
};

/* Consumables. light: lights a torch. dmg: thrown at a foe in battle.
 * rarity (1 common, 2 uncommon, 3 rare) sets the size of a god's blessing. */
const ITEMS = {
  meat:        { name: 'Dried Meat',        desc: 'Hunger +35.', hunger: 35, rarity: 1 },
  bread:       { name: 'Stale Bread',       desc: 'Hunger +20.', hunger: 20, rarity: 1 },
  poultice:    { name: 'Herb Poultice',     desc: 'Heal 18 health.', hp: 18, rarity: 2 },
  bandage:     { name: 'Clean Bandage',     desc: 'Heal 8 health. Stop bleeding. Treat fever.', hp: 8, cure: ['bleed', 'fever'], rarity: 1 },
  laudanum:    { name: 'Laudanum',          desc: 'Restore 28 mind.', mind: 28, rarity: 2 },
  flask:       { name: 'Ember Flask',       desc: 'Throw at a foe. 26 damage to the torso.', dmg: 26, rarity: 2 },
  torch:       { name: 'Pitch Torch',       desc: 'Light it: 150 steps of light to hold back the dark.', light: true, rarity: 1 },
  key:         { name: 'Cell Key',          desc: 'Opens the cell of Mara the Apostate.', key: true, rarity: 0 },
  cloth:       { name: 'Cloth Fragment',    desc: 'Crafting stuff. Soaks up a fungus brew.', mat: true, rarity: 1 },
  fungus_red:  { name: 'Redcap Fungus',     desc: 'Crafting stuff. A red cave mushroom.', mat: true, rarity: 1 },
  fungus_blue: { name: 'Bluecap Fungus',    desc: 'Crafting stuff. A blue cave mushroom.', mat: true, rarity: 1 },
  fungus_pale: { name: 'Palecap Fungus',    desc: 'Crafting stuff. A pale cave mushroom.', mat: true, rarity: 1 },
  fungus_mad:  { name: 'Madcap Fungus',     desc: 'Crafting stuff. A black-spotted mushroom that hums.', mat: true, rarity: 1 },
  healpot:     { name: 'Healing Draught',   desc: 'Heal 26 health.', hp: 26, rarity: 3 },
  antidote:    { name: 'Antidote',          desc: 'Cure poison, bleeding and fever. Heal 8 health.', hp: 8, cure: ['bleed', 'poison', 'fever'], rarity: 2 },
  mindpot:     { name: 'Mind Tonic',        desc: 'Restore 40 mind.', mind: 40, rarity: 3 },
  madpotion:   { name: 'Whisper Draught',   desc: 'An insanity potion. The drinker loses 45 mind. Low mind has its rewards.', mind: -45, rarity: 2 },
  whet:        { name: 'Whetstone Shard',   desc: 'Grind a blade. +2 Attack for the rest of the run.', atkUp: 2, rarity: 3 },
  /* Rusted gear: carried by humanoid foes. Poor for the leader, better than bare hands for a follower. */
  rusted_sword:    { name: 'Rusted Arming Sword', desc: 'Rusted sword and battered shield. 3 damage. Poor gear: a filler for an unarmed follower.', dmg: 3, weapon: true, rusted: true, rarity: 1 },
  rusted_spear:    { name: 'Rusted Spear',        desc: 'Rusted spear. 3 damage. Poor gear: a filler for an unarmed follower.', dmg: 3, weapon: true, rusted: true, rarity: 1 },
  rusted_claymore: { name: 'Rusted Claymore',     desc: 'Rusted two-handed sword. 4 damage. Poor gear: a filler for an unarmed follower.', dmg: 4, weapon: true, rusted: true, rarity: 1 },
  rusted_axe:      { name: 'Rusted Battle Axe',   desc: 'Rusted two-handed axe. 4 damage. Poor gear: a filler for an unarmed follower.', dmg: 4, weapon: true, rusted: true, rarity: 1 },
  rusted_handaxes: { name: 'Rusted Hand Axes',    desc: 'A pair of rusted hand axes. 3 damage. Poor gear: a filler for an unarmed follower.', dmg: 3, weapon: true, rusted: true, rarity: 1 },
  rusted_vambraces:{ name: 'Rusted Vambraces',    desc: 'Arm armor. 8 durability. Barely softens blows to the arms. The merchant buys rusted gear for 1 coin.', armor: 'arm', dur: 8, absorb: 0.1, rusted: true, rarity: 1 },
  rusted_greaves:  { name: 'Rusted Greaves',      desc: 'Leg armor. 9 durability. Barely softens blows to the legs. The merchant buys rusted gear for 1 coin.', armor: 'legs', dur: 9, absorb: 0.1, rusted: true, rarity: 1 },
  /* Better weapons. weapon: true marks an item you can equip; a class's starting blade never sits in the pack. */
  blade2:      { name: 'Honed Blade',       desc: 'Level 2 weapon (8 damage). Equip to replace your weapon.', weapon: true, dmg: 8, rarity: 2 },
  blade3:      { name: 'Graveforged Blade', desc: 'Level 3 weapon (12 damage). Equip to replace your weapon.', weapon: true, dmg: 12, rarity: 3 },
  /* Armor for the limbs. dur = durability points. Each blow on the covered limb spends points. */
  bracers:  { name: 'Leather Bracers',  desc: 'Arm armor. 22 durability. Softens blows to the arms.', armor: 'arm', dur: 22, absorb: 0.25, rarity: 1 },
  vambrace: { name: 'Iron Vambraces',   desc: 'Arm armor. 36 durability. Hardens the arms against blows.', armor: 'arm', dur: 36, absorb: 0.35, rarity: 2 },
  legwraps: { name: 'Leather Legwraps', desc: 'Leg armor. 24 durability. Softens blows to the legs.', armor: 'legs', dur: 24, absorb: 0.25, rarity: 1 },
  greaves:  { name: 'Iron Greaves',     desc: 'Leg armor. 38 durability. Hardens the legs against blows.', armor: 'legs', dur: 38, absorb: 0.35, rarity: 2 },
  /* Rare lore items: each one comes from one named boss and from nowhere else. */
  jailer_hook:    { name: "Gatekeeper's Hook",      desc: 'Weapon (9 damage). The iron hook the Gatekeeper swept from behind its gate. It has pulled prisoners off that stair for a hundred years.', weapon: true, dmg: 9, rarity: 3 },
  confessor_nail: { name: "Confessor's Nail",       desc: 'Weapon (10 damage). A long iron nail from the confessional grille of the Gaol. The Ossuary Confessor drove one into every sin he heard.', weapon: true, dmg: 10, rarity: 3 },
  clapper:        { name: 'The Clapper of the Deep', desc: 'Weapon (11 damage). The bronze clapper of the cloister bell, green with water. It still rings, softly, when it strikes.', weapon: true, dmg: 11, rarity: 3 },
  matron_rosary:  { name: "Choir Matron's Rosary",  desc: 'Restore 55 mind. A string of small teeth on a thread of altar cloth. Every mouth on her veil was once a voice in her choir.', mind: 55, rarity: 3 },
  emberheart:     { name: 'Emberheart',             desc: 'Weapon (14 damage). A coal that never cools, set in an iron cage. It beats in time with the fire under the Ember Sanctum.', weapon: true, dmg: 14, rarity: 3 },
};

/* Rusted weapons carried by humanoid foes. Each foe rolls one once and keeps it while it lives.
 * The weapon does not change the foe's damage; it shows what the foe holds and what it can drop. */
const RUSTED_WEAPONS = [
  { type: 'sword_shield', wields: 'a rusted arming sword and shield', drop: 'rusted_sword' },
  { type: 'spear',        wields: 'a rusted spear',                 drop: 'rusted_spear' },
  { type: 'claymore',     wields: 'a rusted claymore',              drop: 'rusted_claymore' },
  { type: 'battle_axe',   wields: 'a rusted battle axe',            drop: 'rusted_axe' },
  { type: 'dual_axes',    wields: 'a pair of rusted hand axes',     drop: 'rusted_handaxes' },
];

/* Recipes: one fungus + one Cloth Fragment makes a brew. */
const RECIPES = [
  { out: 'healpot',   need: { fungus_red: 1, cloth: 1 },  note: 'Redcap Fungus + Cloth Fragment. Heals 26 health.' },
  { out: 'antidote',  need: { fungus_blue: 1, cloth: 1 }, note: 'Bluecap Fungus + Cloth Fragment. Cures poison and bleeding.' },
  { out: 'mindpot',   need: { fungus_pale: 1, cloth: 1 }, note: 'Palecap Fungus + Cloth Fragment. Restores 40 mind.' },
  { out: 'madpotion', need: { fungus_mad: 1, cloth: 1 },  note: 'Madcap Fungus + Cloth Fragment. Drives the drinker insane (Mind -45).' },
];

/* Search tables for crates, barrels, weapon racks and armor racks.
 * Each search rolls one six-sided die:
 *   1-2 nothing, 3-4 one common item, 5 one uncommon + one common,
 *   6 one rare item + 1-2 coins. Coins are never just lying about. */
const SEARCH = {
  crate: {
    title: 'A wooden crate',
    common: ['bread', 'bandage', 'cloth', 'fungus_red', 'fungus_pale', 'meat'],
    uncommon: ['poultice', 'fungus_blue', 'fungus_mad', 'antidote'],
    rare: ['healpot', 'mindpot', 'antidote'],
    coins: [1, 2],
  },
  barrel: {
    title: 'A dust-covered barrel',
    common: ['bread', 'meat', 'torch', 'cloth', 'fungus_pale'],
    uncommon: ['poultice', 'fungus_blue', 'fungus_red', 'flask'],
    rare: ['madpotion', 'mindpot', 'healpot'],
    coins: [1, 2],
  },
  weapon_rack: {
    title: 'A weapon rack',
    common: ['torch', 'cloth'],
    uncommon: ['blade2', 'flask', 'torch'],
    rare: ['blade3', 'blade2', 'whet'],
    coins: [1, 2],
  },
  armor_rack: {
    title: 'An armor rack',
    common: ['bracers', 'legwraps'],
    uncommon: ['vambrace', 'greaves'],
    rare: ['vambrace', 'greaves'],
    coins: [1, 2],
  },
};

/* Relics: permanent party upgrades found in one chest per floor. */
const RELICS = {
  0: { name: "Warden's Whetstone", desc: 'All party: +3 Attack.', apply(m) { m.atk += 3; } },
  1: { name: 'Ironroot Tonic', desc: 'All party: +14 max health. Heal 14.', apply(m) { m.maxHp += 14; m.hp = Math.min(m.maxHp, m.hp + 14); } },
  2: { name: 'Bee-wax Candle', desc: 'All party: +12 max mind. Restore 12 mind.', apply(m) { m.maxMind += 12; m.mind = Math.min(m.maxMind, m.mind + 12); } },
};

/* Recruitable allies. They start unarmed; their STRIKE does only 1 damage until they get a weapon. */
const RECRUITS = {
  mara: {
    name: 'Mara', cls: 'Apostate', color: '#c8c1ad',
    maxHp: 78, maxMind: 105, atk: 0, def: 3, weapon: { name: 'Bare Hands', dmg: 1 },
  },
  grenn: {
    name: 'Old Grenn', cls: 'Gravedigger', color: '#99927f',
    maxHp: 120, maxMind: 85, atk: 0, def: 6, weapon: { name: 'Bare Hands', dmg: 1 },
  },
};

/* Gods of the statues. An offered item gives a blessing sized by its rarity (1-3). */
const GODS = {
  vharn: {
    name: 'Vharn, the Ember King', title: 'God of war',
    greet: 'A crowned figure of stone leans on a broken sword. Its bowl waits for steel or sweat.',
    gift: t => `Vharn accepts the offering. All heroes gain +${t} Attack.`,
    apply: (m, t) => { m.atk += t; },
  },
  ilm: {
    name: 'Ilm, the Ashen Mother', title: 'Goddess of endurance',
    greet: 'A hooded mother of stone cradles an empty bowl. She asks for what keeps a body whole.',
    gift: t => `Ilm accepts the offering. All heroes gain +${t * 6} max health.`,
    apply: (m, t) => { const h = t * 6; m.maxHp += h; m.hp = Math.min(m.maxHp, m.hp + h); },
  },
  sethis: {
    name: 'Sethis, the Whisper', title: 'God of secrets',
    greet: 'A faceless stone turns its ear to the dark. Its bowl is black with old smoke.',
    gift: t => `Sethis accepts the offering. All heroes gain +${t * 6} max mind.`,
    apply: (m, t) => { const h = t * 6; m.maxMind += h; m.mind = Math.min(m.maxMind, m.mind + h); },
  },
};

/* Ghorr, the Mouth in the Well: the dark god of the blood circles. The stone gods do not name him. */
const GHORR = {
  name: 'Ghorr', title: 'The Mouth in the Well',
  greet: 'A ring of old blood and carved signs sinks into the stone. The air above it is cold. Something below is listening: Ghorr, the Mouth in the Well.',
  sacLine: {
    mara: 'steps into the ring and begins a prayer. It stops halfway. Ghorr drinks the prayer and the blood together.',
    grenn: 'looks at the ring, then at you, and steps in without a word. The grooves drink deep.',
  },
};

/* Coin offerings at an Ember Altar. */
const ALTAR_OFFERS = [
  { id: 'torch', cost: 2, label: 'Offer 2 coins: light a fresh torch', note: 'Your torch is lit for 150 steps.' },
  { id: 'heal',  cost: 2, label: 'Offer 2 coins: warmth for the wounded', note: 'Every living hero heals 10 health.' },
  { id: 'calm',  cost: 3, label: 'Offer 3 coins: quiet the whispers', note: 'Every living hero gains 6 mind.' },
];

/* The Vale Merchant's goods. He sells craft goods (cloth and cave fungus) and buys rusted gear. */
const MERCHANT_GOODS = [
  { id: 'torch',       cost: 3 },
  { id: 'bandage',     cost: 4 },
  { id: 'cloth',       cost: 3 },
  { id: 'fungus_red',  cost: 2 },
  { id: 'fungus_blue', cost: 3 },
  { id: 'fungus_pale', cost: 3 },
  { id: 'fungus_mad',  cost: 5 },
];

/* Follower battle orders (keys 6-8 in battle). */
const ORDERS = {
  strike: { label: 'STRIKE', desc: 'Attacks your target once per round with their weapon plus their Attack (1 with bare hands).' },
  guard:  { label: 'GUARD',  desc: 'Steps in front of blows meant for you (35%, and the blow loses 1 damage).' },
  torch:  { label: 'TORCH',  desc: 'Holds the light high: the party gains +3 mind at the end of each round.' },
};
const ORDER_KEYS = ['strike', 'guard', 'torch'];

/* ---------------------------------------------------------------- */
/* Enemies                                                            */
/* ---------------------------------------------------------------- */
const ENEMIES = {
  /* ---------------- Floor I: The Gaol ---------------- */
  kennel_hound: {
    name: 'Kennel Hound', kind: 'beast', boss: false,
    palette: { body: '#3d3a35', cloth: '#26231f', eye: '#e2542c', accent: '#7a2a1e' },
    partNames: { armL: 'Front Left Leg', armR: 'Front Right Leg', legs: 'Hind Legs' },
    torso: 28, head: 12, armL: 7, armR: 7, legs: 11, atk: 6,
    moves: [
      { name: 'Bite', kind: 'hit', mult: 1.0, w: 48, bleed: 0.3, noArms: true, bite: true, text: '{E} snaps its jaws at {T}.' },
      { name: 'Maul', kind: 'hit', mult: 1.25, w: 32, bleed: 0.25, text: '{E} tears into {T} with both paws.' },
      { name: 'Snarl', kind: 'mind', mind: 4, w: 20, text: '{E} bares its teeth. The growl drills into your nerves.' },
    ],
    charge: { name: 'Throat Lunge', kind: 'lunge', turns: 3, mult: 2.4, bleed: 0.9, cd: 3, chance: 0.6 },
    loot: ['meat'],
  },
  cell_ghoul: {
    name: 'Cell Ghoul', kind: 'humanoid', boss: false, undead: true,
    palette: { body: '#8f9484', cloth: '#1f1e1b', eye: '#d84a34', accent: '#7a2a1e' },
    torso: 34, head: 12, armL: 8, armR: 8, legs: 9, atk: 6,
    moves: [
      { name: 'Claw', kind: 'hit', mult: 1.0, w: 40, bleed: 0.2, text: '{E} rakes {T} with grey claws.' },
      { name: 'Bite', kind: 'hit', mult: 0.85, w: 28, mind: 3, noArms: true, bite: true, text: '{E} bites into {T}.' },
      { name: 'Lunge', kind: 'hit', mult: 1.3, w: 32, text: '{E} lunges at {T}.' },
    ],
    loot: [],
  },
  crazed_turnkey: {
    name: 'Crazed Turnkey', kind: 'humanoid', boss: false, armored: true,
    palette: { body: '#a39a8a', cloth: '#1d1b19', eye: '#e2542c', accent: '#6a3a24' },
    torso: 38, head: 13, armL: 9, armR: 9, legs: 11, atk: 7,
    moves: [
      { name: 'Wild Swing', kind: 'hit', mult: 1.15, w: 40, woundArm: 0.15, text: '{E} swings its rusted weapon in a wide arc at {T}.' },
      { name: 'Key Ring', kind: 'hit', mult: 0.95, w: 28, bleed: 0.35, text: '{E} lashes out with a ring of hot iron keys.' },
      { name: 'Rush', kind: 'hit', mult: 1.35, w: 32, text: '{E} charges {T} with a wild shout.' },
    ],
    loot: ['bandage'],
  },
  gaol_skeleton: {
    name: 'Gaol Skeleton', kind: 'humanoid', boss: false, undead: true, armored: true, skeleton: true,
    palette: { body: '#cfc5ad', cloth: '#2b2722', eye: '#e2542c', accent: '#6f5c46' },
    torso: 28, head: 10, armL: 8, armR: 8, legs: 9, atk: 6,
    moves: [
      { name: 'Bone Slash', kind: 'hit', mult: 1.0, w: 38, bleed: 0.15, text: '{E} cuts at {T} with its weapon.' },
      { name: 'Bony Grasp', kind: 'hit', mult: 1.2, w: 28, woundArm: 0.2, text: '{E} digs bony fingers into {T}.' },
      { name: 'Jaw Snap', kind: 'hit', mult: 0.85, w: 20, noArms: true, bite: true, text: '{E} snaps its jaw at {T}.' },
      { name: 'Hollow Chatter', kind: 'mind', mind: 4, w: 14, text: '{E} rattles its teeth. The sound crawls under your skin.' },
    ],
    loot: [],
  },
  gatekeeper: {
    name: 'The Gatekeeper', kind: 'brute', boss: true, armored: true, enrageAt: 0.5, enrageAdd: 4,
    palette: { body: '#b0a99a', cloth: '#1b1a18', eye: '#f0e6d2', accent: '#7d2a1c' },
    intro: 'The Gatekeeper rises from behind its iron gate. It has kept this stair for a hundred years.',
    torso: 170, head: 85, armL: 24, armR: 24, legs: 30, atk: 13,
    moves: [
      { name: 'Hook Sweep', kind: 'hit', mult: 1.3, w: 40, bleed: 0.35, text: '{E} sweeps a rusted hook at {T}.' },
      { name: 'Gate Slam', kind: 'aoe', mult: 0.9, w: 25, text: '{E} slams its iron gate into the whole party.' },
      { name: 'Dread Roar', kind: 'mind', mind: 12, w: 15, text: '{E} roars. The sound chews at your minds.' },
      { name: 'Hook', kind: 'hit', mult: 1.35, w: 20, woundLeg: 0.3, text: '{E} hooks {T} and pulls.' },
    ],
    charge: { name: 'Crushing Grasp', kind: 'grab', turns: 3, crit: 0.36, bleed: 0.9, cd: 4, chance: 0.5 },
    loot: ['jailer_hook', 'poultice', 'laudanum'],
  },
  /* Hidden boss of the Gaol. Found only behind a loose wall, in a hidden chamber. */
  confessor: {
    name: 'The Ossuary Confessor', kind: 'brute', boss: true, hidden: true, enrageAt: 0.5, enrageAdd: 3,
    palette: { body: '#b5ab97', cloth: '#241c18', eye: '#f2e4c4', accent: '#8a6a2a' },
    intro: 'The stones close behind you. A figure sits in the dark on a box of small bones. Its robes are stiff with old wax. "I heard every confession in this Gaol," it says. "Every last one. Now let me hear yours."',
    torso: 120, head: 60, armL: 18, armR: 18, legs: 22, atk: 11,
    moves: [
      { name: 'Absolution', kind: 'hit', mult: 1.3, w: 35, mind: 4, text: '{E} presses a burning brand to {T}\'s brow.' },
      { name: 'Confession', kind: 'mind', mind: 10, w: 22, text: '{E} whispers a sin that is not yours. It settles in your mind like a stone.' },
      { name: 'Iron Nail', kind: 'hit', mult: 1.15, w: 26, bleed: 0.35, text: '{E} drives a long iron nail at {T}.' },
      { name: 'Wax Baptism', kind: 'aoe', mult: 0.75, w: 20, mind: 3, text: '{E} tips a censer of hot wax over the whole party.' },
    ],
    charge: { name: 'Last Rites', kind: 'grab', turns: 3, crit: 0.35, bleed: 0.8, cd: 4, chance: 0.5 },
    loot: ['confessor_nail', 'laudanum'],
  },

  /* ---------------- Floor II: The Drowned Cloister ---------------- */
  drowned_pilgrim: {
    name: 'Drowned Pilgrim', kind: 'humanoid', boss: false, undead: true,
    palette: { body: '#8fa39c', cloth: '#182422', eye: '#bfe0d2', accent: '#2e5a58' },
    torso: 52, head: 15, armL: 11, armR: 11, legs: 13, atk: 9,
    moves: [
      { name: 'Grasp', kind: 'hit', mult: 1.0, w: 40, woundLeg: 0.2, text: '{E} clutches at {T} with cold hands.' },
      { name: 'Bite', kind: 'hit', mult: 0.8, w: 20, noArms: true, bite: true, text: '{E} bites into {T} with grey teeth.' },
      { name: 'Bile', kind: 'hit', mult: 0.9, w: 25, poison: 0.45, text: '{E} spits black water over {T}.' },
      { name: 'Drag Under', kind: 'hit', mult: 1.35, w: 20, mind: 2, text: '{E} drags {T} down into the dark water.' },
      { name: 'Wailing Prayer', kind: 'mind', mind: 6, w: 15, text: '{E} wails a prayer that no one answers.' },
    ],
    loot: [],
  },
  spore_horror: {
    name: 'Spore Horror', kind: 'fungal', boss: false,
    palette: { body: '#9a9484', cloth: '#1f211c', eye: '#c2c78a', accent: '#6f7a44' },
    torso: 56, head: 20, armL: 11, armR: 11, legs: 12, atk: 8,
    moves: [
      { name: 'Claw', kind: 'hit', mult: 1.0, w: 35, text: '{E} rips at {T} with pale claws.' },
      { name: 'Spore Cloud', kind: 'mind', mind: 9, w: 25, poison: 0.35, text: '{E} bursts into a cloud of spores. Your lungs and minds burn.' },
      { name: 'Burst', kind: 'aoe', mult: 0.6, w: 20, text: '{E} slams the ground and sends rot through the party.' },
      { name: 'Spore Lash', kind: 'hit', mult: 1.2, w: 20, poison: 0.3, mind: 3, text: '{E} whips {T} with a tendril of rot.' },
    ],
    loot: ['laudanum'],
  },
  blight_hound: {
    name: 'Blight Hound', kind: 'beast', boss: false,
    palette: { body: '#7d8078', cloth: '#2f312c', eye: '#e2542c', accent: '#6a7a3a' },
    partNames: { armL: 'Front Left Leg', armR: 'Front Right Leg', legs: 'Hind Legs' },
    torso: 46, head: 15, armL: 8, armR: 8, legs: 13, atk: 10,
    moves: [
      { name: 'Bite', kind: 'hit', mult: 1.0, w: 45, poison: 0.3, noArms: true, bite: true, text: '{E} bites into {T} with rotting teeth.' },
      { name: 'Rabid Maul', kind: 'hit', mult: 1.25, w: 30, bleed: 0.3, text: '{E} mauls {T} in a frenzy.' },
      { name: 'Howl', kind: 'mind', mind: 7, w: 15, text: '{E} howls. The sound crawls under your skin.' },
    ],
    charge: { name: 'Savage Lunge', kind: 'lunge', turns: 3, mult: 2.0, bleed: 0.4, poison: 0.9, cd: 3, chance: 0.6 },
    loot: [],
  },
  choir_matron: {
    name: 'The Choir Matron', kind: 'brute', boss: true, enrageAt: 0.5, enrageAdd: 5,
    palette: { body: '#b9b0a8', cloth: '#1c1a1a', eye: '#f2e2d6', accent: '#7a2a2c' },
    intro: 'The Choir Matron unfolds from the altar. Every mouth on her veil opens at once.',
    torso: 230, head: 115, armL: 32, armR: 32, legs: 38, atk: 19,
    moves: [
      { name: 'Stitched Hymn', kind: 'mind', mind: 17, w: 25, text: '{E} sings. The hymn pulls at every thread of your sanity.' },
      { name: 'Thin Arms', kind: 'hit', mult: 1.35, w: 35, bleed: 0.25, mind: 3, text: '{E} reaches out with long thin arms and tears at {T}.' },
      { name: 'Many Mouths', kind: 'aoe', mult: 1.0, w: 25, mind: 6, noArms: true, text: '{E} screams with a hundred mouths. The sound cuts the whole party.' },
      { name: 'Crushing Hug', kind: 'hit', mult: 1.8, w: 15, woundArm: 0.3, text: '{E} wraps {T} in a crushing hug.' },
    ],
    charge: { name: 'Many-Armed Embrace', kind: 'grab', turns: 3, crit: 0.42, bleed: 0.9, cd: 4, chance: 0.5 },
    loot: ['matron_rosary', 'laudanum', 'poultice'],
  },
  /* Hidden boss of the Cloister. Found only behind a loose wall, in a hidden chamber. */
  bell_widow: {
    name: 'The Drowned Bell-Widow', kind: 'brute', boss: true, hidden: true, enrageAt: 0.5, enrageAdd: 4,
    palette: { body: '#9fb3aa', cloth: '#16211f', eye: '#d8f0e6', accent: '#2e5a58' },
    intro: 'She hangs from the great bell by both wrists, water running from her sleeves into the dark. The bell has not stopped ringing since the cloister drowned. She opens her eyes, and the ringing gets louder.',
    torso: 190, head: 95, armL: 28, armR: 28, legs: 32, atk: 16,
    moves: [
      { name: 'Toll', kind: 'mind', mind: 14, w: 25, text: '{E} strikes the bell with her forehead. The note crawls into your bones.' },
      { name: 'Bell Rope', kind: 'hit', mult: 1.35, w: 35, bleed: 0.2, text: '{E} whips {T} with a rope of wet hair.' },
      { name: 'Undertow', kind: 'aoe', mult: 0.85, w: 25, mind: 4, text: '{E} lets the black water rise around the party.' },
      { name: 'Cold Grip', kind: 'hit', mult: 1.5, w: 15, woundArm: 0.3, text: '{E} pulls {T} toward her with cold, soft hands.' },
    ],
    charge: { name: 'Deep Toll', kind: 'lunge', turns: 3, mult: 1.9, bleed: 0.7, cd: 4, chance: 0.5 },
    loot: ['clapper', 'poultice'],
  },

  /* ---------------- Floor III: The Ember Sanctum ---------------- */
  hollow_knight: {
    name: 'Hollow Knight', kind: 'brute', boss: false, armored: true, enrageAt: 0.4, enrageAdd: 2, scale: 0.82,
    palette: { body: '#8b9099', cloth: '#1b1c20', eye: '#e2542c', accent: '#8a4420' },
    intro: 'The empty armor turns its helm toward you. Something burns inside it.',
    torso: 86, head: 24, armL: 20, armR: 20, legs: 22, atk: 12,
    moves: [
      { name: 'Rusted Edge', kind: 'hit', mult: 1.15, w: 40, bleed: 0.25, text: '{E} brings its rusted weapon down on {T}.' },
      { name: 'Ember Cleave', kind: 'aoe', mult: 0.65, w: 25, text: '{E} sweeps its weapon in a burning arc across the party.' },
      { name: 'Grapple', kind: 'hit', mult: 1.3, w: 20, woundArm: 0.25, text: '{E} grips {T} by the arm and squeezes.' },
      { name: 'Cinder Kick', kind: 'hit', mult: 1.0, w: 15, woundLeg: 0.3, text: '{E} kicks {T} with a cinder-hot boot.' },
    ],
    charge: { name: "Executioner's Swing", kind: 'lunge', turns: 3, mult: 1.8, bleed: 0.8, cd: 4, chance: 0.55 },
    loot: ['poultice'],
  },
  flesh_sculptor: {
    name: 'Flesh Sculptor', kind: 'humanoid', boss: false,
    palette: { body: '#b0a090', cloth: '#1e1b1a', eye: '#f0e6d0', accent: '#7a2424' },
    torso: 76, head: 20, armL: 14, armR: 14, legs: 17, atk: 11,
    moves: [
      { name: 'Bone Needle', kind: 'hit', mult: 1.0, w: 32, bleed: 0.45, text: '{E} jabs a bone needle into {T}.' },
      { name: 'Stitch', kind: 'hit', mult: 0.9, w: 22, woundArm: 0.3, text: '{E} tries to stitch {T} like cloth.' },
      { name: 'Scalpel Flurry', kind: 'aoe', mult: 0.55, w: 20, bleed: 0.2, text: '{E} whirls through the party with thin chisels.' },
      { name: 'Graft', kind: 'heal', heal: 28, w: 14, text: '{E} bends over itself and stitches its wounds shut.' },
      { name: 'Chisel', kind: 'hit', mult: 1.25, w: 12, text: '{E} drives a chisel at {T}.' },
    ],
    loot: ['bandage'],
  },
  ember_skeleton: {
    name: 'Cinder Skeleton', kind: 'humanoid', boss: false, undead: true, armored: true, skeleton: true,
    palette: { body: '#c9b89c', cloth: '#2a211c', eye: '#ff8a4a', accent: '#8a4420' },
    torso: 60, head: 17, armL: 14, armR: 14, legs: 16, atk: 11,
    moves: [
      { name: 'Ember Hack', kind: 'hit', mult: 1.1, w: 38, bleed: 0.2, text: '{E} hacks at {T} with its weapon.' },
      { name: 'Cinder Grasp', kind: 'hit', mult: 1.25, w: 25, woundArm: 0.25, text: '{E} seizes {T} with a hand hot as coals.' },
      { name: 'Jaw Snap', kind: 'hit', mult: 0.85, w: 18, noArms: true, bite: true, text: '{E} bites at {T} with blackened teeth.' },
      { name: 'Pyre Hymn', kind: 'mind', mind: 8, w: 14, text: '{E} rattles a prayer. Heat and whispers pour into your mind.' },
    ],
    loot: [],
  },
  ember_warden: {
    name: 'The Ember Warden', kind: 'brute', boss: true, armored: true, enrageAt: 0.55, enrageAdd: 4,
    palette: { body: '#b3aa9a', cloth: '#1b1917', eye: '#f6ecda', accent: '#8f2e1c' },
    intro: 'The Ember Warden turns. Behind its ribs a furnace breathes orange light. It has waited a long time for someone to reach the bottom.',
    torso: 290, head: 145, armL: 40, armR: 40, legs: 46, atk: 21,
    moves: [
      { name: 'Ember Fist', kind: 'hit', mult: 1.5, w: 30, bleed: 0.25, text: '{E} drives an ember-hot fist into {T}.' },
      { name: 'Furnace Breath', kind: 'aoe', mult: 1.1, w: 22, text: '{E} opens its furnace chest. Fire washes over the party.' },
      { name: 'Dread Aura', kind: 'mind', mind: 16, w: 16, text: '{E} looms. The air itself whispers that you do not belong here.' },
      { name: 'Cinder Slam', kind: 'hit', mult: 1.8, w: 16, woundLeg: 0.25, text: '{E} slams the floor. Cinders and stone hit {T}.' },
      { name: 'Molten Grip', kind: 'hit', mult: 1.3, w: 12, woundArm: 0.3, text: '{E} closes a molten hand on {T}\'s arm.' },
    ],
    charge: { name: 'Immolate', kind: 'grab', turns: 3, crit: 0.40, bleed: 0.9, cd: 4, chance: 0.5 },
    loot: [],
  },
  /* Hidden boss of the Sanctum. Found only behind a loose wall, in a hidden chamber. */
  kindling_saint: {
    name: 'The Kindling Saint', kind: 'brute', boss: true, hidden: true, enrageAt: 0.5, enrageAdd: 4,
    palette: { body: '#b8a48e', cloth: '#2a1c14', eye: '#ffb066', accent: '#c2521e' },
    intro: 'In a chamber the Sanctum forgot, a figure kneels in a ring of ash with its hands folded. Its skin is cracked like old coals, and each breath makes the cracks glow. It is the first saint the Ember Warden ever fed to the fire. It has been waiting a long time to be fed again.',
    torso: 230, head: 115, armL: 32, armR: 32, legs: 38, atk: 19,
    moves: [
      { name: 'Pyre Touch', kind: 'hit', mult: 1.5, w: 32, bleed: 0.2, text: '{E} lays a hand on {T}\'s chest. The touch leaves a glowing print.' },
      { name: 'Sermon of Ash', kind: 'mind', mind: 15, w: 22, text: '{E} recites its own funeral prayer. Ash fills your mouth and mind.' },
      { name: 'Cinder Sweep', kind: 'aoe', mult: 1.0, w: 24, text: '{E} scatters embers in a wide arc across the party.' },
      { name: 'Kneel', kind: 'hit', mult: 1.75, w: 14, woundLeg: 0.3, text: '{E} rises to its full height and brings both fists down on {T}.' },
    ],
    charge: { name: 'Canonize', kind: 'grab', turns: 3, crit: 0.38, bleed: 0.8, cd: 4, chance: 0.5 },
    loot: ['emberheart', 'laudanum'],
  },
};

/* Floors. statue = the god of this floor's statue. */
const FLOORS = [
  {
    name: 'The Gaol', sub: 'Floor I', seed: 7701, rooms: 6, relic: 0, statue: 'vharn', outdoorName: 'The Castle Yard',
    intro: 'Night falls over the Gaol. The Ember Altar still burns in the yard before the gate. Inside, cold stone and iron bars: the old jailers never left. Some still walk their rounds with rusted blades in hand, and a hound hunts in the dark between the braziers.',
    enemies: ['gaol_skeleton', 'cell_ghoul', 'crazed_turnkey', 'kennel_hound', 'gaol_skeleton', 'crazed_turnkey'],
    boss: 'gatekeeper', hiddenBoss: 'confessor', loops: 2, npc: 'mara', chests: 3, crates: 4, barrels: 3, weaponRacks: 1, armorRacks: 1, braziers: 2,
    chestPool: ['meat', 'bread', 'poultice', 'bandage', 'laudanum', 'torch', 'blade2'],
  },
  {
    name: 'The Drowned Cloister', sub: 'Floor II', seed: 8802, rooms: 7, relic: 1, statue: 'ilm',
    intro: 'Black water to your knees. The pilgrims came here to be cleansed. The water did not cleanse them.',
    enemies: ['drowned_pilgrim', 'gaol_skeleton', 'spore_horror', 'blight_hound', 'drowned_pilgrim', 'spore_horror'],
    boss: 'choir_matron', hiddenBoss: 'bell_widow', loops: 3, npc: 'grenn', chests: 3, crates: 4, barrels: 3, weaponRacks: 1, armorRacks: 1, braziers: 2,
    chestPool: ['meat', 'poultice', 'bandage', 'laudanum', 'torch', 'bread', 'blade2', 'blade3'],
  },
  {
    name: 'The Ember Sanctum', sub: 'Floor III', seed: 9903, rooms: 7, relic: 2, statue: 'sethis',
    intro: 'The heat grows. The walls sweat soot. Something burns at the bottom, and it is awake.',
    enemies: ['hollow_knight', 'flesh_sculptor', 'ember_skeleton', 'hollow_knight', 'flesh_sculptor'],
    boss: 'ember_warden', hiddenBoss: 'kindling_saint', loops: 3, npc: null, chests: 3, crates: 4, barrels: 4, weaponRacks: 1, armorRacks: 1, braziers: 2,
    chestPool: ['poultice', 'healpot', 'laudanum', 'meat', 'torch', 'bandage', 'blade3'],
  },
];

/* ---------------------------------------------------------------- */
/* Whispers                                                           */
/* ---------------------------------------------------------------- */
const WHISPERS = [
  'Something behind you breathes.',
  'You hear your own name, spoken from below.',
  'The walls lean closer for a moment.',
  'A voice says: turn back. It sounds like you.',
  'You forgot why you came down here. Then you remember.',
  'Wet fingers tap your shoulder. Nothing is there.',
  'The dark is a little fuller than it was a moment ago.',
];

/* The dark ones speak to a Broken leader. */
const DARK_WHISPERS = [
  'They are close now. Hold still.',
  'Your hands know what they want.',
  'Let me walk for a while.',
  'The ones who follow you are only meat and noise.',
  'Only the unanswered calls are real.',
  'Alone is what you were made for.',
];

/* ---------------------------------------------------------------- */
/* Follower talks. Lore topics, then questions about your choices.     */
/* The moral score is hidden. Only their reactions show it.            */
/* ---------------------------------------------------------------- */
const TALK = {
  mara: {
    mood: {
      warm: 'Mara sits close and speaks without being asked.',
      neutral: 'Mara folds her hands and waits for you to speak.',
      cold: 'Mara keeps her distance. Her answers are short.',
    },
    react: {
      good: 'Mara nods slowly. She means it.',
      neutral: 'Mara tilts her head. She does not know what to make of it.',
      evil: 'Mara\'s face closes like a door. She does not agree.',
    },
    topics: [
      { id: 'greet', label: 'Hello. How are you?', text: '"Alive. That is more than the others in this gaol can say." She tries a smile. "The dark makes it hard to sleep. Kind words help more than you would think."' },
      { id: 'name', needs: 'greet', label: 'What is your name?', text: '"Mara. Sister Mara, once. I read the last rites to the condemned before they went down the well."' },
      { id: 'home', needs: 'name', label: 'Where do you come from?', text: '"The abbey above the old city. I anointed killers and thieves with the same words, and I meant them for every one."' },
      { id: 'crime', needs: 'home', label: 'Why were you locked up?', text: '"I opened the cells one night. I thought mercy should outrank the law. The turnkey took my key and threw me in beside the people I freed."' },
      { id: 'fear', needs: 'crime', label: 'What do you fear?', text: '"That I stop seeing people. In this place it is so easy to see only meat and teeth."' },
    ],
    questions: [
      {
        id: 'q1',
        ask: 'Answer me true. If we find a man who has done terrible things, chained and helpless, what do you do?',
        answers: [
          { label: 'Free him, and let him face what comes.', tone: 'good', reply: '"Then I was not wrong to follow you."' },
          { label: 'Kill him. He has earned it.', tone: 'evil', reply: '"So we get to be judge and headsman both. I have read those rites. I do not like the way your voice sounds."' },
          { label: 'Leave him chained. It is not our business.', tone: 'neutral', reply: '"Fate of the well, then." She shrugs, and moves a little farther from you.' },
        ],
      },
      {
        id: 'q2',
        ask: 'Would you take food from a dead man\'s pack?',
        answers: [
          { label: 'Only if we must, and we say a word for him.', tone: 'good', reply: '"A word for the dead. Yes. That is how it should be done."' },
          { label: 'He is dead. His food is ours now.', tone: 'evil', reply: '"The dead keep nothing, you say. I heard how quickly you said it."' },
          { label: 'No. We leave what is his.', tone: 'good', reply: '"Good. The well has enough mouths without us robbing the quiet ones."' },
        ],
      },
    ],
  },
  grenn: {
    mood: {
      warm: 'Old Grenn grunts and shifts over so you can sit.',
      neutral: 'Old Grenn chews his beard and waits.',
      cold: 'Old Grenn keeps his spade between you and him.',
    },
    react: {
      good: 'Old Grenn grunts. That is his way of agreeing.',
      neutral: 'Old Grenn rolls it around in his head. "Maybe."',
      evil: 'Old Grenn spits on the stone. He disagrees.',
    },
    topics: [
      { id: 'greet', label: 'Hello. How are you?', text: '"Old. Hungry. Same as the stone, only louder." He laughs at his own joke. "You are not so bad for company."' },
      { id: 'name', needs: 'greet', label: 'What is your name?', text: '"Grenn. Old Grenn, they called me. I was digging graves before your father was born."' },
      { id: 'home', needs: 'name', label: 'Where do you come from?', text: '"The upper floors. I dug half this well with my own hands. Then the foreman said the lower shaft was not safe. He was right. I fell in the same night."' },
      { id: 'job', needs: 'home', label: 'Why do you follow me?', text: '"You dig downward instead of sitting down and dying. I can respect that. And a grave is a grave, whoever digs it."' },
      { id: 'fear', needs: 'job', label: 'What do you fear?', text: '"That nobody says a word over me when I go. A man should be put down proper."' },
    ],
    questions: [
      {
        id: 'q1',
        ask: 'If someone down here has food and will not share it, what do you do?',
        answers: [
          { label: 'Take it. Hungry people do what they must.', tone: 'evil', reply: '"Hm. Then I had better keep an eye on my own pack."' },
          { label: 'Offer work for it. There is always work.', tone: 'good', reply: '"Now that is fair dealing. I could follow a person who says that."' },
          { label: 'Walk away. Let them keep their supper.', tone: 'neutral', reply: '"Fair enough. Let them eat in peace."' },
        ],
      },
      {
        id: 'q2',
        ask: 'One of us falls and turns. What do you do?',
        answers: [
          { label: 'Put them down myself, and bury them after.', tone: 'good', reply: '"Aye. That is the proper way. I will dig the hole."' },
          { label: 'Leave the body and move on.', tone: 'neutral', reply: '"They will not thank you for it. But I see the sense."' },
          { label: 'Whatever they have on them is ours first.', tone: 'evil', reply: '"Cold. That is cold, even for down here."' },
        ],
      },
    ],
  },
};

/* ---------------------------------------------------------------- */
/* Endings and help text                                              */
/* ---------------------------------------------------------------- */
const DEFEAT_TEXT = 'The Gravewell takes another name. The dark closes over you, patient as water.';

const VICTORY_TEXT = 'The Ember Warden falls. Behind its ribcage of iron, the Ember beats once, then goes still. You take it in both hands. It does not burn. You climb toward daylight, and the well is quiet behind you.';

const DARK_TEXT = 'The Ember Warden falls. Behind its ribcage of iron, the Ember beats once, then goes still. You lift it — and the whispers lift it with you. They are not behind you any more. They are you. You do not climb toward daylight. You carry the Ember down into the older dark and take your place among its keepers. The Gravewell has a new master now.';

const LIGHT_TEXT = 'The Ember Warden falls. Behind its ribcage of iron, the Ember beats once, then goes still. You lift it, and the dark pulls at you one last time — and lets go. You kept your word to the ones who walked with you. You were kind where it cost you, and the well could not hold you. You climb into daylight carrying a fire that warms as much as it burns.';

/* Grab crit range, read from the boss charges so the help text cannot drift. */
const GRAB_CRIT_RANGE = (() => {
  const c = Object.values(ENEMIES).filter(e => e.charge && e.charge.kind === 'grab').map(e => Math.round(e.charge.crit * 100));
  return Math.min(...c) + '-' + Math.max(...c) + '%';
})();

const HELP_HTML = `
  <h4>Goal</h4>
  <p>Reach the bottom of the Gravewell and take the Ember. Three floors stand between you and it. Death is final: when the run ends, the save is erased. The game is slow and hard on purpose. Read every warning.</p>
  <p>The stairs down are yours to take: the Gatekeeper and the Choir Matron guard their floors, not the way down. Only the Ember Warden must fall.</p>
  <p><b>One Chance.</b> On the intro screen you can switch the run to One Chance (press <b>M</b> there, or click the mode button). In One Chance the game never saves. Beds still heal and altars still rest, but death ends the run for good.</p>
  <h4>Moving</h4>
  <p>Use <b>WASD</b> or the <b>arrow keys</b>. Walk into a foe to start a fight. <b>E</b> interacts with what is next to you. <b>I</b> opens your pack. <b>T</b> talks to a follower. <b>H</b> opens this help. <b>Esc</b> opens the menu.</p>
  <h4>Foes</h4>
  <p>A foe walks its post, and it watches. Each foe faces a direction, shown by a small pale arrow. A foe <b>sees you up to 6 tiles ahead</b> in a 90-degree cone in front of it, when no wall blocks the view. It also <b>senses you within 2 tiles</b> from any side. Outside the cone, a foe more than 2 tiles away does not know you are there.</p>
  <p>When a foe senses you behind its back, it stops and turns around quickly: a gold ring fills while it turns. Step out of range before the ring is full and it loses you. A foe that sees you, or finishes turning toward you, shows a red <b>!</b> and <b>hunts you</b>: it follows you through the castle and attacks soon after it reaches you. A hunting foe does not give up until you reach the castle yard. Floor I starts in the yard outside the Gaol: no foe waits there and none can enter it. After you flee a fight, foes are dazed for a moment, so you can run.</p>
  <p>A <b>boss</b> does not walk a post: it holds its room, and it shows the way it faces too. It wakes when it sees you or when you come within 2 tiles. It turns to you, shows a red <b>!</b> and strikes a moment later; it never chases. Step out of its sight and out of range and it settles again.</p>
  <h4>Darkness, light and insanity</h4>
  <p>A lit torch gives you a wide ring of light for 150 steps. Without a torch you only see a few steps ahead. <b>In darkness your insanity grows slowly: every 6 steps in the dark costs 1 mind.</b> Braziers, god statues and Ember Altars give light, so the dark near them does not touch you. Light a new Pitch Torch from your pack when yours burns out.</p>
  <p><b>Insanity is the reverse of Mind.</b> When Mind is gone, insanity is full. It works on you a little at a time: your blows slowly weaken (up to −15% damage) and slowly you start to freeze in battle (up to a 35% chance to lose a turn). Rest, laudanum and Blood Rite bring Mind back.</p>
  <p><b>Low mind has its rewards too.</b> The Augur's <b>Ember Sight</b> turns insanity into strength: her blows gain damage as her mind falls (up to +40% at full insanity). And a shaken party leans on the <b>Coin of Judgement</b>: a right call is 50% likely with calm minds and up to 75% likely at full insanity. The most shaken living hero sets that chance.</p>
  <h4>The dark route</h4>
  <p>A hero is <b>Broken</b> when insanity is 95% or more (Mind almost empty). A Broken leader cannot keep company. In battle the whispers may seize the leader: the leader strikes a living follower instead of acting. A follower who survives that blow backs away and leaves the party for good; one who dies is lost. Strangers will not join a Broken leader. The walls whisper to a Broken leader in the dark.</p>
  <p><b>Dark Gift.</b> When a Broken leader is left alone (no living followers), the dark takes them in: the leader gains the <b>Dark Gift</b>. The chance to freeze in battle drops to 10%, and the dark lends its eyes (wider sight without a torch). The gift lasts for the run.</p>
  <p><b>Endings.</b> Take the Ember with a Broken leader and the dark claims you: <b>One with the Dark</b>. Take it with your mind whole (not Broken) and a kind heart (more kind answers than cruel ones; a blood wedding or a sacrifice counts as a cruel act) and <b>The Light Returns</b>. Otherwise <b>The Ember is yours</b>. The way you answer your followers is never shown as a number; watch how they look at you.</p>
  <h4>Blood circles</h4>
  <p><b>Blood circles</b> are scarce. Some floors hide one: a ring of old blood and carved signs cut into the stone, sacred to <b>Ghorr, the Mouth in the Well</b>. The three stone gods do not name him. Most runs find none or one. Kneel at a circle to make an offering. <b>Your own blood</b> costs 12 health and grants +1 Attack (once per circle). <b>A living follower</b> can be given to Ghorr: that follower is gone for good, and Ghorr grants you +3 Attack. That is a cruel act. These gifts last for the rest of the run. The stone gods take offerings of things; blood belongs to Ghorr.</p>
  <p><b>Marriage of Flesh.</b> At the circle a follower can also be <b>wed to your flesh</b>. The follower is gone for good. Your lost limbs are restored, your wounds close, and you gain +${WEDDING_HP} max health and +1 Attack. It is a cruel act.</p>
  <h4>Combat</h4>
  <p>Fights are turn-based. Your party acts first, then the enemy. Each enemy is made of body parts. Pick a part to strike. Limbs cut easily when you aim at them:</p>
  <ul>
    <li><b>Torso</b> — the main health. Reduce it to zero to kill.</li>
    <li><b>Head</b> — a blow aimed at the head misses 40% of the time, but destroying it kills at once. <b>Not for the walking dead:</b> a ghoul, a drowned pilgrim or a skeleton keeps fighting without its head. It loses its Bite. Cut off both its arms as well and it falls apart and dies.</li>
    <li><b>Arms</b> — sever one to weaken its arm blows (20% weaker). Bites, tackles and charges are not weakened. Sever both and it cannot grab. An armless foe with its head still on bites or <b>tackles</b> you with its whole body. A headless foe with no arms falls apart and dies. For hounds these are the front legs.</li>
    <li><b>Legs</b> — sever them to bring the enemy down. Blows on the torso then do 25% more damage, and it cannot build up a lunge charge.</li>
  </ul>
  <p><b>Rusted gear.</b> Every humanoid foe with arms carries a weapon: guards, ghouls, pilgrims, skeletons, knights and bosses. Beasts, fungal things and hidden bosses carry none. The weapon is chosen at random for each foe: an arming sword and shield, a spear, a claymore, a battle axe, or a pair of hand axes. The foe fights with its normal strength. When it falls, it may drop its weapon (a boss that carries one always drops it), and armored foes may drop a rusted armor piece. Rusted gear is poor: a rusted weapon does only 3-4 damage (less than your starting blade's 5), and rusted armor breaks after a few blows. Give rusted weapons to an unarmed follower, or sell them to the Vale Merchant for 1 coin each.</p>
  <p><b>Hounds.</b> A four-legged beast that loses both front legs tries to crawl away: it gets away on 35% of its turns. If its hind legs are gone too, it cannot retreat and can only bite. A hound dies when its head is destroyed.</p>
  <p><b>Charged attacks.</b> Hounds, knights and big enemies take <b>three turns</b> to build up a special attack. Watch the warning and the charge counter. When the attack lands:</p>
  <ul>
    <li><b>Guard</b> blocks it for certain: the charge breaks and only grazes you for 1.</li>
    <li>Without Guard, one of your heroes (usually you) must call the <b>Coin of Judgement</b>. A right call means the hero breaks free or rolls clear. A wrong call means the attack lands: a lunge hits for full force, and a grab crushes the hero for ${GRAB_CRIT_RANGE} of their full health.</li>
    <li>Stun the enemy (Crush, Smite) to break its charge. Cutting off both arms stops a grab; cutting off its legs stops a lunge.</li>
  </ul>
  <p><b>Guard</b> does more than stop a charge. Until your next turn it also halves ordinary blows and the mind loss from enemy attacks, and enemy blows that aim at your limbs cannot take them.</p>
  <p><b>Follower orders.</b> In battle, keys <b>6, 7, 8</b> (or the buttons under the party) cycle each follower's order. <b>STRIKE</b>: strikes your target after you act for the damage of their weapon plus their Attack (1 with bare hands, 3-4 with a rusted weapon). <b>GUARD</b>: has a 35% chance to take a blow meant for you, and that blow loses 1 damage. <b>TORCH</b>: holds the light high, and the party gains 3 mind at the end of each round.</p>
  <h4>Survival</h4>
  <ul>
    <li><b>Health</b> (red) — drops to zero and that character falls. If the leader falls, the run ends.</li>
    <li><b>Mind</b> (violet) — falls slowly in the dark and faster when horrors strike at it.</li>
    <li><b>Hunger</b> (amber) — falls by 1 every 8 steps. At half or less you hit 25% weaker; at zero you hit 50% weaker and lose 1 health every 4 steps. Followers get hungry too and hit weaker with you.</li>
    <li><b>Ember Altars</b> — rest once per floor to heal, eat, treat broken limbs and calm your mind. You can also offer coins there: 2 coins light a torch or heal the party 10, 3 coins give the party 6 mind.</li>
    <li><b>Rest rooms and beds</b> — every floor has a rest room with beds. Sleep in a bed once per floor to recover 40% of your health, ease your mind (+15) and hunger (+20), clear fever, and <b>save the game</b>. While foes still walk the floor, sleep is a coin call: call it right and you rest; call it wrong and something attacks you first. Once the floor is cleared, the bed is safe. Beds do not mend broken limbs.</li>
  </ul>
  <p><b>Ailments.</b> Bleeding costs 3 health a round for 3 rounds. Poison costs 4 health a round for 4 rounds. Lost arms and legs come back when you rest at an Ember Altar.</p>
  <p><b>Fever.</b> A wound can fester. After a fight, a hero who is still bleeding or poisoned (50%) or who has a severed limb (75%) may start to burn with fever. Fever rises by 1 each fight round and by 1 every ${FEVER_STEPS} steps on the map; the party panel shows it as Fever 3/${FEVER_MAX}. Each fight round of fever also costs 2 health, and each map tick costs 1 health. At ${FEVER_MAX} the hero dies. A <b>Clean Bandage</b> or an <b>Antidote</b> treats fever, and from your pack you can choose which hero takes it. Bed rest and Ember Altar rest clear it too. Treat it early.</p>
  <h4>Hidden passages and hidden bosses</h4>
  <p>Every floor has side paths that loop back on themselves, and a <b>hidden passage</b> cut into the rock behind a wall. Walk into the right wall and it sounds hollow. Stand next to it and press <b>E</b> to search the suspicious stone: the wall opens and the way stays open. A short passage leads to a hidden chamber, and a <b>hidden boss</b> waits there. These bosses are not part of the way down: you can walk past them. Each one is tied to the place it guards and drops a <b>rare item</b> that comes from nowhere else. Rest and save before you wake one.</p>
  <h4>Your limbs and your armor</h4>
  <p>Your heroes have limbs too: left arm, right arm and legs. Each limb has its own health. A blow can land on a limb instead of the torso. When a limb runs out of health, it is <b>lost</b>. Followers have no limbs: blows on them always hit their health.</p>
  <ul>
    <li><b>Lost arm</b> — that hero hits softer: 33% weaker with one arm gone, half as hard with both.</li>
    <li><b>Lost legs</b> — blows on that hero do 20% more damage (25% on a limb), and fleeing works only 10% of the time instead of 55%.</li>
    <li><b>Armor</b> covers the arms or the legs of the leader. Each piece has <b>durability points</b>. Every blow that lands on the covered limb takes points away. The armor softens that blow until the points reach zero, then it breaks. A damaged piece is discarded when you take it off; only undamaged gear returns to your pack.</li>
    <li>Rest at an <b>Ember Altar</b> to restore broken limbs and bind wounds (once per floor).</li>
  </ul>
  <h4>Searching, coins and crafting</h4>
  <p>Search <b>crates, barrels, weapon racks and armor racks</b>. Each search rolls a six-sided die: 1-2 finds nothing, 3-4 finds a common item, 5 finds an uncommon item and a common one, and 6 finds a rare item and 1-2 coins. If the die shows nothing and you have a coin, you may offer <b>1 coin to roll again</b> (up to 5 times per search). <b>Chests</b> always hold something: one chest on each floor holds a relic that blesses the whole party. Other chests hold 1-2 coins and an item or two.</p>
  <p><b>Coins</b> are very scarce. Most dead foes carry none. Spend them at the <b>Vale Merchant</b>, at the <b>Ember Altar</b> offerings, or on a search reroll.</p>
  <p><b>The Vale Merchant.</b> He keeps no fixed stall. A peddler may appear on a floor, more often deeper down, and he sells torches (3 coins), clean bandages (4 coins) and craft goods: Cloth Fragments and cave fungus (Redcap, Bluecap, Palecap, Madcap) for your brews. He also buys rusted gear for 1 coin a piece.</p>
  <p><b>God statues.</b> One stands on each floor. Offer an item from your pack and the god gives a blessing to the whole party, sized by the item's rarity (common, uncommon, rare). <b>Vharn</b> gives Attack (+1/+2/+3). <b>Ilm</b> gives max health (+6/+12/+18). <b>Sethis</b> gives max mind (+6/+12/+18). One offering per statue. The stone gods take offerings of things. Blood belongs to Ghorr, the Mouth in the Well.</p>
  <p><b>Fungus and cloth make brews.</b> Open your pack and choose <b>Craft</b>: Redcap makes a Healing Draught, Bluecap an Antidote, Palecap a Mind Tonic, and Madcap a Whisper Draught. The Whisper Draught is an insanity potion: it drives whoever drinks it mad (Mind -45). Drink it on purpose: low mind has its rewards.</p>
  <p><b>Weapons</b> come in three levels. Every hero starts with a level 1 weapon that does 5 damage. Weapon racks and chests can hold a level 2 weapon (8 damage) or a level 3 weapon (12 damage). A Whetstone Shard adds +2 on top of the weapon's damage. Rusted weapons dropped by foes do 3-4 damage: worse than your starting blade, but better than bare hands for a follower.</p>
  <h4>Followers</h4>
  <p><b>Followers are scarce.</b> A captive waits on some floors only, and many runs find none. <b>Mara</b> may be locked in a cell on Floor I; she needs the Cell Key from a chest. <b>Old Grenn</b> may wait on Floor II and asks for a meal (Dried Meat or Stale Bread). If one of them never joined you, that one may still be held on Floor III, before the final gate. They fight beside you, take orders in battle, and can talk with you (<b>T</b>): ask them about themselves, and answer when they ask about your choices. They remember how you answer. Followers start unarmed (bare hands, 1 damage on STRIKE). Give a follower a weapon from your pack on the <b>Equip</b> tab: you pick the hero who takes it, so every follower can carry a spare. A rusted weapon raises a follower's strike to 3-4 damage (more with Attack boons), and a finer blade raises it further. A follower who falls in battle, starves to death, walks away, or is given to Ghorr at a blood circle is gone for good.</p>
`;
