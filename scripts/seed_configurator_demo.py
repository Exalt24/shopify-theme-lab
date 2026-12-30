#!/usr/bin/env python
# LIFESPAN: permanent
"""Seed the development store for two store operations: a product with size, module and colour options plus add-ons for
sections/product-configurator.liquid, and a discount code with its start and end already set, so it switches itself off.

usage: SHOPIFY_ADMIN_TOKEN=... python scripts/seed_configurator_demo.py
Safe to run again: the products are written by handle, and an existing code is left alone. Refuses any shop but the
development store.
"""
import os
import sys

from seed_faq_metaobjects import SHOP, gql, must

CODE = "JANUARY10"
STARTS, ENDS = "2027-01-04T05:00:00Z", "2027-01-11T05:00:00Z"  # midnight US Eastern, one week
SIZES = {"Small": 400, "Medium": 480, "Large": 560}
ADD_ONS = [("modular-box-lock", "Cylinder lock", "45.00"), ("modular-box-install", "Installation", "150.00")]

PRODUCT_SET = """mutation($input:ProductSetInput!,$id:ProductSetIdentifiers){ productSet(synchronous:true, input:$input, identifier:$id){
  product{ id handle variants(first:30){ nodes{ id title price } } } userErrors{ field message } } }"""


def upsert(token, handle, title, options, variants, suffix=None, metafields=None):
    data = {"handle": handle, "title": title, "status": "ACTIVE",
            "productOptions": [{"name": n, "values": [{"name": v} for v in values]} for n, values in options],
            "variants": [{"optionValues": [{"optionName": n, "name": v} for n, v in chosen], "price": price, "inventoryPolicy": "CONTINUE"} for chosen, price in variants]}
    if suffix:
        data["templateSuffix"] = suffix
    if metafields:
        data["metafields"] = metafields
    return must(gql(token, PRODUCT_SET, {"input": data, "id": {"handle": handle}})["productSet"])["product"]


def publish(token, gid):
    import json
    import urllib.request

    numeric = gid.rsplit("/", 1)[-1]
    req = urllib.request.Request(f"https://{SHOP}/admin/api/2025-10/products/{numeric}.json", method="PUT",
                                 data=json.dumps({"product": {"id": int(numeric), "published": True}}).encode(),
                                 headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"})
    urllib.request.urlopen(req, timeout=60).close()


def main():
    token = os.environ.get("SHOPIFY_ADMIN_TOKEN")
    if not token:
        sys.exit("set SHOPIFY_ADMIN_TOKEN (dev store admin token)")
    shop = gql(token, "{ shop { myshopifyDomain plan { partnerDevelopment } } }")["shop"]
    if shop["myshopifyDomain"] != SHOP or not shop["plan"]["partnerDevelopment"]:
        sys.exit("refusing: this script seeds the development store only")

    add_ons = []
    for handle, title, price in ADD_ONS:
        product = upsert(token, handle, title, [("Title", ["Default Title"])], [([("Title", "Default Title")], price)])
        publish(token, product["id"])
        add_ons.append(product["id"])
        print("add-on:", product["handle"])

    modules, colors = ["1", "2", "3"], ["Charcoal", "Coffee"]
    variants = [([("Size", s), ("Modules", m), ("Color", c)], f"{base * int(m)}.00") for s, base in SIZES.items() for m in modules for c in colors]
    import json

    box = upsert(token, "modular-storage-box", "Modular Storage Box", [("Size", list(SIZES)), ("Modules", modules), ("Color", colors)], variants,
                 suffix="configurator", metafields=[{"namespace": "custom", "key": "add_ons", "type": "list.product_reference", "value": json.dumps(add_ons)}])
    publish(token, box["id"])
    print("product:", box["handle"], len(box["variants"]["nodes"]), "variants")

    if gql(token, "query($c:String!){ codeDiscountNodeByCode(code:$c){ id } }", {"c": CODE})["codeDiscountNodeByCode"]:
        print("discount:", CODE, "already there")
        return
    must(gql(token, """mutation($d:DiscountCodeBasicInput!){ discountCodeBasicCreate(basicCodeDiscount:$d){ codeDiscountNode{ id } userErrors{ field message } } }""",
             {"d": {"title": CODE, "code": CODE, "startsAt": STARTS, "endsAt": ENDS, "context": {"all": "ALL"},
                    "customerGets": {"value": {"percentage": 0.1}, "items": {"all": True}}, "appliesOncePerCustomer": True}})["discountCodeBasicCreate"])
    print("discount:", CODE, STARTS, "to", ENDS)


if __name__ == "__main__":
    main()
