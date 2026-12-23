#!/usr/bin/env python
"""Turn a Squarespace product export CSV into Shopify's product import CSV, plus a redirect CSV and a list of what needs a person.

The column formats come from the two vendors' own pages (read 2026-12-23):
  Squarespace  https://support.squarespace.com/hc/en-us/articles/115000378108
  Shopify      https://help.shopify.com/en/manual/products/import-export/using-csv
  Mapping      https://help.shopify.com/en/manual/migrating-to-shopify/migrating-from-squarespace
  Redirects    https://help.shopify.com/en/manual/online-store/menus-and-links/url-redirect

usage: python migration/squarespace_to_shopify.py export.csv --out out/ [--weight-unit kg|lb] [--squarespace-version 7.1|7.0] [--vendor NAME]

Writes out/shopify-products.csv, out/redirects.csv, out/collections.json and out/report.txt. Exits 1, writing no product CSV,
when a row cannot be converted without guessing.
"""
import argparse
import csv
import json
import re
import sys
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path

SHOPIFY_COLUMNS = [
    "Title", "URL handle", "Description", "Vendor", "Type", "Tags", "Published on online store", "Status", "SKU", "Barcodes",
    "Option1 name", "Option1 value", "Option2 name", "Option2 value", "Option3 name", "Option3 value",
    "Price", "Compare-at price", "Inventory tracker", "Inventory quantity", "Continue selling when out of stock",
    "Weight value (grams)", "Weight unit for display", "Requires shipping", "Fulfillment service",
    "Product image URL", "Image position", "Image alt text",
]
REQUIRED_SOURCE = ["Product URL", "Title", "Price"]
# Path prefixes Shopify says it cannot redirect. /shop matters: it is a common Squarespace store page slug.
UNREDIRECTABLE = ("/apps", "/application", "/cart", "/carts", "/orders", "/services", "/shop")
GRAMS = {"kg": Decimal("1000"), "lb": Decimal("453.59237")}
TAG_PREFIX = "cat-"


class Refused(Exception):
    pass


def cell(row, *names):
    for n in names:
        v = row.get(n)
        if v is not None:
            return v.strip()
    return ""


def handle_from(slug):
    h = re.sub(r"[^a-z0-9-]+", "-", slug.strip().strip("/").lower())
    return re.sub(r"-{2,}", "-", h).strip("-")


def redirectable(path):
    first = "/" + path.strip("/").split("/")[0].lower()
    return first not in UNREDIRECTABLE


def money(value, where):
    if value == "":
        return None
    try:
        d = Decimal(value)
    except InvalidOperation:
        raise Refused(f"{where}: price {value!r} is not a number")
    if not d.is_finite() or d < 0:
        raise Refused(f"{where}: price {value!r} is not a price")
    return d.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def category_tags(paths):
    """'/clothing/blouses' gives a tag for /clothing and one for /clothing/blouses, so the parent collection keeps the product."""
    out = {}
    for path in paths:
        parts = [handle_from(p) for p in path.split("/") if handle_from(p)]
        for i in range(1, len(parts) + 1):
            out[TAG_PREFIX + "-".join(parts[:i])] = parts[:i]
    return out


def title_of(slug):
    return slug.replace("-", " ").title()


def group_rows(rows):
    """A Squarespace export gives Title and Product URL on the first row of a product only; the rows under it are its other variants."""
    groups = []
    for n, row in enumerate(rows, start=2):
        if not any((v or "").strip() for v in row.values()):
            continue
        if cell(row, "Product URL") or cell(row, "Title"):
            groups.append([(n, row)])
        elif groups:
            groups[-1].append((n, row))
        else:
            raise Refused(f"line {n}: a variant row comes before any product row")
    return groups


def convert(rows, weight_unit="kg", version="7.1", vendor=""):
    products, redirects, collections, notes, seen = [], [], {}, [], set()
    for group in group_rows(rows):
        line, first = group[0]
        title, slug = cell(first, "Title"), cell(first, "Product URL")
        if not title or not slug:
            raise Refused(f"line {line}: a product row needs both Title and Product URL")
        handle = handle_from(slug)
        if not handle:
            raise Refused(f"line {line}: Product URL {slug!r} leaves an empty handle")
        if handle in seen:
            raise Refused(f"line {line}: handle {handle!r} is used by two products")
        seen.add(handle)
        kind = cell(first, "Product Type [Non Editable]", "Product Type").lower()
        if kind not in ("", "physical", "service"):
            raise Refused(f"line {line}: product type {kind!r} is not physical or service, move it by hand")

        names = [cell(first, f"Option Name {i}") for i in (1, 2, 3)]
        for extra in (4, 5, 6):
            if any(cell(r, f"Option Value {extra}") for _, r in group):
                raise Refused(f"line {line}: Shopify takes 3 options and this product has more")
        used = [i for i in range(3) if any(cell(r, f"Option Value {i + 1}") for _, r in group)]
        if used != list(range(len(used))):
            raise Refused(f"line {line}: options must be filled in order 1, 2, 3")
        for i in used:
            if not names[i]:
                raise Refused(f"line {line}: option {i + 1} has values but no name")
        if not used and len(group) > 1:
            raise Refused(f"line {line}: {len(group)} rows for one product and no option values to tell them apart")

        paths = [c.strip() for c in cell(first, "Categories").split(",") if c.strip()]
        cats = category_tags(paths)
        for tag, parts in cats.items():
            entry = collections.setdefault(tag, {"tag": tag, "title": title_of(parts[-1]), "handle": "-".join(parts), "products": []})
            entry["products"].append(handle)
        tags = [t.strip() for t in cell(first, "Tags").split(",") if t.strip()] + list(cats)
        visible = cell(first, "Visible").lower() not in ("no", "false")
        images = cell(first, "Hosted Image URLs", "Hosted Image URL").split()
        leaf = paths[0].rstrip("/").split("/")[-1] if paths else ""

        out, combos = [], set()
        for n, row in group:
            values = [cell(row, f"Option Value {i + 1}") for i in used]
            if any(not v for v in values):
                raise Refused(f"line {n}: a variant row is missing an option value")
            if tuple(values) in combos:
                raise Refused(f"line {n}: the same option combination appears twice")
            combos.add(tuple(values))
            price = money(cell(row, "Price"), f"line {n}")
            if price is None:
                raise Refused(f"line {n}: no price, and Shopify would import it as 0.00")
            compare = None
            if cell(row, "On Sale").lower() == "yes":
                sale = money(cell(row, "Sale Price"), f"line {n}")
                if sale is None or sale >= price:
                    notes.append(f"line {n}: marked On Sale without a lower Sale Price, imported at the regular price")
                else:
                    price, compare = sale, price
            stock, tracker, qty = cell(row, "Stock").lower(), "", ""
            if stock and stock != "unlimited":
                if not re.fullmatch(r"\d+", stock):
                    raise Refused(f"line {n}: Stock {stock!r} is neither a whole number nor unlimited")
                tracker, qty = "shopify", stock
            weight = cell(row, "Weight")
            grams = ""
            if weight:
                w = money(weight, f"line {n} weight")
                grams = str(int((Decimal(weight) * GRAMS[weight_unit]).to_integral_value(rounding=ROUND_HALF_UP))) if w is not None else ""
            rec = dict.fromkeys(SHOPIFY_COLUMNS, "")
            rec.update({
                "URL handle": handle, "SKU": cell(row, "SKU"), "Barcodes": cell(row, "GTIN"), "Price": str(price),
                "Compare-at price": "" if compare is None else str(compare), "Inventory tracker": tracker, "Inventory quantity": qty,
                "Continue selling when out of stock": "deny", "Weight value (grams)": grams, "Weight unit for display": weight_unit if grams else "",
                "Requires shipping": "false" if kind == "service" else "true", "Fulfillment service": "manual",
            })
            if used:
                for slot, i in enumerate(used):
                    rec[f"Option{i + 1} value"] = values[slot]
            else:
                rec["Option1 value"] = "Default Title"
            out.append(rec)

        head = out[0]
        head.update({
            "Title": title, "Description": cell(first, "Description"), "Vendor": vendor, "Type": title_of(handle_from(leaf)) if leaf else "",
            "Tags": ", ".join(dict.fromkeys(tags)), "Published on online store": "true" if visible else "false",
            "Status": "active" if visible else "draft",
        })
        if used:
            for i in used:
                head[f"Option{i + 1} name"] = names[i]
        else:
            head["Option1 name"] = "Title"
        for pos, url in enumerate(images, start=1):
            if pos > len(out):
                extra = dict.fromkeys(SHOPIFY_COLUMNS, "")
                extra["URL handle"] = handle
                out.append(extra)
            out[pos - 1].update({"Product image URL": url, "Image position": str(pos), "Image alt text": title})
        products.extend(out)

        page = cell(first, "Product Page").strip("/")
        if page and visible:
            old = f"/{page}/p/{slug}" if version == "7.1" else f"/{page}/{slug}"
            if redirectable(old):
                redirects.append((old, f"/products/{handle}"))
            else:
                notes.append(f"NO REDIRECT {old}: Shopify does not redirect paths starting /{page.split('/')[0]}; rename the old links or keep that address elsewhere")

    if products:
        notes.append("Not in a Squarespace product export, add by hand: featured image choice, variant images, image alt text written per picture, reviews, SEO titles.")
    return products, redirects, list(collections.values()), notes


def read_export(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        missing = [c for c in REQUIRED_SOURCE if c not in (reader.fieldnames or [])]
        if missing:
            raise Refused(f"not a Squarespace product export, missing columns: {', '.join(missing)}")
        return list(reader)


def write_csv(path, header, rows):
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("export")
    ap.add_argument("--out", required=True)
    ap.add_argument("--weight-unit", choices=sorted(GRAMS), default="kg", help="the unit the Squarespace store weighs in")
    ap.add_argument("--squarespace-version", choices=["7.0", "7.1"], default="7.1")
    ap.add_argument("--vendor", default="")
    a = ap.parse_args(argv)
    try:
        products, redirects, collections, notes = convert(read_export(a.export), a.weight_unit, a.squarespace_version, a.vendor)
    except Refused as e:
        print(f"REFUSED {e}", file=sys.stderr)
        return 1
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    write_csv(out / "shopify-products.csv", SHOPIFY_COLUMNS, [[r[c] for c in SHOPIFY_COLUMNS] for r in products])
    write_csv(out / "redirects.csv", ["Redirect from", "Redirect to"], redirects)
    (out / "collections.json").write_text(json.dumps(collections, indent=2) + "\n", encoding="utf-8")
    (out / "report.txt").write_text("\n".join(notes) + "\n", encoding="utf-8")
    handles = len({r["URL handle"] for r in products})
    variants = sum(1 for r in products if r["Price"])
    print(f"{handles} products, {variants} variants, {len(redirects)} redirects, {len(collections)} collections, {len(notes)} notes in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
