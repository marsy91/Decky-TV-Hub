#!/usr/bin/env python3
"""Builds extension/rules/adblock.json from EasyList's ad-server and pop-up lists.

    python3 tools/build_rules.py            # downloads the latest lists
    python3 tools/build_rules.py DIR        # or uses easylist_adservers*.txt already in DIR

Rules made (Chrome declarativeNetRequest):
  * ad servers: every request to them is blocked (scripts, frames, images, XHR...)
  * ad servers + pop-up networks: if the whole page is sent there, it is
    redirected to blocked.html, which goes straight back to where you were
  * cosmetic.css: EasyList's element-hiding rules (ad boxes, banners, overlays),
    injected into every site except the built-in services
  * the built-in streaming services (ALLOW_SITES) are left alone, because
    several refuse to play when they detect an ad blocker. Pop-up and
    redirect blocking still apply on them.

EasyList is dual licensed GPLv3 / CC BY-SA 3.0 (https://easylist.to).
"""
import json
import os
import re
import sys
import urllib.request

BASE = "https://raw.githubusercontent.com/easylist/easylist/master/easylist/"
LISTS = {"adservers": "easylist_adservers.txt", "popup": "easylist_adservers_popup.txt",
         "hide": "easylist_general_hide.txt"}
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "extension", "rules", "adblock.json")
CSS_OUT = os.path.join(os.path.dirname(OUT), "cosmetic.css")

# Free-with-ads services (and the big ones in the built-in tabs) that may stop
# playback when ads are blocked. Keep in step with extension/catalog.json.
ALLOW_SITES = [
    "bbc.co.uk", "bbc.com", "youtube.com", "itv.com", "itvx.com", "channel4.com", "stv.tv",
    "channel5.com", "u.co.uk", "uktvplay.co.uk", "pluto.tv", "samsungtvplus.com", "plex.tv",
    "rakuten.tv", "tubitv.com", "news.sky.com", "sky.com", "gbnews.com", "aljazeera.com",
    "france24.com", "dw.com", "euronews.com", "cbsnews.com", "abcnews.go.com", "abcnews.com",
    "nbcnews.com", "livenowfox.com", "nasa.gov",
    # cloud gaming
    "xbox.com", "xboxlive.com", "microsoft.com", "geforcenow.com", "nvidia.com",
    "luna.amazon.com", "luna.amazon.co.uk", "boosteroid.com", "blacknut.com",
]

# Big ad networks that EasyList blocks by path rather than by domain.
EXTRA_ADS = [
    "googlesyndication.com", "googleadservices.com", "adservice.google.com", "amazon-adsystem.com",
    "adnxs.com", "taboola.com", "outbrain.com", "criteo.com", "pubmatic.com", "rubiconproject.com",
    "moatads.com", "adsrvr.org", "popunder.net",
]

RULE = re.compile(r"^\|\|([a-z0-9][a-z0-9.-]*\.[a-z]{2,})\^(?:\$(third-party|document|popup|document,popup|script,third-party))?$")
SUB_TYPES = ["sub_frame", "script", "xmlhttprequest", "image", "media", "stylesheet", "font",
             "ping", "websocket", "object", "other"]
CHUNK = 4000


def read_list(name, src_dir):
    if src_dir:
        with open(os.path.join(src_dir, LISTS[name]), encoding="utf-8") as f:
            return f.read()
    req = urllib.request.Request(BASE + LISTS[name], headers={"User-Agent": "decky-tv-hub-build"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8")


def domains(text):
    out = set()
    for line in text.splitlines():
        m = RULE.match(line.strip())
        if m:
            out.add(m.group(1))
    return out


def selectors(text):
    out = []
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("##") and not re.search(r":-abp-|:has-text|:xpath|:matches|:upward|:remove|:style|[{}]", line):
            out.append(line[2:])
    return sorted(set(out))


def allowed(d):
    return any(d == a or d.endswith("." + a) for a in ALLOW_SITES)


def chunks(items):
    items = sorted(items)
    for i in range(0, len(items), CHUNK):
        yield items[i:i + CHUNK]


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else None
    ads = {d for d in domains(read_list("adservers", src)) | set(EXTRA_ADS) if not allowed(d)}
    pops = {d for d in domains(read_list("popup", src)) if not allowed(d)}

    rules, rid = [], 1
    # 1. Whitelisted services: let their own pages load everything.
    rules.append({
        "id": rid, "priority": 3,
        "action": {"type": "allowAllRequests"},
        "condition": {"requestDomains": ALLOW_SITES, "resourceTypes": ["main_frame", "sub_frame"]},
    })
    rid += 1
    # 2. Ad servers: block every sub-resource.
    for group in chunks(ads):
        rules.append({
            "id": rid, "priority": 1, "action": {"type": "block"},
            "condition": {"requestDomains": group, "resourceTypes": SUB_TYPES},
        })
        rid += 1
    # 3. Page sent to an ad / pop-up network: bounce back.
    for group in chunks(ads | pops):
        rules.append({
            "id": rid, "priority": 2,
            "action": {"type": "redirect", "redirect": {"extensionPath": "/blocked.html"}},
            "condition": {"requestDomains": group, "resourceTypes": ["main_frame"]},
        })
        rid += 1

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(rules, f, separators=(",", ":"))
    hide = selectors(read_list("hide", src))
    with open(CSS_OUT, "w", encoding="utf-8") as f:
        f.write("/* Generated by tools/build_rules.py from EasyList (GPLv3 / CC BY-SA 3.0) */\n")
        for sel in hide:  # one rule per selector: a bad one can't break the rest
            f.write(sel + "{display:none!important}\n")
    print(f"{len(hide)} element-hiding rules -> {os.path.relpath(CSS_OUT)}")
    print(f"{len(ads)} ad servers, {len(pops)} pop-up networks -> {len(rules)} rules in {os.path.relpath(OUT)}")


if __name__ == "__main__":
    main()
