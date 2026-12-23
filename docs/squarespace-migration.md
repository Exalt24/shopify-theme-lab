# Squarespace to Shopify migration scripts

*Three Python scripts that move products, categories, pages, blog posts and old addresses from a Squarespace export into a Shopify store. The overview is in the [README](../README.md).*

Built against the column formats on Squarespace's and Shopify's own help pages (linked at the top of the converter), and run on 2026-12-23 against the development store `dac-dev-store` with the sample export in `migration/sample/`. The sample files were written by hand in the shape of Squarespace's product CSV and its WordPress XML export.

## The order of work

1. Convert the product export:
   `python migration/squarespace_to_shopify.py migration/sample/squarespace-products.csv --out out/ --vendor "Sample Goods"`
   It writes Shopify's product CSV, a redirect CSV, `collections.json` and `report.txt` (what needs a person). A row it cannot convert without guessing stops the run with `REFUSED` and the line number.
2. Import `shopify-products.csv` in the Shopify admin (Products, then Import).
3. Create what the CSV cannot carry, with `SHOPIFY_ADMIN_TOKEN` set:
   `python migration/push_content.py --shop NAME.myshopify.com --collections out/collections.json --xml site.xml --redirects out/redirects.csv --products out/shopify-products.csv --location "Shop location"`
   It creates only what is missing. `--check` reads and writes nothing.
4. Read the store from outside, with `SHOPIFY_STORE_PASSWORD` set for a password-protected store:
   `python -u migration/verify_store.py --base https://NAME.myshopify.com --out out/ --xml site.xml`

![Shopify's import preview for the converted CSV](squarespace-migration/01-shopify-import-preview.png)

## What the run on the development store showed

| Step | Result |
|---|---|
| Shopify's CSV importer | 5 products and 8 variants; prices, options, images, weights and draft state read back through the Admin API |
| `push_content.py` | 5 smart collections, 2 pages, 1 blog post, 6 redirects and the stock numbers |
| `push_content.py --check` afterwards | 21 items, 0 created, 0 missing or refused |
| `verify_store.py` | 19 of 19: six old addresses answer 301 to the right page, the five collections list their visible products, the four active products open, the draft product answers 404, the two pages and the post show their titles |

## Things found on the way

- **Stock stays at 0 on a store with two or more locations.** Shopify's product CSV fills the quantity only when there is one location, so `push_content.py --products ... --location NAME` sets it.
- **Paths starting `/shop` cannot be redirected.** `/shop` is a common Squarespace store page slug. The converter lists each such address in `report.txt` in place of writing a redirect.
- **A new smart collection is not published by the GraphQL call used here**, so the script publishes it through REST.
- **The storefront answered 429 to Python's HTTP client** while `curl` got through, so `verify_store.py` makes its requests with `curl` and waits, at most 60 seconds at a time, when it is told to.

## Tests

`npm run test:migration` runs the converter on the sample and on bad rows, `push_content.py` against a stand-in Admin API and `verify_store.py` against a stand-in storefront. `npm run test:migration-mutants` breaks one rule at a time in a copy of the scripts and requires a test to fail. Both need Python 3.9 or newer and `curl`.

## Limits

- No export from a live Squarespace site has been through these scripts.
- Squarespace's exports do not carry store pages, index pages, product blocks, style or custom code. Design is rebuilt in the theme by hand.
- Customers, orders, reviews, SEO titles, variant images and per-picture alt text are not moved.
- Domain transfer, payments, shipping and tax settings are outside these scripts.
