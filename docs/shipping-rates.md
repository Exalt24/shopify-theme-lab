# Shipping rates set through the Admin API

`scripts/set_shipping.py` sets two shipping rates on a store's general delivery profile with the Admin GraphQL API (`deliveryProfileUpdate`), reads them back and fails if the read back differs.

## What it sets

In one zone (default `Domestic`, the United States on the development store) of the general delivery profile:

| Rate name | Price | Applies to |
|---|---|---|
| `Flat rate` | 4.99 USD | orders with a subtotal of 49.99 or less |
| `Free shipping over 50` | 0.00 USD | orders with a subtotal of 50.00 or more |

The flat rate stops one cent under the free shipping threshold so the two never apply to the same order. Prices, the threshold, the currency and the zone are options: `--flat`, `--free-over`, `--currency`, `--zone`. The number in the free rate's name follows `--free-over`.

The script owns only these two names. The other rates in the profile (Standard, Express and the international ones) are never changed or deleted.

## Run it

```bash
SHOPIFY_ADMIN_TOKEN=... python scripts/set_shipping.py --shop dac-dev-store.myshopify.com
```

The token needs `read_shipping` and `write_shipping`. `--shop` is required: there is no default store, and a value that is not a `*.myshopify.com` domain is refused before any request. `--check` only reads and exits 1 if the rates are not as asked.

What it does, in order:

1. Reads the general profile and the named zone.
2. Compares the two rates it owns with what was asked. If both match, it prints `no change: both rates already match` and stops, so a second run writes nothing.
3. Otherwise creates the rate that is missing, and for a rate with the wrong price or threshold (or a duplicate) deletes the old one and creates it again in the same `deliveryProfileUpdate` call. A rate that already matches is not sent again.
4. Reads the zone again, prints the rates and exits 1 with `READ BACK DIFFERS` if they are not what was set. A refused mutation (`userErrors`) exits 1 with the store's message.

## What it was tested against

Run against the development store `dac-dev-store.myshopify.com` on 2026-12-13. Before the first run the zone held the rates a new store comes with: Standard 8.00 USD (0.00 from a 70.00 subtotal) and Express 15.00 USD. Those are the old values, and they were left as they were. The international zone was not touched.

Read back after the run:

```
Flat rate: 4.99 USD, subtotal <= 49.99, active
Free shipping over 50: 0.00 USD, subtotal >= 50.00, active
```

A second run printed `no change: both rates already match`. A run with `--flat 5.99 --free-over 60` replaced both rates and the read back matched; a run with the defaults put them back.

The first live run also found a real difference: Shopify stores a rate that has only an upper bound as a range and reports an extra lower bound of 0.00 next to it. The first read back failed on it, and the script now ignores that implicit bound when it compares.

Tests: `node tests/set_shipping.test.cjs` runs the script against a stand-in Admin API server (17 tests, no store is touched) and `node tests/set_shipping_mutants.cjs` plants 23 defects one at a time, each of which the tests must catch. Counts and dates are in [test-results.md](test-results.md).

## Limits

- Development store only, and a flat rate plus a subtotal threshold only. Weight based rates, carrier calculated rates and per product or per market profiles are not set by this script.
- One zone per run, in the general profile. A second zone is a second run with `--zone`.
- A replaced rate gets a new id. Nothing in this repo refers to a rate id.
- Checkout was not run: the rates were read back from the API, and no order was taken through the hosted checkout page. There is no live shop.
- Payments and the store policies are separate settings that this script does not touch.
