#!/usr/bin/env python3
"""Steam helper for Decky TV Hub (non-Steam shortcut).

    python3 tools/steam_art.py count        prints how many "Decky TV Hub" shortcuts Steam has
    python3 tools/steam_art.py art          copies the library artwork for them

Steam keeps non-Steam shortcuts in userdata/<account>/config/shortcuts.vdf (binary
VDF) and custom artwork in userdata/<account>/config/grid/<appid>{p,,_hero,_logo}.png.
This only reads shortcuts.vdf and writes image files into grid/, so it's safe
while Steam is running. Steam shows new artwork after it restarts (switching to
Gaming Mode does that).
"""
import binascii
import glob
import os
import shutil
import struct
import sys

APP_NAME = "Decky TV Hub"
HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.join(HERE, "..", "art", "steam")
STEAM_ROOTS = ["~/.local/share/Steam", "~/.steam/steam", "~/.steam/root"]
# grid file suffix -> artwork
GRID = {"p.png": "capsule.png", ".png": "wide.png", "_hero.png": "hero.png", "_logo.png": "logo.png"}


def parse_vdf(data, i=0):
    """Binary VDF -> dict. Returns (dict, next index)."""
    out = {}
    while i < len(data):
        t = data[i]
        i += 1
        if t == 0x08:
            return out, i
        end = data.index(b"\0", i)
        key = data[i:end].decode("utf-8", "replace")
        i = end + 1
        if t == 0x00:
            out[key], i = parse_vdf(data, i)
        elif t == 0x01:
            end = data.index(b"\0", i)
            out[key] = data[i:end].decode("utf-8", "replace")
            i = end + 1
        elif t == 0x02:
            out[key] = struct.unpack_from("<i", data, i)[0]
            i += 4
        elif t == 0x07:
            out[key] = struct.unpack_from("<Q", data, i)[0]
            i += 8
        else:
            raise ValueError(f"unknown VDF type {t:#x} at {i}")
    return out, i


def shortcut_ids(vdf_path):
    with open(vdf_path, "rb") as f:
        data = f.read()
    root, _ = parse_vdf(data)
    ids = []
    for entry in root.get("shortcuts", {}).values():
        name = entry.get("AppName", entry.get("appname", ""))
        if name != APP_NAME:
            continue
        appid = entry.get("appid")
        if appid is None:  # older Steam: id is derived from exe + name
            exe = entry.get("Exe", entry.get("exe", ""))
            appid = binascii.crc32((exe + name).encode()) | 0x80000000
        ids.append(appid & 0xFFFFFFFF)
    return ids


def find_vdfs():
    seen, out = set(), []
    for root in STEAM_ROOTS:
        for p in glob.glob(os.path.join(os.path.expanduser(root), "userdata", "*", "config", "shortcuts.vdf")):
            real = os.path.realpath(p)
            if real not in seen:
                seen.add(real)
                out.append(real)
    return out


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "art"
    found = [(v, shortcut_ids(v)) for v in find_vdfs()]
    total = sum(len(ids) for _, ids in found)
    if cmd == "count":
        print(total)
        return
    if not total:
        print("  No 'Decky TV Hub' shortcut in Steam yet, so no artwork was added.")
        return
    for vdf, ids in found:
        grid = os.path.join(os.path.dirname(vdf), "grid")
        os.makedirs(grid, exist_ok=True)
        for appid in ids:
            for suffix, src in GRID.items():
                shutil.copyfile(os.path.join(ART, src), os.path.join(grid, f"{appid}{suffix}"))
    print(f"  Steam artwork added for {total} Decky TV Hub shortcut(s).")
    if total > 1:
        print("  You have more than one Decky TV Hub in Steam (older installers added one each time).")
        print("  Remove the extras: in Gaming Mode, press the menu button on one > Manage > Remove non-Steam game.")


if __name__ == "__main__":
    main()
