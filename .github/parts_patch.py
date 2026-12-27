# Small fixes for decoded part text: (old, new). Each old must occur exactly once.
PATCHES = {
    "js/data.js": [
        ("TORCH_LIGHT = 7.4;       //", "TORCH_LIGHT = 7.4;      //"),
        ("with the DarkGift", "with the Dark Gift"),
        ("search die\n/* Fever:", "search die\n\n/* Fever:"),
        ("ticks\nconst", "ticks\ncons"),
        ("  iom: {", "  ilm: {"),
    ],
}

# Fixes for one short part before joining: part index -> [(old_bytes, new_bytes)].
PART_FIX = {
    "js/data.js": {
        29: [
            (b"from below',", b"from below.',"),
            (b"'Avoice says", b"'A voice says"),
            (b"what they want',", b"what they want.',"),
            (b"meat and noise',", b"meat and noise.',"),
            (b"const TALL = {", b"const TALK = {"),
            (b"asked.',\n     ", b"asked.',\n      "),
        ],
    },
    "js/dungeon.js": {
        2: [
            (b"/* Side pats:", b"/* Side paths:"),
            (b"for (let qi", b"for (let qi "),
        ],
        3: [
            (b"solidTaken.add(tileKey(r.cx, r.cy));\n  ", b"solidTaken.add(tileKey(r.cx, r.cy));\n     "),
        ],
        7: [
            (b"god: f.stat", b"god: f.sta"),
        ],
        8: [
            (b"c.coins = 1 }", b"c.coins = 1; }"),
        ],
        29: [
            (b"ry * 0.74, 0, 0, Math.PI * 2); ctx.fill();", b"ry * 0.74, 0, 0, Math.PI * 2); ctx.stroke();"),
            (b"* 2 / 5;\n  ", b"* 2 / 5;\n   "),
        ],
    },
    "js/main.js": {
        6: [
            (b"    for (const id of ['title-screen\", 'select-screen', 'intro-screen\", 'game-screen\", 'combat-screen', 'end-screen']) {",
             b"    for (const id of ['title-screen', 'select-screen', 'intro-screen', 'game-screen', 'combat-screen', 'end-screen']) {"),
        ],
        7: [
            (b"than nine", b"than nine "),
        ],
        11: [
            (b"SIVES[c.passive][0] \xe2\x80\x94", b"SIVES[c.passive][0]} \xe2\x80\x94"),
            (b"` : ''}\\n      </button>", b"` : ''}</div>\n      </button>"),
            (b"state.floor >= FLOOR.length)", b"state.floor >= FLOORS.length)"),
        ],
        13: [
            (b"i < FLOOR.length; i++", b"i < FLOORS.length; i++"),
            (b"/* HUD" + b" " * 65 + b"*/", b"/* HUD" + b" " * 64 + b"*/"),
        ],
        25: [
            (b"async function useSthine() {", b"async function useShrine() {"),
            (b"label: 'Rest: head, eat", b"label: 'Rest: heal, eat"),
        ],
        32: [
            (b"<h3>The Blood Circle of ${GHOHIR.name}</h3><p>${GHOR.greet}</p>", b"<h3>The Blood Circle of ${GHORR.name}</h3><p>${GHORR.greet}</p>"),
            (b"to ${GHOR.name} (${GHOR.name} grants +3", b"to ${GHORR.name} (${GHORR.name} grants +3"),
            (b"id: 'ved:' + f.id", b"id: 'wed:' + f.id"),
            (b"limbs, ++${WEDDING_HP}", b"limbs, +${WEDDING_HP}"),
        ],
        34: [
            (b"save\x07ame();", b"saveGame();"),
        ],
        50: [
            (b"break away from the fight' + fmsg", b"break away from the fight.' + fmsg"),
            (b"DEFEAT_TEXT, 'bad'); }\n  function", b"DEFEAT_TEXT, 'bad'); }\n  func"),
        ],
        54: [
            (b"coin.classList.add('hidden');\n", b"coin.classList.add('hidden');\n   "),
        ],
        56: [
            (b"spec.parts ? h \xc2\xb7 Pa", b"spec.parts ? ` \xc2\xb7 Pa"),
        ],
        58: [
            (b"in that slot'); return;", b"in that slot.'); return;"),
        ],
    },
    "js/sound.js": {
        1: [
            (b"-" * 50 + b" */", b"-" * 49 + b" */"),
            (b"&& ctx.cresume)", b"&& ctx.resume)"),
            (b"const p = ctx.cresume();", b"const p = ctx.resume();"),
        ],
        8: [
            (b"const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 55;\n      const g = ctx.createGain(); g.gain.value = 1.0; o.connect(g); g.connect(b.gain); b.nodes.push(g);",
             b"const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = 55;\n      const g1 = ctx.createGain(); g1.gain.value = 1.0; o1.connect(g1); g1.connect(b.gain); b.nodes.push(g1);"),
        ],
        9: [
            (b"top(b, o);\n      const o2", b"top(b, o1);\n      const o2"),
            (b"o.frequency.value = 36;\n      const g = ctx.cre", b"o.frequency.value = 36;\n      const g = ctx.cr"),
        ],
        10: [
            (b"ateGain(); g.gain.value = 0.6; o.connect(g);", b"eateGain(); g.gain.value = 0.6; o.connect(g);"),
        ],
    },
    "js/combat.js": {
        12: [
            (b"          notifyHit(raw);\n          breakChargeIf(en);\n        } else {\n          log(`${L.name} calls it: tails.",
             b"          notifyHit(raw);\n          hurtEnemyPart(en, 'torso', raw);\n        } else {\n          log(`${L.name} calls it: tails."),
            (b"id === 'stealh'", b"id === 'steal'"),
            (b"id === 'steal') {\n      ", b"id === 'steal') {\n  "),
        ],
    },
    "js/scene.js": {
        0: [
            (b"WALL_BASE = 176;      //", b"WALL_BASE = 176;     //"),
            (b"party HUG panel", b"party HUD panel"),
            (b"canvas and is\n    ~100px", b"canvas and is\n     ~100px"),
            (b"enemy feet\n    at FLOOR_Y", b"enemy feet\n     at FLOOR_Y"),
            (b"0.95] };   // weapon raise", b"0.95] };  // weapon raise"),
        ],
        16: [
            (b"Math.PI * 2); ctx.fill();\n      ctx.fillStyle = '#e2542c';", b"Math.PI * 2); ctx.stroke();\n      ctx.fillStyle = '#e2542c';"),
            (b"charging ? '#e2542c' : 'rgba(22", b"charging ? '#e2542c' : 'rgba(2"),
        ],
        23: [
            (b"ctx.ctroke()", b"ctx.stroke()"),
        ],
        33: [
            (b"ctx.fillRect(3, -30, 11, 30);\n      ctx.fillRect(-3, -30, 6, 30); ctx.fillRect(-3, -30, 6, 30); ctx.strokeStyle", b"ctx.fillRect(3, -30, 11, 30);\n      ctx.strokeStyle"),
        ],
        35: [
            (b"Math.PI * 2); ctx.fill();\n    }\n    /* ally selection */", b"Math.PI * 2); ctx.stroke();\n    }\n    /* ally selection */"),
            (b"const a = 0.65 + 0.35 * Math.sin(time /", b"const a = 0.65 + 0.35 * Math.sin(time / "),
        ],
    },
}

# Text-level fixes for a whole part's base64 text before decoding: part index -> [(old, new)].
PART_FIX_B64 = {
    "js/scene.js": {
        11: [
            ('XkgLSA4KTsgcmV0dXJuOyB9CiAgICAgIGNvbnN0IHBvc2UgPSBzd2luZ1Bvc2UoJ2UnLCBpLCB0aW1lKTsKICAgICAgZHJhd0VuZW15KGN0eCwgZSwgaSwgZW5lbXR5WChpLCB2aWV3LmVuZW1pZXMubGVuZ3RoKSArIChwb3NlID8gcG9zZS5keCA6IDApLCBGTE9PUl9ZICsgKHBvc2UgPyBwb3NlLmR5IDogMCksIHZpZXcsIHRpbWUsIHBvc2UgPyBwb3NlLmFuZ2xlIDogMCk7CiAgICB9KTsKCiAgICAvKiBibG9vZCBvbiB0aGUgZmxvb3IgYW5kIHRoZSBsaW1icyB0aGF0IGZlbGwgdGhlcmUgKi8KICAgIGRyYXdTcGxhdHMoY3R4LCB0aW1lKTsKICAgIGRyYQ==', 'X1kgLSA4KTsgcmV0dXJuOyB9CiAgICAgIGNvbnN0IHBvc2UgPSBzd2luZ1Bvc2UoJ2UnLCBpLCB0aW1lKTsKICAgICAgZHJhd0VuZW15KGN0eCwgZSwgaSwgZW5lbXlYKGksIHZpZXcuZW5lbWllcy5sZW5ndGgpICsgKHBvc2UgPyBwb3NlLmR4IDogMCksIEZMT09SX1kgKyAocG9zZSA/IHBvc2UuZHkgOiAwKSwgdmlldywgdGltZSwgcG9zZSA/IHBvc2UuYW5nbGUgOiAwKTsKICAgIH0pOwoKICAgIC8qIGJsb29kIG9uIHRoZSBmbG9vciBhbmQgdGhlIGxpbWJzIHRoYXQgZmVsbCB0aGVyZSAqLwogICAgZHJhd1NwbGF0cyhjdHgsIHRpbWUpOwogICAgZHJh'),
        ],
        16: [
            ('nIDogJ3JnYmEoMjI', 'nIDogJ3JnYmEoMjI='),
        ],
    },
    "js/sound.js": {
        1: [
            ('IUF DKS', 'IUFDKS'),
        ],
    },
    "js/combat.js": {
        6: [
            ('YgbS5hcm1vcl[zbG90XTsKICA', 'YgbS5hcm1vcltzbG90XTsKICA'),
        ],
    },
}
