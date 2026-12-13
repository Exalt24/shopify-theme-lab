#!/usr/bin/env python
# LIFESPAN: permanent
"""Seed the dev store with the product the single product landing section reads.

Dev store only (dac-dev-store, synthetic data). It creates what is missing and re-applies the prices and the template on every run:
  - a product "Board Wax Pack" (handle board-wax-pack) with one option, Pack, and three variants: 1 pack 25.00, 2 packs 45.00 (compare at 50.00),
    4 packs 80.00, so the picker has a saving to work out and one pack with a struck compare at price
  - its picture, copied from the picture of the sample product Selling Plans Ski Wax already on the store
  - its template suffix set to "landing" (templates/product.landing.json)
  - published to the Online Store channel through REST `published: true`, because the create call does not publish and the storefront then
    answers a 404 that looks exactly like a broken theme
Nothing is deleted and no other product, price or stock is changed.

usage: SHOPIFY_ADMIN_TOKEN=... python scripts/seed_landing_demo.py [--shop dac-dev-store.myshopify.com] [--check]
--check only reads and reports what exists.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from seed_sale_demo import gql, must, product_by_handle, rest_publish  # noqa: E402

HANDLE = "board-wax-pack"
SOURCE_PICTURE_HANDLE = "selling-plans-ski-wax"
PACKS = [("1 pack", "25.00", None), ("2 packs", "45.00", "50.00"), ("4 packs", "80.00", None)]

READ = """query($h:String!){ productByHandle(handle:$h){
  id handle title templateSuffix publishedAt
  variants(first:10){ nodes{ id title price compareAtPrice selectedOptions{ name value } } }
  media(first:5){ nodes{ id } } } }"""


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

    have = gql(shop, token, READ, {"h": HANDLE})["productByHandle"]
    print("product:", json.dumps(have) if have else None)
    if a.check:
        return

    if not have:
        source = gql(
            shop,
            token,
            'query($h:String!){ productByHandle(handle:$h){ featuredMedia{ ... on MediaImage { image{ url altText } } } } }',
            {"h": SOURCE_PICTURE_HANDLE},
        )["productByHandle"]
        image = ((source or {}).get("featuredMedia") or {}).get("image")
        media = [{"originalSource": image["url"], "mediaContentType": "IMAGE", "alt": "A bar of board wax"}] if image else []
        created = must(
            gql(
                shop,
                token,
                """mutation($p:ProductCreateInput!, $m:[CreateMediaInput!]){
                  productCreate(product:$p, media:$m){ product{ id handle } userErrors{ field message } } }""",
                {
                    "p": {
                        "title": "Board Wax Pack",
                        "handle": HANDLE,
                        "status": "ACTIVE",
                        "templateSuffix": "landing",
                        "descriptionHtml": "<p>Sample product on a development store.</p>",
                        "productOptions": [{"name": "Pack", "values": [{"name": p[0]} for p in PACKS]}],
                    },
                    "m": media,
                },
            ),
            "productCreate",
        )["product"]
        print("created:", created)
        have = gql(shop, token, READ, {"h": HANDLE})["productByHandle"]

    # productCreate with productOptions makes only the first variant; the other packs are created here (found by the run: the read back
    # showed one variant). A re-run creates only the packs that are missing.
    wanted = {name: (price, compare) for name, price, compare in PACKS}
    present = {next(o["value"] for o in v["selectedOptions"] if o["name"] == "Pack") for v in have["variants"]["nodes"]}
    missing = [
        {"optionValues": [{"optionName": "Pack", "name": name}], "price": wanted[name][0], "compareAtPrice": wanted[name][1]}
        for name, _, _ in PACKS
        if name not in present
    ]
    if missing:
        must(
            gql(
                shop,
                token,
                """mutation($id:ID!, $v:[ProductVariantsBulkInput!]!){
                  productVariantsBulkCreate(productId:$id, variants:$v){ productVariants{ id } userErrors{ field message } } }""",
                {"id": have["id"], "v": missing},
            ),
            "productVariantsBulkCreate",
        )
        have = gql(shop, token, READ, {"h": HANDLE})["productByHandle"]
    # Prices are applied on every run, so a re-run repairs a variant someone changed.
    updates = []
    for v in have["variants"]["nodes"]:
        pack = next(o["value"] for o in v["selectedOptions"] if o["name"] == "Pack")
        price, compare = wanted[pack]
        updates.append({"id": v["id"], "price": price, "compareAtPrice": compare})
    must(
        gql(
            shop,
            token,
            """mutation($id:ID!, $v:[ProductVariantsBulkInput!]!){
              productVariantsBulkUpdate(productId:$id, variants:$v){ productVariants{ id } userErrors{ field message } } }""",
            {"id": have["id"], "v": updates},
        ),
        "productVariantsBulkUpdate",
    )
    must(
        gql(
            shop,
            token,
            """mutation($i:ProductUpdateInput!){ productUpdate(product:$i){ product{ id } userErrors{ field message } } }""",
            {"i": {"id": have["id"], "templateSuffix": "landing"}},
        ),
        "productUpdate",
    )
    print("published_at:", rest_publish(shop, token, "product", have["id"]))
    print("after:", json.dumps(gql(shop, token, READ, {"h": HANDLE})["productByHandle"]))


if __name__ == "__main__":
    main()
