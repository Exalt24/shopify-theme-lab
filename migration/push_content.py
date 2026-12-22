#!/usr/bin/env python
"""Create what the product CSV cannot carry, through the Shopify Admin GraphQL API: a smart collection per Squarespace category,
the pages and blog posts from Squarespace's WordPress XML export, and the URL redirects. Run it after the product CSV import.

Squarespace exports layout pages and one blog as a WordPress .xml file (https://support.squarespace.com/hc/en-us/articles/206566687);
store pages, index pages, product blocks, style and custom code are not in it and are moved by hand.

usage: SHOPIFY_ADMIN_TOKEN=... python migration/push_content.py --shop NAME.myshopify.com [--collections out/collections.json]
       [--xml site.xml] [--redirects out/redirects.csv] [--blog-title News]
       [--products out/shopify-products.csv --location NAME] [--check]
With --products it also sets the stock numbers at one location (in the table that line reads "stock created").
It creates only what is missing (matched by handle or by redirect path), so a second run changes nothing. --check reads and writes nothing.
"""
import argparse
import csv
import json
import os
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).parent))
from squarespace_to_shopify import handle_from, redirectable  # noqa: E402

API = "2025-10"
NS = {"wp": "http://wordpress.org/export/1.2/", "content": "http://purl.org/rss/1.0/modules/content/"}


def gql(shop, token, query, variables=None):
    base = os.environ.get("SHOPIFY_API_BASE") or f"https://{shop}"  # SHOPIFY_API_BASE exists only so the test can point at a stand-in
    req = urllib.request.Request(
        f"{base}/admin/api/{API}/graphql.json",
        data=json.dumps({"query": query, "variables": variables or {}}).encode(),
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = json.load(r)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"HTTP {e.code} from the Admin API: {e.read().decode(errors='replace')[:300]}")
    if body.get("errors"):
        raise SystemExit(f"GraphQL errors: {json.dumps(body['errors'][:2])}")
    return body["data"]


def read_wxr(path):
    """Published pages and posts of a WordPress export. Attachments, drafts and anything with no slug are left out and counted."""
    items, skipped = [], []
    for item in ET.parse(path).getroot().find("channel").findall("item"):
        kind = item.findtext("wp:post_type", "", NS)
        title = (item.findtext("title") or "").strip()
        old = urlsplit(item.findtext("link") or "").path
        slug = item.findtext("wp:post_name", "", NS) or old.rstrip("/").split("/")[-1]
        if kind not in ("page", "post") or item.findtext("wp:status", "", NS) != "publish" or not handle_from(slug):
            skipped.append(f"{kind or 'item'} {title!r}")
            continue
        items.append({"kind": kind, "title": title, "handle": handle_from(slug), "path": old,
                      "body": item.findtext("content:encoded", "", NS)})
    return items, skipped


def checked(data, key):
    errors = data[key]["userErrors"]
    if errors:
        raise SystemExit(f"{key} refused: {errors}")
    return data[key]


def find(shop, token, field, query):
    return gql(shop, token, f"query($q:String!){{ {field}(first:5, query:$q){{ nodes{{ id handle }} }} }}", {"q": query})[field]["nodes"]


def ensure_collection(shop, token, col, check):
    if any(n["handle"] == col["handle"] for n in find(shop, token, "collections", f"handle:{col['handle']}")):
        return "there"
    if check:
        return "missing"
    made = checked(gql(shop, token, """mutation($i:CollectionInput!){ collectionCreate(input:$i){ collection{ id } userErrors{ message } } }""",
                       {"i": {"title": col["title"], "handle": col["handle"], "ruleSet": {
                           "appliedDisjunctively": False, "rules": [{"column": "TAG", "relation": "EQUALS", "condition": col["tag"]}]}}}),
                   "collectionCreate")["collection"]["id"]
    publish(shop, token, "smart_collections", "smart_collection", made)
    return "created"


def publish(shop, token, path, key, gid):
    """REST published=true: the GraphQL publish mutation needs a scope this app does not have, and an unpublished collection is a 404."""
    base = os.environ.get("SHOPIFY_API_BASE") or f"https://{shop}"
    num = int(gid.rsplit("/", 1)[-1])
    req = urllib.request.Request(f"{base}/admin/api/{API}/{path}/{num}.json", data=json.dumps({key: {"id": num, "published": True}}).encode(),
                                 headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"}, method="PUT")
    with urllib.request.urlopen(req, timeout=60) as r:
        r.read()


def ensure_page(shop, token, page, check):
    if any(n["handle"] == page["handle"] for n in find(shop, token, "pages", f"handle:{page['handle']}")):
        return "there"
    if check:
        return "missing"
    checked(gql(shop, token, "mutation($p:PageCreateInput!){ pageCreate(page:$p){ page{ id } userErrors{ message } } }",
                {"p": {"title": page["title"], "handle": page["handle"], "body": page["body"], "isPublished": True}}), "pageCreate")
    return "created"


def ensure_blog(shop, token, title, check):
    handle = handle_from(title)
    for n in find(shop, token, "blogs", f"handle:{handle}"):
        if n["handle"] == handle:
            return n["id"], handle
    if check:
        return None, handle
    made = checked(gql(shop, token, "mutation($b:BlogCreateInput!){ blogCreate(blog:$b){ blog{ id } userErrors{ message } } }",
                       {"b": {"title": title, "handle": handle}}), "blogCreate")
    return made["blog"]["id"], handle


def ensure_article(shop, token, blog_id, post, check):
    if any(n["handle"] == post["handle"] for n in find(shop, token, "articles", f"handle:{post['handle']}")):
        return "there"
    if check:
        return "missing"
    checked(gql(shop, token, "mutation($a:ArticleCreateInput!){ articleCreate(article:$a){ article{ id } userErrors{ message } } }",
                {"a": {"blogId": blog_id, "title": post["title"], "handle": post["handle"], "body": post["body"],
                       "isPublished": True, "author": {"name": "Imported from Squarespace"}}}), "articleCreate")
    return "created"


def ensure_stock(shop, token, csv_path, location_name, check):
    """Set the Stock numbers at one location. Shopify's product CSV fills Inventory quantity only on a store with a single location
    (its own help page says so), so on a store with two or more the import leaves every quantity at 0."""
    with open(csv_path, encoding="utf-8", newline="") as f:
        wanted = [(r["SKU"], int(r["Inventory quantity"])) for r in csv.DictReader(f) if r["Inventory tracker"] == "shopify"]
    nodes = gql(shop, token, "{ locations(first:20){ nodes{ id name } } }")["locations"]["nodes"]
    location = next((n for n in nodes if n["name"] == location_name), None)
    if not location:
        raise SystemExit(f"no location called {location_name!r}; this store has: {', '.join(n['name'] for n in nodes)}")
    out = []
    for sku, qty in wanted:
        if not sku:
            out.append(("stock", "(no SKU)", "refused: set it by hand, a variant without a SKU cannot be matched"))
            continue
        found = gql(shop, token, """query($q:String!, $l:ID!){ productVariants(first:5, query:$q){ nodes{ sku inventoryItem{ id
            inventoryLevel(locationId:$l){ quantities(names:["available"]){ quantity } } } } } }""", {"q": f"sku:'{sku}'", "l": location["id"]})
        matches = [n for n in found["productVariants"]["nodes"] if n["sku"] == sku]
        if len(matches) != 1:
            out.append(("stock", sku, f"refused: {len(matches)} variants carry this SKU"))
            continue
        item = matches[0]["inventoryItem"]
        level = item["inventoryLevel"]
        if level and level["quantities"][0]["quantity"] == qty:
            out.append(("stock", sku, "there"))
            continue
        if check:
            out.append(("stock", sku, "missing"))
            continue
        if not level:
            checked(gql(shop, token, "mutation($i:ID!, $l:ID!){ inventoryActivate(inventoryItemId:$i, locationId:$l){ userErrors{ message } } }",
                        {"i": item["id"], "l": location["id"]}), "inventoryActivate")
        checked(gql(shop, token, "mutation($in:InventorySetQuantitiesInput!){ inventorySetQuantities(input:$in){ userErrors{ message } } }",
                    {"in": {"name": "available", "reason": "correction", "ignoreCompareQuantity": True,
                            "quantities": [{"inventoryItemId": item["id"], "locationId": location["id"], "quantity": qty}]}}),
                "inventorySetQuantities")
        out.append(("stock", sku, "created"))
    return out


def ensure_redirect(shop, token, old, new, check):
    nodes = gql(shop, token, "query($q:String!){ urlRedirects(first:5, query:$q){ nodes{ path target } } }", {"q": f"path:{old}"})["urlRedirects"]["nodes"]
    for n in nodes:
        if n["path"] == old:
            return "there" if n["target"] == new else f"points at {n['target']}, left alone"
    if check:
        return "missing"
    made = gql(shop, token, "mutation($r:UrlRedirectInput!){ urlRedirectCreate(urlRedirect:$r){ userErrors{ message } } }",
               {"r": {"path": old, "target": new}})["urlRedirectCreate"]["userErrors"]
    return f"refused: {made[0]['message']}" if made else "created"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--shop", required=True)
    ap.add_argument("--collections")
    ap.add_argument("--xml")
    ap.add_argument("--redirects")
    ap.add_argument("--products", help="the converted product CSV, to set stock numbers after the import")
    ap.add_argument("--location", help="the location that holds the stock (needed with --products)")
    ap.add_argument("--blog-title", default="News")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    token = os.environ.get("SHOPIFY_ADMIN_TOKEN")
    if not token:
        raise SystemExit("set SHOPIFY_ADMIN_TOKEN")
    if a.products and not a.location:
        raise SystemExit("--products needs --location")
    results, redirects = [], []
    if a.products:
        results += ensure_stock(a.shop, token, a.products, a.location, a.check)
    if a.collections:
        for col in json.loads(Path(a.collections).read_text(encoding="utf-8")):
            results.append(("collection", col["handle"], ensure_collection(a.shop, token, col, a.check)))
    if a.redirects:
        with open(a.redirects, encoding="utf-8", newline="") as f:
            redirects = [(r["Redirect from"], r["Redirect to"]) for r in csv.DictReader(f)]
    if a.xml:
        items, skipped = read_wxr(a.xml)
        blog_id, blog_handle = (None, "")
        if any(i["kind"] == "post" for i in items):
            blog_id, blog_handle = ensure_blog(a.shop, token, a.blog_title, a.check)
        for item in items:
            if item["kind"] == "page":
                results.append(("page", item["handle"], ensure_page(a.shop, token, item, a.check)))
                target = f"/pages/{item['handle']}"
            else:
                status = ensure_article(a.shop, token, blog_id, item, a.check) if blog_id or not a.check else "missing"
                results.append(("post", item["handle"], status))
                target = f"/blogs/{blog_handle}/{item['handle']}"
            if item["path"] not in ("", "/") and item["path"] != target:
                if redirectable(item["path"]):
                    redirects.append((item["path"], target))
                else:
                    results.append(("redirect", item["path"], "Shopify cannot redirect this prefix"))
        results += [("skipped", s, "not a published page or post") for s in skipped]
    for old, new in redirects:
        results.append(("redirect", f"{old} -> {new}", ensure_redirect(a.shop, token, old, new, a.check)))
    for kind, name, status in results:
        print(f"{kind:10} {status:10} {name}")
    bad = [r for r in results if r[2].startswith(("missing", "refused", "points at"))]
    print(f"{len(results)} items, {sum(1 for r in results if r[2] == 'created')} created, {len(bad)} missing or refused")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
