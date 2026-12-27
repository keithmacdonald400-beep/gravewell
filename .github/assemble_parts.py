import base64
import glob
import hashlib
import os
import shutil
import sys

FILES = {
    "css/style.css": "0034e184165145abec52b304271bc6d6871c548c",
    "js/data.js": "b3f8d2377f8e76db7040db0b0cf877ec2494af8a",
    "js/sound.js": "82b05bd1734ecf87753810ddb7808ef0efe6eb50",
    "js/dungeon.js": "a8f33dd479c462a9a2a7d343ce1c876208dd3709",
    "js/scene.js": "9c30bced3b9d29b2a12f66ea52281df1ee9717ce",
    "js/combat.js": "4e739430ead729ea665f907e1ba6b82ebde73d4f",
    "js/main.js": "73c44c4c4c11e1250c18c627f3a3c907f35f4609",
}

PATCH_FILE = os.path.join(".github", "parts_patch.py")
PATCHES = {}
PART_FIX = {}
PART_FIX_B64 = {}
if os.path.exists(PATCH_FILE):
    _ns = {}
    with open(PATCH_FILE, "r", encoding="utf-8") as _handle:
        exec(compile(_handle.read(), PATCH_FILE, "exec"), _ns)
    PATCHES = _ns.get("PATCHES", {})
    PART_FIX = _ns.get("PART_FIX", {})
    PART_FIX_B64 = _ns.get("PART_FIX_B64", {})


def git_sha(data):
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


ok_all = True
for path, want in FILES.items():
    key = path.replace("/", "_")
    part_dir = os.path.join(".parts", key)
    names = sorted(glob.glob(os.path.join(part_dir, "[0-9][0-9].txt")))
    if not names:
        print("MISSING parts for", path)
        ok_all = False
        continue
    parts = [open(n, "r", encoding="ascii").read().strip() for n in names]
    bad_fix = False
    for idx, edits in PART_FIX_B64.get(path, {}).items():
        if idx >= len(parts):
            print("PART FIX B64 OUT OF RANGE", path, idx)
            bad_fix = True
            break
        seg = parts[idx]
        for old, new in edits:
            if seg.count(old) != 1:
                print("PART FIX B64 FAIL", path, idx, repr(old[:36]), seg.count(old))
                bad_fix = True
                break
            seg = seg.replace(old, new)
        if bad_fix:
            break
        parts[idx] = seg
    if bad_fix:
        ok_all = False
        continue
    for idx, edits in PART_FIX.get(path, {}).items():
        if idx >= len(parts):
            print("PART FIX OUT OF RANGE", path, idx)
            bad_fix = True
            break
        seg = parts[idx]
        pad = (-len(seg)) % 4
        try:
            raw_seg = base64.b64decode(seg + "=" * pad, validate=True)
        except Exception as exc:
            print("PART FIX BAD BASE64", path, idx, exc)
            bad_fix = True
            break
        for old, new in edits:
            if raw_seg.count(old) != 1:
                print("PART FIX FAIL", path, idx, old, raw_seg.count(old))
                bad_fix = True
                break
            raw_seg = raw_seg.replace(old, new)
        if bad_fix:
            break
        parts[idx] = base64.b64encode(raw_seg).decode("ascii").rstrip("=")
    if bad_fix:
        ok_all = False
        continue
    text = "".join(parts)
    try:
        raw = base64.b64decode(text, validate=True)
    except Exception as exc:
        print("BAD BASE64", path, exc)
        ok_all = False
        continue
    for old, new in PATCHES.get(path, []):
        ob = old.encode("utf-8")
        nb = new.encode("utf-8")
        if raw.count(ob) != 1:
            print("PATCH FAIL", path, repr(old), "count", raw.count(ob))
            bad_fix = True
            break
        raw = raw.replace(ob, nb)
    if bad_fix:
        ok_all = False
        continue
    got = git_sha(raw)
    if got != want:
        print("SHA MISMATCH", path, got, "want", want)
        ok_all = False
        continue
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(raw)
    print("WROTE", path, len(raw), "bytes", got, "from", len(names), "parts")

if ok_all:
    shutil.rmtree(".parts", ignore_errors=True)
    for helper in [
        ".github/assemble_parts.py",
        ".github/workflows/assemble-parts.yml",
        ".github/parts_patch.py",
    ]:
        try:
            os.remove(helper)
        except FileNotFoundError:
            pass
    print("ALL FILES OK - parts and helpers removed")
else:
    print("NOT ALL FILES READY - nothing removed")
    sys.exit(1)
