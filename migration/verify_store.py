#!/usr/bin/env python
"""Read a migrated store from the outside, as a shopper's browser would: follow each old Squarespace address to where it lands,
open every new product and collection, and check that each category collection lists its visible products. With --xml it also opens
every imported page and blog post and follows their old addresses.

usage: SHOPIFY_STORE_PASSWORD=... python migration/verify_store.py --base https://NAME.myshopify.com --out out/ [--xml site.xml]
The password is only needed for a development store's password page. Exits 1 on any miss.
"""
import argparse
import csv
import html
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from push_content import read_wxr  # noqa: E402
from squarespace_to_shopify import handle_from  # noqa: E402


def say(text):
    print(text, flush=True)


def retry_wait(header, attempt, cap=60):
    """Seconds to wait after a 429: the server's Retry-After when it is a number, otherwise a growing wait, never above the cap."""
    try:
        wanted = int(float(header))
    except (TypeError, ValueError):
        wanted = 10 * attempt
    return max(1, min(wanted, cap))


def curl(jar, url, follow, stdin=None, extra=()):
    """One request through the curl binary. The storefront answered 429 to Python's own HTTP client and let curl through."""
    with tempfile.TemporaryDirectory() as d:
        head, body = Path(d) / "head", Path(d) / "body"
        cmd = ["curl", "-sS", "--max-time", "30", "-A", "Mozilla/5.0 (migration check)", "-c", jar, "-b", jar, "-D", str(head),
               "-o", str(body), "-w", "%{http_code}\\n%{redirect_url}\\n%{url_effective}", *extra, *(["-L"] if follow else []), url]
        r = subprocess.run(cmd, input=stdin, capture_output=True, text=True, timeout=90)
        if r.returncode:
            raise SystemExit(f"curl failed on {url}: {r.stderr.strip()}")
        code, redirect, final = (r.stdout.split("\n") + ["", ""])[:3]
        waits = re.findall(r"(?im)^retry-after:\s*(\S+)", head.read_text(encoding="utf-8", errors="replace"))
        text = body.read_text(encoding="utf-8", errors="replace") if body.exists() else ""
        where = urllib.parse.urlsplit(final if follow else redirect).path
        return int(code), where, text, waits[-1] if waits else None


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--base", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--pause", type=float, default=2.0, help="seconds between requests")
    ap.add_argument("--xml", help="the WordPress export, to check the pages and blog posts too")
    ap.add_argument("--blog-title", default="News")
    a = ap.parse_args(argv)
    tmp = tempfile.TemporaryDirectory()
    jar = str(Path(tmp.name) / "cookies.txt")

    def status(follow, path, tries=6):
        for attempt in range(1, tries + 1):
            time.sleep(a.pause)  # a development storefront answers 429 to a burst
            code, where, text, retry = curl(jar, a.base + path, follow)
            if code != 429 or attempt == tries:
                return code, where, text
            wait = retry_wait(retry, attempt)
            say(f"  429 on {path}, waiting {wait} s (attempt {attempt} of {tries})")
            time.sleep(wait)

    password = os.environ.get("SHOPIFY_STORE_PASSWORD")
    if password:  # the password goes in on stdin, so it never shows in a process list
        curl(jar, a.base + "/password", False, stdin=password,
             extra=["--data-urlencode", "form_type=storefront_password", "--data-urlencode", "password@-"])

    if status(True, "/")[1] == "/password":
        say("the store still shows its password page: set SHOPIFY_STORE_PASSWORD")
        tmp.cleanup()
        return 1
    failures, checked = [], 0
    out = Path(a.out)
    with open(out / "redirects.csv", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            code, where, _ = status(False, row["Redirect from"])
            checked += 1
            end_code, end_path, _ = status(True, row["Redirect from"])  # a password page also answers 200, so the path counts too
            say(f"{code} {row['Redirect from']} -> {where} (ends {end_code} at {end_path})")
            if code != 301 or where != row["Redirect to"] or end_code != 200 or end_path != row["Redirect to"]:
                failures.append(row["Redirect from"])
    for col in json.loads((out / "collections.json").read_text(encoding="utf-8")):
        code, landed, body = status(True, f"/collections/{col['handle']}")
        with open(out / "shopify-products.csv", encoding="utf-8", newline="") as f:
            visible = {r["URL handle"] for r in csv.DictReader(f) if r["Status"] == "active"}
        want = [h for h in col["products"] if h in visible]
        missing = [h for h in want if not re.search(rf'/products/{re.escape(h)}(?![a-z0-9-])', body)]
        checked += 1
        say(f"{code} /collections/{col['handle']}: {len(want) - len(missing)} of {len(want)} visible products listed")
        if code != 200 or missing or landed != f"/collections/{col['handle']}":
            failures.append(col["handle"])
    with open(out / "shopify-products.csv", encoding="utf-8", newline="") as f:
        heads = [r for r in csv.DictReader(f) if r["Title"]]
    for r in heads:
        code, landed, _ = status(True, f"/products/{r['URL handle']}")
        expected = 200 if r["Status"] == "active" else 404
        checked += 1
        say(f"{code} /products/{r['URL handle']} (expected {expected})")
        if code != expected or (code == 200 and landed != f"/products/{r['URL handle']}"):
            failures.append(r["URL handle"])
    for item in read_wxr(a.xml)[0] if a.xml else []:
        target = (f"/pages/{item['handle']}" if item["kind"] == "page"
                  else f"/blogs/{handle_from(a.blog_title)}/{item['handle']}")
        code, landed, body = status(True, target)
        checked += 1
        found = item["title"] in html.unescape(body)
        say(f"{code} {target} (title {'shown' if found else 'MISSING'})")
        if code != 200 or landed != target or not found:
            failures.append(target)
        if item["path"] not in ("", "/") and item["path"] != target:
            code, where, _ = status(False, item["path"])
            checked += 1
            say(f"{code} {item['path']} -> {where}")
            if code != 301 or where != target:
                failures.append(item["path"])
    tmp.cleanup()
    say(f"{checked - len(failures)} of {checked} checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
