#!/usr/bin/env python3
"""Decky TV Hub sound helper (runs on the Deck, outside the browser).

PipeWire remembers each app's volume and mute. If Chromium was ever muted or turned
right down (in the Desktop Mode mixer, for example), every video in the app plays
silently, and Gaming Mode has no per-app mixer to undo it. This fixes that.

  sound.py watch PID   unmute Chromium's sound while process PID runs (launch.sh)
  sound.py check       print what PipeWire knows about Chromium's sound, then fix it

Only Chromium's own audio streams are touched: never the speakers, headphones or
other apps. Each stream is fixed once, so turning it down afterwards sticks.
"""
import json
import os
import shutil
import subprocess
import sys
import time

APP_HINTS = ("chromium", "chrome")
QUIET = 0.05  # a stream at or below this volume counts as silent


def run(args):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def chromium_streams():
    """Chromium's audio output streams: [(id, name, muted, volume or None)]."""
    try:
        objs = json.loads(run(["pw-dump"]) or "[]")
    except ValueError:
        return []
    found = []
    for o in objs:
        if o.get("type") != "PipeWire:Interface:Node":
            continue
        info = o.get("info") or {}
        props = info.get("props") or {}
        if props.get("media.class") != "Stream/Output/Audio":
            continue
        who = " ".join(str(props.get(k, "")) for k in (
            "application.name", "application.process.binary", "pipewire.access.portal.app_id", "application.id")).lower()
        if not any(h in who for h in APP_HINTS):
            continue
        params = (info.get("params") or {}).get("Props") or [{}]
        p = params[0] if params else {}
        vols = p.get("channelVolumes") or []
        vol = max(vols) if vols else None
        found.append((o.get("id"), props.get("application.name", "?"), bool(p.get("mute")), vol))
    return found


def fix(stream):
    sid, _name, muted, vol = stream
    done = []
    if muted:
        run(["wpctl", "set-mute", str(sid), "0"])
        done.append("unmuted")
    if vol is not None and vol <= QUIET:
        run(["wpctl", "set-volume", str(sid), "1.0"])
        done.append("volume to 100%")
    return done


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def watch(pid):
    if not (shutil.which("pw-dump") and shutil.which("wpctl")):
        return
    seen = set()
    while alive(pid):
        for s in chromium_streams():
            if s[0] not in seen:
                seen.add(s[0])
                fix(s)
        time.sleep(2)


def check():
    print("Decky TV Hub sound check")
    for tool in ("pw-dump", "wpctl"):
        print(f"  {tool}: {'found' if shutil.which(tool) else 'MISSING'}")
    sink = run(["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"]).strip()
    print(f"  Speakers/headphones: {sink or 'unknown'}")
    perms = run(["flatpak", "info", "--show-permissions", "org.chromium.Chromium"])
    sockets = next((l for l in perms.splitlines() if l.startswith("sockets=")), "")
    print(f"  Chromium sockets: {sockets or 'unknown'}"
          + ("" if "pulseaudio" in sockets else "  <- no sound access; run install.sh again"))
    streams = chromium_streams()
    if not streams:
        print("  No Chromium sound playing right now. Start a video in the app, then run this again.")
        return
    for s in streams:
        sid, name, muted, vol = s
        vtxt = "?" if vol is None else f"{round(vol * 100)}%"
        did = fix(s)
        print(f"  Stream {sid} ({name}): muted={muted} volume={vtxt}" + (f"  -> fixed: {', '.join(did)}" if did else "  OK"))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "watch":
        watch(int(sys.argv[2]))
    elif len(sys.argv) == 2 and sys.argv[1] == "check":
        check()
    else:
        print(__doc__)
        sys.exit(2)
