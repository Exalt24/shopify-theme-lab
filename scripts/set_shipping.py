#!/usr/bin/env python
# LIFESPAN: permanent
"""Set two shipping rates on a store's general delivery profile through the Admin GraphQL API, then read them back.

In the zone named by --zone of the general (default) delivery profile it keeps two rates this script owns, found by name:
  - "Flat rate"               a flat price, for orders up to one cent under the free shipping threshold
  - "Free shipping over 50"   price 0, for orders whose subtotal is at or over the threshold (the number in the name follows --free-over)
The other rates in the profile (Standard, Express, the international ones) are never touched. A rate that is missing is created, a rate with
a different price or threshold is deleted and created again, a rate that already matches is left alone, so a second run changes nothing and says so.
After any change the profile is read again and the script exits 1 if the live rates differ from what was asked for.

Needs an Admin API token with read_shipping and write_shipping. The store domain is never assumed: --shop is required.

usage: SHOPIFY_ADMIN_TOKEN=... python scripts/set_shipping.py --shop dac-dev-store.myshopify.com [--flat 4.99] [--free-over 50] [--currency USD] [--zone Domestic] [--check]
--check only reads and reports (exit 1 if the rates are not as asked).
"""
import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from decimal import Decimal, InvalidOperation

API = "2025-10"
FLAT_NAME = "Flat rate"
OWN_FREE = re.compile(r"Free shipping over [0-9.]+")  # the names this script gives its free shipping rate, whatever the threshold was
CENT = Decimal("0.01")

READ = """query{ deliveryProfiles(first:10){ nodes{ id name default
  profileLocationGroups{ locationGroup{ id } locationGroupZones(first:20){ nodes{ zone{ id name }
    methodDefinitions(first:50){ nodes{ id name active
      rateProvider{ __typename ... on DeliveryRateDefinition{ price{ amount currencyCode } } }
      methodConditions{ field operator conditionCriteria{ __typename ... on MoneyV2{ amount currencyCode } } } } } } } } } } }"""

UPDATE = """mutation($id:ID!, $p:DeliveryProfileInput!){
  deliveryProfileUpdate(id:$id, profile:$p){ profile{ id } userErrors{ field message } } }"""


def gql(shop, token, query, variables=None):
    base = os.environ.get("SHOPIFY_API_BASE") or f"https://{shop}"  # SHOPIFY_API_BASE exists only so the test can point at a stand-in server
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


def money(value):
    return Decimal(str(value)).quantize(CENT)


def read_zone(shop, token, zone_name):
    """Return (profile id, location group id, zone id, {rate name: [rate rows]}) for the general profile and the named zone."""
    nodes = gql(shop, token, READ)["deliveryProfiles"]["nodes"]
    profile = next((p for p in nodes if p["default"]), None)
    if not profile:
        raise SystemExit("no general (default) delivery profile found")
    zones = []
    for group in profile["profileLocationGroups"]:
        for z in group["locationGroupZones"]["nodes"]:
            zones.append((group["locationGroup"]["id"], z))
    for group_id, z in zones:
        if z["zone"]["name"] == zone_name:
            rates = {}
            for m in z["methodDefinitions"]["nodes"]:
                rate = m["rateProvider"]
                if rate.get("__typename") != "DeliveryRateDefinition":
                    continue  # a carrier calculated rate has no flat price: not ours, left alone
                # Shopify stores a rate with only an upper bound as a range and reports an implicit lower bound of 0.00 next to it
                # (found by the first live run, whose read back differed); that bound is not a condition anyone asked for.
                cond = sorted(
                    (c["field"], c["operator"], money(c["conditionCriteria"]["amount"]))
                    for c in m["methodConditions"]
                    if c["conditionCriteria"]["__typename"] == "MoneyV2"
                    and not (c["operator"] == "GREATER_THAN_OR_EQUAL_TO" and money(c["conditionCriteria"]["amount"]) == 0)
                )
                rates.setdefault(m["name"], []).append(
                    {"id": m["id"].split("?")[0], "active": m["active"], "price": money(rate["price"]["amount"]), "currency": rate["price"]["currencyCode"], "conditions": cond}
                )
            return profile["id"], group_id, z["zone"]["id"], rates
    raise SystemExit(f"no zone named {zone_name!r} in the general profile; zones are: {[z['zone']['name'] for _, z in zones]}")


def free_name(free_over):
    return f"Free shipping over {free_over:f}".rstrip("0").rstrip(".")


def wanted(flat, free_over):
    """The two rates as read back: {name: (price, condition list)}."""
    return {
        FLAT_NAME: (flat, [("TOTAL_PRICE", "LESS_THAN_OR_EQUAL_TO", free_over - CENT)]),
        free_name(free_over): (Decimal("0.00"), [("TOTAL_PRICE", "GREATER_THAN_OR_EQUAL_TO", free_over)]),
    }


def matches(rows, price, conditions, currency):
    return len(rows) == 1 and rows[0]["active"] and rows[0]["price"] == price and rows[0]["currency"] == currency and rows[0]["conditions"] == conditions


def definition(name, price, conditions, currency):
    d = {"name": name, "active": True, "rateDefinition": {"price": {"amount": f"{price:.2f}", "currencyCode": currency}}}
    d["priceConditionsToCreate"] = [
        {"criteria": {"amount": f"{amount:.2f}", "currencyCode": currency}, "operator": operator} for _, operator, amount in conditions
    ]
    return d


def describe(rates, names):
    lines = []
    for name in names:
        for r in rates.get(name, []):
            cond = ", ".join(f"subtotal {'<=' if op.startswith('LESS') else '>='} {amt}" for _, op, amt in r["conditions"]) or "any subtotal"
            lines.append(f"  {name}: {r['price']} {r['currency']}, {cond}, {'active' if r['active'] else 'INACTIVE'}")
        if not rates.get(name):
            lines.append(f"  {name}: missing")
    return "\n".join(lines)


def parse_amount(text, what):
    try:
        value = Decimal(text)
    except InvalidOperation:
        raise SystemExit(f"{what} is not a number: {text!r}")
    if value < 0 or value != value.quantize(CENT):
        raise SystemExit(f"{what} must be zero or more with at most two decimals: {text!r}")
    return value.quantize(CENT)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shop", help="the store's myshopify.com domain (required, there is no default)")
    ap.add_argument("--flat", default="4.99")
    ap.add_argument("--free-over", default="50")
    ap.add_argument("--currency", default="USD")
    ap.add_argument("--zone", default="Domestic")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    if not a.shop:
        sys.exit("refusing: --shop is required, this script never assumes which store to change")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*\.myshopify\.com", a.shop):
        sys.exit(f"refusing: --shop must be a myshopify.com domain, got {a.shop!r}")
    token = os.environ.get("SHOPIFY_ADMIN_TOKEN")
    if not token:
        sys.exit("set SHOPIFY_ADMIN_TOKEN (Admin API token with read_shipping and write_shipping)")
    flat = parse_amount(a.flat, "--flat")
    free_over = parse_amount(a.free_over, "--free-over")
    if free_over < CENT * 2:
        sys.exit("--free-over must be at least 0.02")
    currency = a.currency.upper()
    want = wanted(flat, free_over)

    profile_id, group_id, zone_id, rates = read_zone(a.shop, token, a.zone)
    print(f"store {a.shop}, general profile {profile_id}, zone {a.zone}")
    print("before:")
    print(describe(rates, want))
    ok = {name: matches(rates.get(name, []), price, cond, currency) for name, (price, cond) in want.items()}
    stale = [n for n in rates if n not in want and OWN_FREE.fullmatch(n)]
    if all(ok.values()) and not stale:
        print("no change: both rates already match")
        return
    if a.check:
        sys.exit("check failed: the rates are not as asked")

    create = []
    delete = []
    # A free shipping rate left by an earlier run with another threshold has another name: it is this script's own, so it is removed too.
    for name, rows in rates.items():
        if name not in want and OWN_FREE.fullmatch(name):
            delete += [r["id"] for r in rows]
    for name, (price, cond) in want.items():
        if ok[name]:
            continue
        delete += [r["id"] for r in rates.get(name, [])]  # a rate with the wrong price or threshold, or a duplicate: replaced
        create.append(definition(name, price, cond, currency))
    profile_input = {"locationGroupsToUpdate": [{"id": group_id, "zonesToUpdate": [{"id": zone_id, "methodDefinitionsToCreate": create}]}]}
    if delete:
        profile_input["methodDefinitionsToDelete"] = sorted(set(delete))
    result = gql(a.shop, token, UPDATE, {"id": profile_id, "p": profile_input})["deliveryProfileUpdate"]
    if result["userErrors"]:
        sys.exit(f"deliveryProfileUpdate refused: {result['userErrors']}")
    print(f"changed: created {[d['name'] for d in create]}, removed {len(set(delete))} old rate(s)")

    _, _, _, after = read_zone(a.shop, token, a.zone)
    print("read back:")
    print(describe(after, want))
    bad = [name for name, (price, cond) in want.items() if not matches(after.get(name, []), price, cond, currency)]
    if bad:
        sys.exit(f"READ BACK DIFFERS from what was set: {bad}")
    print("read back matches")


if __name__ == "__main__":
    main()
