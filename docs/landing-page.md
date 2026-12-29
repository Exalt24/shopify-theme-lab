# Single product landing page

*Reference for `sections/landing-product.liquid`. The overview is in the [README](../README.md); the test counts are in [test-results.md](test-results.md).*

A store that sells one product with video ads needs one page per product, quickly: a picture, a headline, the benefits, a pack picker (1, 2 or 4 packs), one add to cart button that is still reachable on a phone after scrolling, a guarantee and a FAQ. This is that page as one Online Store 2.0 section on the product template, with no page builder and no app.

| Piece | Files |
|---|---|
| The section: picture and thumbnails, headline, benefits, pack picker, price, add to cart, guarantee, FAQ, sticky bar | `sections/landing-product.liquid`, `assets/section-landing-product.css` |
| The pack picker and the sticky bar behaviour | `assets/landing-product.js` (`<landing-product>`) |
| The add to cart both buttons use | `assets/bundle-add-to-cart.js`, unchanged in how it adds; it now reads `data-items` again at each submit |
| The template | `templates/product.landing.json` (a product's template suffix `landing`) |
| Dev store product and its read back | `scripts/seed_landing_demo.py`, `tests/live_landing_readback.cjs` |

## How it works

**The picker is the product's own variants.** The page reads `product.variants`. Each variant is a radio named `id`, inside the add to cart form, so without JavaScript the form still posts the ticked pack. The first word of a variant's first option is its unit count (`2 packs` is 2). A variant whose option has no leading number gets no saving and no price each.

**The saving is worked out, never typed.** The unit price is the price of the pack with the fewest units divided by its count. A pack's full price is that unit price times its count, and the saving is the difference as a whole percent, rounded down, shown only when it is above zero. A 2 pack at 45.00 against a 1 pack at 25.00 reads "Save 10%" and "22.50 each". A pack that costs more than the singles shows nothing.

**Choosing a pack redraws, it does not reload.** The price, the struck compare at price, the sticky bar's pack and price are replaced from data attributes Shopify already formatted with its `money` filter, so the script formats nothing. Both add to cart elements are pointed at the chosen variant, and the address gets `?variant=<id>` so a reload or a shared link keeps the pack.

**One add element, twice.** The main button and the sticky bar are both `<bundle-add-to-cart>` (see [bundle-cart-api.md](bundle-cart-api.md)): one `POST /cart/add.js` with the line property `_funnel: landing`, then the header count and the cart drawer redrawn with the Section Rendering API.

**The sticky bar** is printed hidden and an IntersectionObserver shows it while the main add to cart button is off screen and hides it again when the button is in view. There is no scroll listener. Without JavaScript it stays hidden and the main button is all there is. The setting `show_sticky` turns it off.

**Speed.** The picture is the only eager image (`fetchpriority="high"`, widths for 390, 750 and 1100) and the thumbnails are lazy. The section adds one stylesheet (about 6 KB) and one script (about 4 KB with its comments, uncompressed) of its own, plus the shared add element; no font, no icon library, no app. FAQ items are `<details>` elements, so they need no script.

**The FAQ and the guarantee** are blocks and settings in the theme editor. The FAQ also prints FAQPage structured data built from the same blocks; the answer is stripped of tags and a question cannot close the script tag. The guarantee block is hidden when its text is empty, and its setting says to write only a promise the store keeps.

## How it was checked

- `node tests/landing.test.cjs` (`npm run test:landing`): the real Liquid through LiquidJS, then a real Chromium against the stand-in storefront. It reads the markup (one h1, a radio per pack, the ticked pack, saving floored from 16.67 to 16, no "Save 0%", no saving on a dearer pack, a sold out pack disabled, a one variant product with no picker, no duplicate ids, escaping of every text), drives the picker with the mouse and the arrow keys, adds from the main button and from the sticky bar, checks the add line sent (`{ id, quantity: 1, properties: { _funnel: 'landing' } }`), a refused add, the sticky bar's show and hide on scroll, JavaScript off (bar hidden, the form posts the ticked pack), an editor style swap of the section, the observer and listener removed when the element leaves the page, and layout at 390 and 1280 px.
- `node tests/landing_mutants.cjs` (`npm run test:landing-mutants`): one planted defect at a time in the Liquid, the script, the shared add element and the CSS, and the suite must go red on each.
- `shopify theme check` on the root theme: 0 offenses in the landing files (`node scripts/theme_check_root.cjs --own "landing"`). The whole theme's count rises by the four new locale keys in each of the other languages, which only have English.
- `node tests/live_landing_readback.cjs`: the page read back over HTTP from an unpublished theme on the development store (`landing-product-demo`), see below.

## On the development store

`scripts/seed_landing_demo.py` made the product `board-wax-pack` on `dac-dev-store.myshopify.com`: one option, Pack, with 1 pack at 25.00, 2 packs at 45.00 (compare at 50.00) and 4 packs at 80.00, the picture of the store's sample ski wax, template suffix `landing`. The theme was pushed unpublished as `landing-product-demo` with the Shopify CLI. The read back signs in to the password page and loads `/products/board-wax-pack?preview_theme_id=...`: 9 of 9 checks pass ([run file](test-runs/landing-live-readback.json)). Shopify's own Liquid printed the three packs with their ids, the prices through its `money` filter, "Save 10%" and "Save 20%" with "22.50 each" and "20.00 each" (so the integer division behaves as the stand-in's does), both add lines, the guarantee, the benefits, the FAQ and its structured data, and the picture with width, height, `loading="eager"` and `fetchpriority="high"`. `?variant=` for the 2 pack ticks the 2 pack. The three assets answer 200.

## Limits

- It is a development store with a sample product and sample copy. The guarantee, FAQ and benefits in `templates/product.landing.json` are placeholder text for the demo, and the picture is the store's sample ski wax. The page was never live and sold nothing.
- The pack picker, the sticky bar and the add to cart were exercised in Chromium against the stand-in storefront, not in a browser on the development store. The store read back is HTTP only, so what a browser does there (choosing a pack, the bar, the drawer) is covered by the stand-in alone.
- Page speed on the store was not measured for this page (`perf/audit.mjs` was not run on it). The figures above are what the section adds, not a Lighthouse score.
- The hosted checkout, payments, shipping rates, store policies and a connected domain are store settings this repo does not change. A later run took this page's 2 packs option through the hosted checkout with the test gateway and published the store policies: [checkout-test.md](checkout-test.md). A connected domain and real payments were not set up. The sale sections' real store record is in [STORE_CHECK.md](STORE_CHECK.md).
- Only English locale keys exist for the section. The unit count comes from the first word of the first option, so a store that names packs another way (a "Bundle of 4") gets no saving line until its option starts with the number.
- The legacy theme in `legacy-theme/` has its own copy of the add element and does not have this section.
