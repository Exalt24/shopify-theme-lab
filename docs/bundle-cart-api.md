# Bundle add to cart: the AJAX Cart API and the Section Rendering API

*Reference for the bundle button's cart behaviour. The overview is in the [README](../README.md).*

The bundle block on the sale landing page used to post its form to `/cart/add`, which reloads the page and lands on the cart. It now adds the bundle without leaving the page and redraws the header cart count and the cart drawer from the server's own answer.

| Piece | File |
|---|---|
| A custom element, `<bundle-add-to-cart>`, that does the add and the refresh | `assets/bundle-add-to-cart.js` |
| The section that prints the element, the line to add and the texts | `sections/bundle-contents.liquid` (the add to cart setting), `assets/section-bundle-contents.css`, `locales/en.default.json` |
| A stand-in storefront and the Chromium tests | `tests/render/store_stand_in.cjs`, `tests/bundle_cart.test.cjs`, `tests/bundle_cart_mutants.cjs` |
| The same flows against the development store, and a subset of the planted defects served to the live page | `tests/live_bundle_cart.cjs`, `tests/live_mutants.cjs` |

## What it does

1. **AJAX Cart API.** A submit sends one `POST /cart/add.js` with a JSON body, `{ "items": [{ "id": <variant>, "quantity": 1, "properties": { "Includes": "<the parts>" } }] }`. The line comes from the `data-items` attribute the section prints, so the section decides what is sold and the script only sends it. The `Includes` property makes the drawer list what is in the bundle.
2. **A refused add is shown inline.** A 422 carries `{ status, message, description }`. The description is written into a status region under the button with `textContent`, so a response can never inject markup. The cart is redrawn quietly afterwards, because a 422 can still be a partial add (see below): the error stays on screen, the drawer is not opened, and a node whose markup did not change is not written. A network failure, or a reply that is not JSON (the storefront answers a burst of requests with a 429 "Verifying your connection" page), shows a generic line from the locale file.
3. **Section Rendering API.** After an add the element sends `GET /cart?sections=cart-icon-bubble,cart-drawer`, with no `Accept` header. The reply is `{ "cart-icon-bubble": "<html>", "cart-drawer": "<html>" }`. Each string is parsed with `DOMParser`, and only the target node is replaced: the content of `#cart-icon-bubble` and the inner panel of `cart-drawer`. A node whose markup did not change is not written, a section id that is missing or null in the reply is skipped, a reply with none of the requested sections is a failed refresh, and the drawer's `is-empty` class is copied from the new markup. Then the drawer is opened if the theme has one.
4. **One write at a time, one refresh at a time.** The button is locked while the add is in flight and a second submit during it is ignored. The refresh that follows is separate: a newer refresh aborts the older one with an `AbortController`, so a slow older reply cannot paint over a newer cart.
5. **Written like `sale-countdown.js`.** `connectedCallback` adds the submit listener and `disconnectedCallback` removes it and aborts the refresh in flight, so the theme editor's re-render, which swaps the node without running page JavaScript again, never leaves two listeners. With JavaScript off, or `data-items` it cannot read, the form posts to `/cart/add` as before and the form carries the same `Includes` property.

The section prints the element only when the "Show an add to cart button" setting is on. The two section ids and the targets in the script are stock Dawn's (`cart-icon-bubble`, `cart-drawer`); a theme with other cart markup changes the `TARGETS` table at the top of the script.

## How it was checked

*Counts from runs on 2026-12-01.*

| Check | Result |
|---|---|
| `node tests/bundle_cart.test.cjs`: the real section rendered through LiquidJS into a page in Chromium, the real script, a stand-in server answering `/cart/add.js` and `/cart?sections=` | 24 of 24 |
| `node tests/bundle_cart_mutants.cjs`: one planted defect at a time in the script or the Liquid | 25 of 25 caught (19 in the script, 6 in the Liquid) |
| `node tests/liquid.test.cjs` and `node tests/liquid_mutants.cjs`: the section's new attributes and escaping through LiquidJS | 25 of 25 pass (5 added for the button); 23 of 23 planted defects caught (7 added) |
| `node tests/live_bundle_cart.cjs`: the same flows in Chromium against the development store | 9 of 9 pass in an ordinary Edge window (Playwright attached over its debug port) against the unpublished theme `sale-sections-demo`, run as three parts (`LIVE_PART=a` changes nothing in the store, `LIVE_PART=b` changes the bundle variant inventory, `LIVE_PART=c` is the rest: 4, 2 and 3 checks) because the store needs minutes to show an inventory change and a headed window should not stay open long; `node tests/live_mutants.cjs` served four planted defects to the live page (part a) and 4 of 4 turned the live suite red |
| `shopify theme check --output json` | whole theme 615 offenses, 0 in the bundle section, its CSS, its script and the locale keys; 600 of the 615 are `MatchingTranslations` (the 4 keys added today are in `en.default.json` only, not in the 30 other locale files: 120 of the 600) |

What the Chromium tests cover: the request body and its order (the add, then the sections request), no navigation and the same document afterwards, the header count and the drawer after the add, only the two target nodes written (every other node is the same node and gets no mutation), an unchanged refresh writing nothing, a refused add (sold out, and the stock limit) showing the message with the cart and the header unchanged, a multi-line request adding none of its lines, two submits in one tick adding once, a second add leaving one submit listener and the same nodes, removal of the section removing its listener and aborting its refresh, a re-rendered section adding once, a slow older refresh not overwriting a newer cart, a failed refresh, a network failure and a 429 page, markup in an error message, items it cannot read, a theme with no drawer, and an unknown section id.

The planted defects are: the refresh skipped, the 422 ignored, the listener left behind on removal, no abort of a stale refresh, no abort on removal, the wrong section ids requested, the add lock removed, the lock never released, the error written as HTML, an unchanged node rewritten, a bare array instead of `{ items }`, the drawer not opened, the empty class not copied, unreadable items still blocking the form post, an aborted refresh reported as an error, and in the Liquid a wrong section id, the add endpoint without `.js`, a quantity of zero, the includes text dropped, the items attribute not escaped, and the element printed with the button off.

**Two things the run against the real store found that the stand-in had not shown, both now fixed and covered by a test:**

- `GET /cart?sections=...` with an `Accept: application/json` header does not return sections. The store answers with the cart's own JSON. The first version sent that header and painted nothing while still saying "Added to your cart." The request now carries no `Accept` header, and a reply that holds none of the requested sections is reported as a failed refresh instead of a success. The stand-in now answers a JSON `Accept` the same way, so a test catches the header.
- A 422 from `/cart/add.js` does not mean nothing was added. A request for a bundle line plus 999 of a product with 10 in stock answered 422 "Only 10 items were added to your cart due to availability." and the cart held 11 items. So the script redraws the cart after a refused add as well, quietly: the error stays on screen, the drawer is not opened, and a header that was stale (a cart emptied in another tab) is corrected. An earlier version of this page and of the script's comment said Shopify adds every line or none; that was wrong for a quantity above the stock.

The store's own texts, read on 2026-12-01: "The maximum quantity of this item is already in your cart." (the one in stock is already in the cart), "Only 10 items were added to your cart due to availability." (a clamped quantity) and, with the cart empty and the bundle at zero stock, "The product 'Rider Starter Bundle' is already sold out." The stand-in uses similar wording, not these exact strings.

![The cart drawer open after the bundle was added, with the Includes property and the confirmation under the button](store-check/cart-api-after-add.png)

![The store's own refusal at the stock limit, shown under the button with the cart left at one](store-check/cart-api-limit-error.png)

![A stale page whose bundle has sold out: the store's message under the button and the header cart count corrected to empty](store-check/cart-api-sold-out-error.png)

What the live suite does: one click adds with a `POST /cart/add.js` and a `GET /cart?sections=cart-icon-bubble,cart-drawer`, the header goes from nothing to 1, the drawer lists the bundle and its `Includes` property, the document is the same one afterwards (no navigation); a second add leaves one submit listener of the element's own and the same header and drawer nodes; two submits in one tick add one bundle; a bundle set to one in stock accepts the first add and refuses the second with the store's text and the header unchanged; a stale page offering a bundle that has since sold out shows the 422 inline and the redraw corrects the stale header; a partly refused request redraws to what the store did add; a slow older refresh (held back for three seconds in the browser) does not paint over a newer cart; removing the section aborts its refresh in flight and leaves no listener.

The only store change is the bundle variant's inventory for the limit and sold-out cases. It was untracked (`tracked` false, policy DENY, quantity 0) before, it is read first and put back in a `finally` block, and the run reads it back (untracked, DENY, 0, "restored"). The carts it filled were cleared with `/cart/clear.js`. Two checks that need the store's own timing: an inventory change shows on the storefront a moment after the Admin API accepts it (the first live run got "already sold out" for a bundle set to one a second earlier), so the suite waits for `/products/rider-starter-bundle.js` to report the new state; and the storefront answers a burst of requests, and a headless browser, with a bot check ("Verifying your connection", "Just a moment..."). The suite spaces its cart requests 1.5 seconds apart and runs in an ordinary Edge window, and it does not try to get past that check. After many runs in a short time the store also answered `/cart/add.js` with a 422 whose text is "Please try again in a few minutes"; the button shows it like any other refusal, and the live suite has to be left alone for a while after that.

## Not tested on

- **A theme that is not Dawn-based** (the section ids and the two selectors in `TARGETS` are stock Dawn's). One legacy theme, Timber, was run with a changed `TARGETS` table: [legacy-theme.md](legacy-theme.md).
- **Cart type "notification" or "page".** Only the drawer was run on the store. The no-drawer path was run against the stand-in, where the header still updates.
- **Another browser.** Chromium (Playwright) for the stand-in tests and Edge for the live run. Firefox and Safari were not run.
- **A screen reader.** The message region is a `status` region and becomes an `alert` for an error, but no screen reader was run on it.
- **The theme editor.** Its re-render was simulated by replacing the node in Chromium. The editor itself was not used on the button.
- **Markets, other languages and other currencies.** `routes.cart_url` and `routes.cart_add_url` are used, so a localised path should work, but only the store's default market was run.
- **Selling plans, gift cards, line item properties other than `Includes`, cart notes, discount codes in the drawer and checkout.** The add and the redraw were checked, not what happens after the drawer.
- **Real traffic, a slow or offline network, and a bundle with more than one line from the section.** The section prints one line. The script sends several, and that was exercised with a hand-built second line, not from a section.
- **The stand-in is not Shopify.** Its response shapes were read from the store, but its drawer and header markup is a short copy of Dawn's.
- **The bot check.** A headless browser was challenged by the storefront during some of these runs and the live suite needs a browser the check lets through; on another day or another network the live suite may not run at all.
