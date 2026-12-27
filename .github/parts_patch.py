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
