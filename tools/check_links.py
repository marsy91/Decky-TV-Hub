#!/usr/bin/env python3
"""Checks every link in extension/catalog.json.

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
CATALOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "extension", "catalog.json")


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
    if item.get("live"):
        if re.search(r'"isLiveNow":true|"isLive":true', body):
            return "LIVE", ""
        return "FAIL", "not streaming right now"
    return "OK", final if final.rstrip("/") != url.rstrip("/") else ""


def main():
    with open(CATALOG, encoding="utf-8") as f:
        catalog = json.load(f)
    items = [(tab["title"], it) for tab in catalog["tabs"] for sec in tab["sections"] for it in sec["items"]]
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
