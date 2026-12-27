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
    "js/scene.js": {
        0: [
            (b"WALL_BASE = 176;      //", b"WALL_BASE = 176;     //"),
            (b"party HUG panel", b"party HUD panel"),
            (b"canvas and is\n    ~100px", b"canvas and is\n     ~100px"),
            (b"enemy feet\n    at FLOOR_Y", b"enemy feet\n     at FLOOR_Y"),
            (b"0.95] };   // weapon raise", b"0.95] };  // weapon raise"),
        ],
    },
}

# Text-level fixes for a whole part's base64 text before decoding: part index -> [(old, new)].
PART_FIX_B64 = {
    "js/scene.js": {
        11: [
            ('XkgLSA4KTsgcmV0dXJuOyB9CiAgICAgIGNvbnN0IHBvc2UgPSBzd2luZ1Bvc2UoJ2UnLCBpLCB0aW1lKTsKICAgICAgZHJhd0VuZW15KGN0eCwgZSwgaSwgZW5lbXR5WChpLCB2aWV3LmVuZW1pZXMubGVuZ3RoKSArIChwb3NlID8gcG9zZS5keCA6IDApLCBGTE9PUl9ZICsgKHBvc2UgPyBwb3NlLmR5IDogMCksIHZpZXcsIHRpbWUsIHBvc2UgPyBwb3NlLmFuZ2xlIDogMCk7CiAgICB9KTsKCiAgICAvKiBibG9vZCBvbiB0aGUgZmxvb3IgYW5kIHRoZSBsaW1icyB0aGF0IGZlbGwgdGhlcmUgKi8KICAgIGRyYXdTcGxhdHMoY3R4LCB0aW1lKTsKICAgIGRyYQ==', 'X1kgLSA4KTsgcmV0dXJuOyB9CiAgICAgIGNvbnN0IHBvc2UgPSBzd2luZ1Bvc2UoJ2UnLCBpLCB0aW1lKTsKICAgICAgZHJhd0VuZW15KGN0eCwgZSwgaSwgZW5lbXlYKGksIHZpZXcuZW5lbWllcy5sZW5ndGgpICsgKHBvc2UgPyBwb3NlLmR4IDogMCksIEZMT09SX1kgKyAocG9zZSA/IHBvc2UuZHkgOiAwKSwgdmlldywgdGltZSwgcG9zZSA/IHBvc2UuYW5nbGUgOiAwKTsKICAgIH0pOwoKICAgIC8qIGJsb29kIG9uIHRoZSBmbG9vciBhbmQgdGhlIGxpbWJzIHRoYXQgZmVsbCB0aGVyZSAqLwogICAgZHJhd1NwbGF0cyhjdHgsIHRpbWUpOwogICAgZHJh'),
        ],
    },
}
