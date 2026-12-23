"""Offline tests for migration/: the converter on the sample export and on bad rows, push_content against a stand-in Admin API and
verify_store against a stand-in storefront (it needs the curl command).

  python tests/test_squarespace_migration.py            the tests
  python tests/test_squarespace_migration.py --mutants  break each rule in a copy of the code and require a test to fail
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIG = Path(os.environ.get("MIGRATION_DIR") or ROOT / "migration")
sys.path.insert(0, str(MIG))
import push_content  # noqa: E402
import squarespace_to_shopify as conv  # noqa: E402
import verify_store  # noqa: E402

SAMPLE = ROOT / "migration" / "sample"


def row(**kw):
    base = {"Product URL": "tee", "Title": "Tee", "Price": "10", "Visible": "Yes", "Product Page": "store"}
    base.update({k.replace("_", " "): v for k, v in kw.items()})
    return base


def variant(size, price="10", **kw):
    return row(Product_URL="", Title="", Price=price, Option_Value_1=size, **kw)


class Convert(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.products, cls.redirects, cls.collections, cls.notes = conv.convert(conv.read_export(SAMPLE / "squarespace-products.csv"))
        cls.by_sku = {r["SKU"]: r for r in cls.products if r["SKU"]}

    def test_counts(self):
        self.assertEqual(len({r["URL handle"] for r in self.products}), 5)
        self.assertEqual(len(self.by_sku), 8)

    def test_variants_keep_their_handle_and_options(self):
        head, second = self.by_sku["SQ-TEE-S-NAVY"], self.by_sku["SQ-TEE-S-SAND"]
        self.assertEqual((head["Option1 name"], head["Option2 name"], head["Title"]), ("Size", "Color", "Sample Cotton Tee"))
        self.assertEqual((second["URL handle"], second["Option1 value"], second["Option2 value"]), ("sq-sample-cotton-tee", "Small", "Sand"))
        self.assertEqual((second["Title"], second["Option1 name"]), ("", ""))

    def test_sale_price_becomes_price_and_old_price_compare_at(self):
        r = self.by_sku["SQ-TOWEL"]
        self.assertEqual((r["Price"], r["Compare-at price"]), ("14.00", "18.00"))
        self.assertEqual(self.by_sku["SQ-TEE-S-NAVY"]["Compare-at price"], "")

    def test_stock_unlimited_is_untracked_and_zero_is_tracked(self):
        self.assertEqual(self.by_sku["SQ-TEE-L-SAND"]["Inventory tracker"], "")
        self.assertEqual((self.by_sku["SQ-TEE-L-NAVY"]["Inventory tracker"], self.by_sku["SQ-TEE-L-NAVY"]["Inventory quantity"]), ("shopify", "0"))

    def test_weight_in_grams_and_pounds(self):
        self.assertEqual(self.by_sku["SQ-TOWEL"]["Weight value (grams)"], "120")
        lb = conv.convert([row(Weight="4")], weight_unit="lb")[0][0]
        self.assertEqual(lb["Weight value (grams)"], "1814")  # Shopify's own example for 4 pounds

    def test_hidden_is_draft_and_service_needs_no_shipping(self):
        self.assertEqual((self.by_sku["SQ-APRON"]["Status"], self.by_sku["SQ-APRON"]["Published on online store"]), ("draft", "false"))
        self.assertEqual(self.by_sku["SQ-WRAP"]["Requires shipping"], "false")

    def test_one_image_per_row(self):
        towel = [r for r in self.products if r["URL handle"] == "sq-sample-linen-towel"]
        self.assertEqual([r["Image position"] for r in towel], ["1", "2"])
        self.assertEqual(towel[1]["Price"], "")

    def test_every_category_and_its_parent_is_a_collection(self):
        got = {c["handle"]: c["products"] for c in self.collections}
        self.assertEqual(set(got), {"home", "home-kitchen", "clothing", "clothing-tops", "services-extra"})
        self.assertIn("sq-sample-unreleased-apron", got["home"])

    def test_a_sale_price_that_is_not_lower_is_ignored(self):
        products, _, _, notes = conv.convert([row(On_Sale="Yes", Sale_Price="12")])
        self.assertEqual((products[0]["Price"], products[0]["Compare-at price"]), ("10.00", ""))
        self.assertTrue(any("On Sale" in n for n in notes))

    def test_a_subcategory_alone_still_joins_its_parent(self):
        self.assertEqual({c["handle"] for c in conv.convert([row(Categories="/clothing/blouses")])[2]}, {"clothing", "clothing-blouses"})

    def test_redirects_skip_hidden_and_the_shop_prefix(self):
        self.assertEqual([o for o, _ in self.redirects], ["/store/p/sq-sample-linen-towel", "/store/p/sq-sample-cotton-tee", "/store/p/sq-sample-gift-wrap"])
        self.assertTrue(any(n.startswith("NO REDIRECT /shop/p/sq-sample-enamel-mug") for n in self.notes))
        self.assertEqual(conv.convert([row()], version="7.0")[1], [("/store/tee", "/products/tee")])

    def test_refuses_instead_of_guessing(self):
        bad = {
            "two products one handle": [row(), row()],
            "no price": [row(Price="")],
            "not a number": [row(Price="ten")],
            "bad stock": [row(Stock="lots")],
            "download product": [row(Product_Type="Download")],
            "variants without options": [row(), row(Product_URL="", Title="")],
            "same option twice": [row(Option_Name_1="Size", Option_Value_1="S"), variant("S")],
            "option value without name": [row(Option_Value_1="S")],
            "a variant missing its value": [row(Option_Name_1="Size", Option_Value_1="S"), variant("")],
            "a fourth option": [row(Option_Value_4="x")],
            "variant row first": [variant("S")],
        }
        for name, rows in bad.items():
            with self.subTest(name), self.assertRaises(conv.Refused):
                conv.convert(rows)

    def test_wrong_file_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "x.csv"
            p.write_text("Handle,Title\na,b\n", encoding="utf-8")
            with self.assertRaises(conv.Refused):
                conv.read_export(p)


class Store(BaseHTTPRequestHandler):
    """A stand-in for the few Admin API calls push_content makes. It keeps what was created, so a second run can be tested."""
    state = None

    def log_message(self, *a):
        pass

    def reply(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_PUT(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.state["published"] += 1
        self.reply({})

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        q, v, s = req["query"], req.get("variables") or {}, self.state
        ok = {"userErrors": []}
        gid = {"id": "gid://shopify/X/1"}
        for name, key in (("collectionCreate", "collections"), ("pageCreate", "pages"), ("articleCreate", "articles"), ("blogCreate", "blogs")):
            if name in q:
                made = next(iter(v.values()))
                s[key][made["handle"]] = made
                return self.reply({"data": {name: {**ok, name.replace("Create", ""): gid}}})
        if "urlRedirectCreate" in q:
            s["redirects"][v["r"]["path"]] = v["r"]["target"]
            return self.reply({"data": {"urlRedirectCreate": ok}})
        if "urlRedirects" in q:
            old = v["q"].removeprefix("path:")
            nodes = [{"path": old, "target": s["redirects"][old]}] if old in s["redirects"] else []
            return self.reply({"data": {"urlRedirects": {"nodes": nodes}}})
        if "inventorySetQuantities" in q:
            for item in v["in"]["quantities"]:
                s["stock"][item["inventoryItemId"]] = item["quantity"]
            return self.reply({"data": {"inventorySetQuantities": ok}})
        if "inventoryActivate" in q:
            s["active"].add(v["i"])
            return self.reply({"data": {"inventoryActivate": ok}})
        if "locations" in q:
            return self.reply({"data": {"locations": {"nodes": [{"id": "L1", "name": "Main"}]}}})
        if "productVariants" in q:
            sku = v["q"].split("'")[1]
            level = {"quantities": [{"quantity": s["stock"].get(sku, 0)}]} if sku in s["active"] else None
            return self.reply({"data": {"productVariants": {"nodes": [{"sku": sku, "inventoryItem": {"id": sku, "inventoryLevel": level}}]}}})
        for key in ("collections", "pages", "articles", "blogs"):
            if key + "(first" in q:
                h = v["q"].removeprefix("handle:")
                nodes = [{"id": "gid://shopify/X/1", "handle": h}] if h in s[key] else []
                return self.reply({"data": {key: {"nodes": nodes}}})
        self.reply({"errors": ["stand-in does not know this query"]})


class Push(unittest.TestCase):
    def setUp(self):
        Store.state = {"collections": {}, "pages": {}, "articles": {}, "blogs": {}, "redirects": {}, "stock": {}, "active": set(), "published": 0}
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Store)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.dir = tempfile.mkdtemp()
        conv.main([str(SAMPLE / "squarespace-products.csv"), "--out", self.dir])
        self.env = {"SHOPIFY_API_BASE": f"http://127.0.0.1:{self.server.server_address[1]}", "SHOPIFY_ADMIN_TOKEN": "x"}
        os.environ.update(self.env)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        shutil.rmtree(self.dir)
        for k in self.env:
            os.environ.pop(k, None)

    def push(self, *extra):
        out = Path(self.dir)
        return push_content.main(["--shop", "stand-in", "--collections", str(out / "collections.json"), "--redirects", str(out / "redirects.csv"),
                                  "--products", str(out / "shopify-products.csv"), "--location", "Main",
                                  "--xml", str(SAMPLE / "squarespace-site.xml"), *extra])

    def test_creates_then_finds_everything(self):
        self.assertEqual(self.push("--check"), 1)
        self.assertEqual((Store.state["pages"], Store.state["redirects"], Store.state["stock"]), ({}, {}, {}))
        self.assertEqual(self.push(), 0)
        s = Store.state
        self.assertEqual(set(s["pages"]), {"our-workshop", "care-guide"})  # the draft page is not carried over
        self.assertEqual(set(s["articles"]), {"spring-restock"})
        self.assertEqual(s["redirects"]["/journal/spring-restock"], "/blogs/news/spring-restock")
        self.assertEqual(s["redirects"]["/care-guide"], "/pages/care-guide")
        self.assertEqual(s["stock"]["SQ-TOWEL"], 25)
        self.assertNotIn("SQ-TEE-L-SAND", s["stock"])  # unlimited
        self.assertEqual(s["collections"]["home-kitchen"]["ruleSet"]["rules"][0]["condition"], "cat-home-kitchen")
        self.assertEqual(s["published"], 5)
        self.assertEqual(self.push("--check"), 0)

    def test_an_existing_redirect_elsewhere_is_reported_and_left(self):
        Store.state["redirects"]["/care-guide"] = "/pages/other"
        self.assertEqual(self.push(), 1)
        self.assertEqual(Store.state["redirects"]["/care-guide"], "/pages/other")


class Shop(BaseHTTPRequestHandler):
    """A stand-in storefront behind a password page, holding what the sample export should become."""
    broken = set()
    throttled = False

    def log_message(self, *a):
        pass

    def send(self, code, body="", **headers):
        data = body.encode()
        self.send_response(code)
        for k, v in headers.items():
            self.send_header(k.replace("_", "-"), v)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        form = self.rfile.read(int(self.headers["Content-Length"])).decode()
        good = "password=open+sesame" in form or "password=open%20sesame" in form
        self.send(302, Location="/", **({"Set_Cookie": "in=1; Path=/"} if good else {}))

    def do_GET(self):
        path = self.path
        if path == "/password":
            return self.send(200, "enter the password")
        if "in=1" not in (self.headers.get("Cookie") or ""):
            return self.send(302, Location="/password")
        if not Shop.throttled and path.startswith("/products/"):
            Shop.throttled = True
            return self.send(429, Retry_After="1")
        redirects = {f"/store/p/sq-sample-{n}": f"/products/sq-sample-{n}" for n in ("linen-towel", "cotton-tee", "gift-wrap")}
        redirects.update({"/our-workshop": "/pages/our-workshop", "/care-guide": "/pages/care-guide",
                          "/journal/spring-restock": "/blogs/news/spring-restock"})
        if path in self.broken:
            return self.send(404)
        if path in redirects:
            return self.send(302 if f"temporary:{path}" in self.broken else 301, Location=redirects[path])
        if path == "/products/sq-sample-unreleased-apron":
            return self.send(404)
        if path.startswith("/collections/"):
            names = ("linen-towel", "enamel-mug", "cotton-tee", "gift-wrap")
            return self.send(200, "".join(f'<a href="/products/sq-sample-{n}">x</a>' for n in names if f"list:{n}" not in self.broken))
        self.send(200, "Our Workshop (sample) Care Guide (sample) Spring restock (sample)")


class Verify(unittest.TestCase):
    def setUp(self):
        Shop.broken, Shop.throttled = set(), False
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Shop)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.dir = tempfile.mkdtemp()
        conv.main([str(SAMPLE / "squarespace-products.csv"), "--out", self.dir])
        os.environ["SHOPIFY_STORE_PASSWORD"] = "open sesame"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        shutil.rmtree(self.dir)
        os.environ.pop("SHOPIFY_STORE_PASSWORD", None)

    def verify(self):
        return verify_store.main(["--base", f"http://127.0.0.1:{self.server.server_address[1]}", "--out", self.dir,
                                  "--xml", str(SAMPLE / "squarespace-site.xml"), "--pause", "0"])

    def test_passes_through_the_password_page_and_one_429(self):
        self.assertEqual(self.verify(), 0)
        self.assertTrue(Shop.throttled)

    def test_reports_each_kind_of_miss(self):
        for miss in ("/store/p/sq-sample-gift-wrap", "/care-guide", "/pages/our-workshop", "list:cotton-tee", "temporary:/store/p/sq-sample-cotton-tee", "/products/sq-sample-enamel-mug"):
            with self.subTest(miss):
                Shop.broken = {miss}
                self.assertEqual(self.verify(), 1)

    def test_a_wrong_password_fails(self):
        os.environ["SHOPIFY_STORE_PASSWORD"] = "no"
        self.assertEqual(self.verify(), 1)

    def test_the_wait_after_a_429_is_capped(self):
        self.assertEqual([verify_store.retry_wait(h, 2) for h in ("5", "900", None, "soon")], [5, 60, 20, 20])


MUTANTS = [
    ("verify_store.py", "return max(1, min(wanted, cap))", "return wanted"),
    ("verify_store.py", "if code != 429 or attempt == tries:", "if True:"),
    ("verify_store.py", "if code != 301 or where != row", "if where != where and row"),
    ("verify_store.py", "if code != 200 or missing or", "if code != 200 or"),
    ("verify_store.py", "if code != 200 or landed != target or not found:", "if False:"),
    ("squarespace_to_shopify.py", "price, compare = sale, price", "price, compare = price, sale"),
    ("squarespace_to_shopify.py", "if sale is None or sale >= price:", "if sale is None:"),
    ("squarespace_to_shopify.py", "if handle in seen:", "if False:"),
    ("squarespace_to_shopify.py", "if price is None:", "if False:"),
    ("squarespace_to_shopify.py", "if tuple(values) in combos:", "if False:"),
    ("squarespace_to_shopify.py", 'if stock and stock != "unlimited":', "if stock:"),
    ("squarespace_to_shopify.py", '"lb": Decimal("453.59237")', '"lb": Decimal("1000")'),
    ("squarespace_to_shopify.py", '"/services", "/shop")', '"/services")'),
    ("squarespace_to_shopify.py", "if page and visible:", "if page:"),
    ("squarespace_to_shopify.py", "for i in range(1, len(parts) + 1):", "for i in range(len(parts), len(parts) + 1):"),
    ("squarespace_to_shopify.py", '"false" if kind == "service" else "true"', '"true"'),
    ("push_content.py", 'item.findtext("wp:status", "", NS) != "publish"', "False"),
    ("push_content.py", 'return "there" if n["target"] == new else', 'return "there" if True else'),
    ("push_content.py", "if check:\n            out.append", "if False:\n            out.append"),
    ("push_content.py", 'target = f"/blogs/{blog_handle}/{item[\'handle\']}"', 'target = f"/pages/{item[\'handle\']}"'),
    ("push_content.py", 'publish(shop, token, "smart_collections", "smart_collection", made)', "pass"),
]


def mutants():
    caught = 0
    for name, old, new in MUTANTS:
        with tempfile.TemporaryDirectory() as d:
            for f in ("squarespace_to_shopify.py", "push_content.py", "verify_store.py"):
                shutil.copy(ROOT / "migration" / f, d)
            p = Path(d) / name
            text = p.read_text(encoding="utf-8")
            assert text.count(old) == 1, f"mutant no longer matches: {old}"
            p.write_text(text.replace(old, new), encoding="utf-8")
            r = subprocess.run([sys.executable, __file__], env={**os.environ, "MIGRATION_DIR": d}, capture_output=True, timeout=300)
            caught += r.returncode != 0
            if r.returncode == 0:
                print(f"SURVIVED {name}: {old} -> {new}")
    print(f"{caught} of {len(MUTANTS)} planted defects caught")
    return 0 if caught == len(MUTANTS) else 1


if __name__ == "__main__":
    if "--mutants" in sys.argv:
        sys.exit(mutants())
    unittest.main(verbosity=1)
