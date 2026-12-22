#!/usr/bin/env python
"""Read a migrated store from the outside, as a shopper's browser would: follow each old Squarespace address to where it lands,
open every new product, collection and page, and count the products each category collection holds.

usage: SHOPIFY_STORE_PASSWORD=... python migration/verify_store.py --base https://NAME.myshopify.com --out out/
The password is only needed for a development store's password page. Exits 1 on any miss.
"""
import argparse
import csv
import http.cookiejar
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


class NoFollow(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--base", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    jar = urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    follow = urllib.request.build_opener(jar)
    still = urllib.request.build_opener(jar, NoFollow)

    for o in (follow, still):
        o.addheaders = [("User-Agent", "Mozilla/5.0 (migration check)")]

    def status(opener, path, tries=4):
        time.sleep(1.5)  # a development storefront answers 429 to a burst
        try:
            with opener.open(a.base + path, timeout=60) as r:
                return r.status, urllib.parse.urlsplit(r.geturl()).path, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code == 429 and tries > 1:
                time.sleep(int(e.headers.get("Retry-After") or 20))
                return status(opener, path, tries - 1)
            return e.code, urllib.parse.urlsplit(e.headers.get("Location") or "").path, ""

    password = os.environ.get("SHOPIFY_STORE_PASSWORD")
    if password:
        follow.open(a.base + "/password", urllib.parse.urlencode({"form_type": "storefront_password", "password": password}).encode(), timeout=60).read()

    failures, checked = [], 0
    out = Path(a.out)
    with open(out / "redirects.csv", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            code, where, _ = status(still, row["Redirect from"])
            checked += 1
            end_code = status(follow, row["Redirect from"])[0]
            print(f"{code} {row['Redirect from']} -> {where} ({end_code})")
            if code != 301 or where != row["Redirect to"] or end_code != 200:
                failures.append(row["Redirect from"])
    for col in json.loads((out / "collections.json").read_text(encoding="utf-8")):
        code, _, body = status(follow, f"/collections/{col['handle']}")
        with open(out / "shopify-products.csv", encoding="utf-8", newline="") as f:
            visible = {r["URL handle"] for r in csv.DictReader(f) if r["Status"] == "active"}
        want = [h for h in col["products"] if h in visible]
        missing = [h for h in want if f"/products/{h}" not in body]
        checked += 1
        print(f"{code} /collections/{col['handle']}: {len(want) - len(missing)} of {len(want)} visible products listed")
        if code != 200 or missing:
            failures.append(col["handle"])
    with open(out / "shopify-products.csv", encoding="utf-8", newline="") as f:
        heads = [r for r in csv.DictReader(f) if r["Title"]]
    for r in heads:
        code = status(follow, f"/products/{r['URL handle']}")[0]
        expected = 200 if r["Status"] == "active" else 404
        checked += 1
        print(f"{code} /products/{r['URL handle']} (expected {expected})")
        if code != expected:
            failures.append(r["URL handle"])
    print(f"{checked - len(failures)} of {checked} checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
