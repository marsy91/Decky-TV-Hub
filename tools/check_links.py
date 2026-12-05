#!/usr/bin/env python3
"""Checks every built-in link: extension/catalog.json, Local TV lists
(extension/data/local-presets.json) and Home headline feeds (home-tab.js).

    python3 tools/check_links.py

OK      the page loaded
LIVE    a YouTube /live link is streaming right now
GEO     the site sent us to an "outside the UK" page (fine if you're in the UK)
BLOCKED the site refuses or stalls scripts (403/timeout); open it in the browser to check
FAIL    the page is gone or broken - fix or remove it
Exits with 1 if anything FAILs.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
EXT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "extension")
CATALOG = os.path.join(EXT, "catalog.json")


def check(item):
    url = item["url"]
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en-GB,en;q=0.9"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            final = resp.geturl()
            body = resp.read(3_000_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        if e.code in (403, 405, 406, 429, 503):  # bot checks (e.g. Cloudflare)
            return "BLOCKED", f"HTTP {e.code}"
        return "FAIL", f"HTTP {e.code}"
    except TimeoutError:
        return "BLOCKED", "timed out (some sites stall scripts)"
    except Exception as e:  # DNS, TLS, connection refused
        if isinstance(getattr(e, "reason", None), TimeoutError):
            return "BLOCKED", "timed out (some sites stall scripts)"
        return "FAIL", type(e).__name__ + ": " + str(e)[:80]

    if re.search(r"geo-?restrict|outside[- ]the[- ]uk|not available in your (country|region)", final + body[:20000], re.I):
        return "GEO", final
    if item.get("feed"):
        if re.search(r"<(rss|feed|rdf:RDF)[\s>]", body[:5000]) and "<item" in body or "<entry" in body:
            return "OK", ""
        return "FAIL", "not a news feed any more"
    if item.get("live"):
        if re.search(r'"isLiveNow":true|"isLive":true', body):
            return "LIVE", ""
        return "FAIL", "not streaming right now"
    return "OK", final if final.rstrip("/") != url.rstrip("/") else ""


def main():
    with open(CATALOG, encoding="utf-8") as f:
        catalog = json.load(f)
    items = [(tab["title"], it) for tab in catalog["tabs"] for sec in tab["sections"] for it in sec["items"]]
    with open(os.path.join(EXT, "data", "local-presets.json"), encoding="utf-8") as f:
        items += [("Local TV " + code, it) for code, p in json.load(f).items() for it in p["items"]]
    with open(os.path.join(EXT, "home-tab.js"), encoding="utf-8") as f:
        home = f.read()
    feeds = home[home.index("FEEDS"):]
    for url in dict.fromkeys(re.findall(r"https?://[^'\"\s]+", feeds[:feeds.index("};")])):
        items.append(("Home feed", {"name": url.split("/")[2], "url": url, "feed": True}))
    seen = set()
    items = [t for t in items if not (t[1]["url"] in seen or seen.add(t[1]["url"]))]
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda t: check(t[1]), items))
    failed = 0
    for (tab, item), (status, info) in zip(items, results):
        failed += status == "FAIL"
        print(f"{status:8} {tab:14} {item['name']:22} {item['url']}" + (f"  ({info})" if info else ""))
    print(f"\n{len(items)} links, {failed} failed.")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
