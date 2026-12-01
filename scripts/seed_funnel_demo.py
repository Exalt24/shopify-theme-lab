#!/usr/bin/env python
# LIFESPAN: permanent
"""Seed the dev store with the data the funnel sections read.

Dev store only (dac-dev-store, synthetic data). It creates what is missing and re-applies the quiz tags on every run:
  - product metafield definition  custom.quiz_tags     (list of single line text), read by the quiz section
  - product metafield definition  custom.upsell_offer  (product reference), read by the upsell section
  - quiz tags on seven snowboards (the table the quiz scores against; one of them is sold out on purpose)
  - upsell_offer on The Complete Snowboard, pointing at Selling Plans Ski Wax
  - a smart collection "Board quiz" (every product whose title contains "Snowboard", sorted A to Z)
  - three pages using the new page templates: advertorial-demo, listicle-demo, quiz-demo
Everything is published to the Online Store channel through REST `published: true`, because the create calls do not publish and the
storefront then answers a 404 that looks exactly like a broken theme. Nothing is deleted and no product, price or stock is changed.

usage: SHOPIFY_ADMIN_TOKEN=... python scripts/seed_funnel_demo.py [--shop dac-dev-store.myshopify.com] [--check]
--check only reads and reports what exists.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from seed_sale_demo import gql, must, product_by_handle, rest_publish  # noqa: E402

# handle -> the answers the product fits. Questions: how long riding, where, what to spend, how to ride.
QUIZ_TAGS = {
    "the-complete-snowboard": ["beginner", "groomed", "value", "relaxed"],
    "the-multi-managed-snowboard": ["beginner", "powder", "value", "relaxed"],
    "the-compare-at-price-snowboard": ["intermediate", "groomed", "mid", "relaxed"],
    "the-minimal-snowboard": ["intermediate", "park", "mid", "precise"],
    "the-videographer-snowboard": ["expert", "park", "mid", "precise"],
    "the-collection-snowboard-oxygen": ["expert", "powder", "premium", "precise"],
    # Sold out on the dev store, with the same answers as The Complete Snowboard: the quiz must never recommend it.
    "the-out-of-stock-snowboard": ["beginner", "groomed", "value", "relaxed"],
}
PAGES = [
    ("advertorial-demo", "How to choose a snowboard that fits the way you ride", "advertorial"),
    ("listicle-demo", "4 reasons the right board matters more than the brand", "listicle"),
    ("quiz-demo", "Find your board in four questions", "quiz"),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shop", default="dac-dev-store.myshopify.com")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    token = os.environ.get("SHOPIFY_ADMIN_TOKEN")
    if not token:
        sys.exit("set SHOPIFY_ADMIN_TOKEN (dev store admin token)")
    shop = a.shop
    if shop != "dac-dev-store.myshopify.com":
        sys.exit("refusing: this script seeds the dev store only")

    coll = gql(shop, token, 'query($h:String!){ collectionByHandle(handle:$h){ id } }', {"h": "board-quiz"})["collectionByHandle"]
    pages = gql(shop, token, '{ pages(first:50){ nodes{ id handle templateSuffix } } }')["pages"]["nodes"]
    have_pages = {p["handle"]: p for p in pages}
    print("collection:", coll, "| pages:", {h: (have_pages[h]["templateSuffix"] if h in have_pages else None) for h, _, _ in PAGES})
    if a.check:
        return

    for key, typ, name in [("quiz_tags", "list.single_line_text_field", "Quiz tags"), ("upsell_offer", "product_reference", "Upsell offer")]:
        out = gql(shop, token, """
          mutation($d:MetafieldDefinitionInput!){ metafieldDefinitionCreate(definition:$d){
            createdDefinition{ id } userErrors{ code message } } }""",
            {"d": {"name": name, "namespace": "custom", "key": key, "type": typ, "ownerType": "PRODUCT", "pin": True}})
        errs = [e for e in out["metafieldDefinitionCreate"]["userErrors"] if e["code"] != "TAKEN"]
        if errs:
            sys.exit(f"definition {key} refused: {errs}")
        print("definition", key, "ok")

    sets = []
    for handle, tags in QUIZ_TAGS.items():
        p = product_by_handle(shop, token, handle)
        if not p:
            sys.exit(f"product missing: {handle}")
        sets.append({"ownerId": p["id"], "namespace": "custom", "key": "quiz_tags", "type": "list.single_line_text_field", "value": json.dumps(tags)})
    board = product_by_handle(shop, token, "the-complete-snowboard")
    wax = product_by_handle(shop, token, "selling-plans-ski-wax")
    if not board or not wax:
        sys.exit("the complete snowboard or the ski wax is missing")
    sets.append({"ownerId": board["id"], "namespace": "custom", "key": "upsell_offer", "type": "product_reference", "value": wax["id"]})
    out = gql(shop, token, "mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ metafields{ key } userErrors{ field message } } }", {"m": sets})
    must(out, "metafieldsSet")
    print("metafields set:", len(sets))

    if not coll:
        made = must(gql(shop, token, """
          mutation($c:CollectionInput!){ collectionCreate(input:$c){ collection{ id } userErrors{ field message } } }""",
            {"c": {
                "title": "Board quiz", "handle": "board-quiz", "sortOrder": "ALPHA_ASC",
                "descriptionHtml": "<p>The snowboards the quiz can recommend.</p>",
                "ruleSet": {"appliedDisjunctively": False, "rules": [{"column": "TITLE", "relation": "CONTAINS", "condition": "Snowboard"}]},
            }}), "collectionCreate")
        cid = made["collection"]["id"]
        print("collection created", cid, "published_at", rest_publish(shop, token, "collection", cid))

    for handle, title, suffix in PAGES:
        if handle in have_pages:
            continue
        made = must(gql(shop, token, """
          mutation($p:PageCreateInput!){ pageCreate(page:$p){ page{ id handle } userErrors{ message } } }""",
            {"p": {"title": title, "handle": handle, "templateSuffix": suffix, "body": "", "isPublished": True}}), "pageCreate")
        print("page created", made["page"])


if __name__ == "__main__":
    main()
