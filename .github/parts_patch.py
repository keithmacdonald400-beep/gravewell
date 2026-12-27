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
    },
}
