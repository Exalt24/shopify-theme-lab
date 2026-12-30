#!/usr/bin/env python
# LIFESPAN: permanent
"""Create the FAQ metaobject definition and its entries on the development store (sections/faq-metaobjects.liquid reads them).

usage: SHOPIFY_ADMIN_TOKEN=... python scripts/seed_faq_metaobjects.py [--check]
Needs write_metaobject_definitions and write_metaobjects. Creates the definition once (storefront access PUBLIC_READ, without
which the theme reads nothing and shows no error), then upserts each entry by handle, so a second run changes nothing but the
text you edited below. Refuses any shop but the development store. Also creates a page using the page.faq template.
"""
import argparse
import json
import os
import sys
import urllib.request

API = "2025-10"
SHOP = "dac-dev-store.myshopify.com"
TYPE = "faq_item"
FIELDS = [("question", "Question", "single_line_text_field"), ("answer", "Answer", "multi_line_text_field"), ("position", "Position", "number_integer")]
ENTRIES = [
    ("waxing", 1, "How often should I wax my board?", "Every three to five days of riding, or sooner when the base looks grey and dry near the edges."),
    ("board-size", 2, "What board length should I pick?", "Start between your chin and your nose.\nA shorter board turns more easily, a longer one is steadier at speed."),
    ("shipping", 3, "When does my order ship?", "Orders placed on a working day leave the warehouse within two working days."),
]


def gql(token, query, variables=None):
    base = os.environ.get("SHOPIFY_API_BASE") or f"https://{SHOP}"  # SHOPIFY_API_BASE exists only so the test can point at a stand-in server
    req = urllib.request.Request(
        f"{base}/admin/api/{API}/graphql.json",
        data=json.dumps({"query": query, "variables": variables or {}}).encode(),
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        body = json.load(r)
    if body.get("errors"):
        raise SystemExit(f"GraphQL errors: {body['errors'][:2]}")
    return body["data"]


def must(result):
    if result.get("userErrors"):
        raise SystemExit(f"userErrors: {result['userErrors']}")
    return result


def definition(token):
    return gql(token, 'query($t:String!){ metaobjectDefinitionByType(type:$t){ id type access{ storefront } } }', {"t": TYPE})["metaobjectDefinitionByType"]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="read only: report what exists")
    a = ap.parse_args(argv)
    token = os.environ.get("SHOPIFY_ADMIN_TOKEN")
    if not token:
        sys.exit("set SHOPIFY_ADMIN_TOKEN (dev store admin token)")
    shop = gql(token, "{ shop { myshopifyDomain plan { partnerDevelopment } } }")["shop"]
    if shop["myshopifyDomain"] != SHOP or not shop["plan"]["partnerDevelopment"]:
        sys.exit("refusing: this script seeds the development store only")

    found = definition(token)
    if not found and not a.check:
        fields = [{"key": k, "name": n, "type": t} for k, n, t in FIELDS]
        must(gql(token, """mutation($d:MetaobjectDefinitionCreateInput!){ metaobjectDefinitionCreate(definition:$d){ metaobjectDefinition{ id } userErrors{ field message } } }""",
                 {"d": {"type": TYPE, "name": "FAQ item", "displayNameKey": "question", "access": {"storefront": "PUBLIC_READ"}, "fieldDefinitions": fields}})["metaobjectDefinitionCreate"])
        found = definition(token)
    print("definition:", found)
    if a.check:
        nodes = gql(token, 'query($t:String!){ metaobjects(type:$t, first:50){ nodes{ handle } } }', {"t": TYPE})["metaobjects"]["nodes"]
        print("entries:", [n["handle"] for n in nodes])
        return

    for handle, position, question, answer in ENTRIES:
        values = {"question": question, "answer": answer, "position": str(position)}
        out = must(gql(token, """mutation($h:MetaobjectHandleInput!,$m:MetaobjectUpsertInput!){ metaobjectUpsert(handle:$h, metaobject:$m){ metaobject{ handle updatedAt } userErrors{ field message } } }""",
                       {"h": {"type": TYPE, "handle": handle}, "m": {"fields": [{"key": k, "value": v} for k, v in values.items()]}})["metaobjectUpsert"])
        print("entry:", out["metaobject"]["handle"], out["metaobject"]["updatedAt"])

    pages = gql(token, '{ pages(first:100){ nodes{ handle } } }')["pages"]["nodes"]
    if not any(p["handle"] == "faq-demo" for p in pages):
        out = must(gql(token, """mutation($p:PageCreateInput!){ pageCreate(page:$p){ page{ handle templateSuffix } userErrors{ field message } } }""",
                       {"p": {"title": "Questions", "handle": "faq-demo", "templateSuffix": "faq", "isPublished": True, "body": ""}})["pageCreate"])
        print("page:", out["page"])


if __name__ == "__main__":
    main()
