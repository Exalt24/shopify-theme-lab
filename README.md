# shopify-theme-lab

[![CI](https://github.com/Exalt24/shopify-theme-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Exalt24/shopify-theme-lab/actions/workflows/ci.yml)

![The sale hero counting down to a fixed instant, then the bundle block with its saving worked out from the prices](docs/demo.gif)

*The sale hero and bundle block rendered from the real Liquid files: a countdown to one absolute time, then the saving worked out from the actual prices.*

Liquid additions to a Dawn-based Shopify theme on a dev store, plus a measured performance diagnosis. They fix gaps the stock theme leaves open and add four funnel page types, an A/B test harness, a Convert split test and a GemPages landing page.

Proof: `theme check` reports 0 offenses on the sale sections' own files. The landing page section passes 27 of 27 and catches 53 of 53 planted defects, and its page read back from an unpublished theme on the development store passed 9 of 9. The bundle button's flows passed 9 of 9 against the store in Edge, and the funnel pages passed 18 of 18 read back. Every suite with its count and date is in [docs/test-results.md](docs/test-results.md).

Store: `dac-dev-store.myshopify.com` (development store, password-protected). Checked with Shopify's `theme check` and pushed with the Shopify CLI. The stock theme has its own offenses ([docs/verification.md](docs/verification.md)).

Open copies: [sale sections](https://sale-sections-preview.pages.dev/), [landing page](https://sale-sections-preview.pages.dev/landing), [advertorial](https://sale-sections-preview.pages.dev/advertorial), [listicle](https://sale-sections-preview.pages.dev/listicle).

## What it is and why

A Dawn-based Shopify theme leaves gaps. The theme emits no BreadcrumbList structured data. A technical catalogue needs a specification table that adds a spec without a theme change. A sale page written outside the theme cannot be pasted into it.

This repo holds those additions as Online Store 2.0 pieces that read the theme's own settings. It also holds a Lighthouse diagnosis of a public storefront that points at third-party scripts rather than image compression.

## Brand kit, banners and collection graphics

This kit sets the brand identity consistency rules for a sample menswear brand, and draws its premium banners and collection graphics from one settings file. See the [brand guide](brand-kit/STYLE.md) and the [drawing script](brand-kit/render.py). It is graphic design work with typographic rules: a serif for names and headlines, a plain sans for body text and letter spaced capitals for small labels.

![Menswear banners and collection cards](brand-kit/out/sheet.png)

## New: a Claude-generated page, converted into native Shopify sections (October 2026)

`design-source/winter-sale.html` is a landing page written by Claude (October 2026) as the stand-in for a design handed over. It is one HTML file with hex colours, English
baked in, and a script that runs on `DOMContentLoaded`. It cannot be pasted into a theme. This repo holds its conversion
into editable Online Store 2.0 pieces, and a list of what had to change and why ([`docs/CONVERSION.md`](docs/CONVERSION.md)).

The pieces: `sections/sale-event-hero.liquid` (a hero with a countdown), `sections/bundle-contents.liquid` (a bundle block that works the saving out from the real prices), a sale landing page and collection template, `DESIGN.md` and `scripts/seed_sale_demo.py` (dev store data, with a discount that ends when the countdown does).

The sections take their colours from the theme's colour schemes, end the countdown at one absolute instant and keep the bundle as its own product with its own price. The behaviour list with the trade-offs is in [docs/sale-sections.md](docs/sale-sections.md).

## New: the bundle button adds without a page reload (December 2026)

`assets/bundle-add-to-cart.js` is a `<bundle-add-to-cart>` custom element. It sends one `POST /cart/add.js` (the AJAX Cart API), shows a 422 next to the button, then redraws only the header cart count and the drawer with the Section Rendering API. Without JavaScript the form still posts to `/cart/add`. The limits are in [docs/bundle-cart-api.md](docs/bundle-cart-api.md).

## New: the bundle block ported to a legacy theme (December 2026)

`legacy-theme/` is a pre Online Store 2.0 theme: Shopify's open Timber framework at tag `v2.2.2` (MIT) with the bundle block and its button ported in the legacy way, with `.liquid` templates, `{% section %}` placement and settings in `config/settings_data.json`.

The tests pass 29 of 29 and catch 37 of 37 planted defects, and the pushed unpublished theme `legacy-timber-demo` passed the same flows 8 of 8 in Edge. The limits are in [docs/legacy-theme.md](docs/legacy-theme.md).

## New: four funnel page types as native sections (December 2026)

Four direct response page types are now Online Store 2.0 sections with typed settings, presets, locale keys and templates, and no page builder or app:

- **Advertorial** (`sections/funnel-advertorial.liquid`): a long form article at a reading width, a disclosure label and a product bar that sticks to the bottom of the screen without a script.
- **Listicle** (`sections/funnel-listicle.liquid`): numbered reasons that count up or down, ending on a product button.
- **Quiz** (`sections/funnel-quiz.liquid`, `assets/funnel-quiz.js`): one question at a time, scored against a `quiz_tags` metafield on the products of a collection. A tie goes to the first product and a sold out product is never picked.
- **Upsell** (`sections/funnel-upsell.liquid`): one related product added with `POST /cart/add.js`, then the header count and the cart drawer are redrawn with the Section Rendering API, like the bundle button.

The quiz result and the upsell reuse the bundle button's `<bundle-add-to-cart>` element, which now also sends a `cart:added` event. They were checked in Chromium at 390 and 1280 px against a stand-in storefront, and read back from an unpublished theme on the development store. Visits were scripted: [docs/funnel-pages.md](docs/funnel-pages.md).

## New: an A/B test harness in the theme (December 2026)

`assets/ab-test.js` is an `<ab-test>` custom element. It places a visitor with a stable hash of a first party visitor id and the experiment name, at a split set per experiment, and keeps the placement in a cookie. Both variants are in the page and hidden until one is chosen. `scripts/ab_analysis.cjs` gives a two proportion z test, a sample size and a sample ratio check, and says NOT READY until the planned sample is reached. See [docs/ab-test-harness.md](docs/ab-test-harness.md).

## New: a split test in Convert and a page builder on the development store

Convert Experiences (15 day free trial) runs one 50/50 split test on the advertorial's add to cart button, installed by `scripts/convert_snippet.py` in the unpublished theme `funnel-pages-demo` only. The GemPages page builder (free plan) is installed too, with one landing page saved, not published. Visits were scripted: [docs/ab-tool-and-builder.md](docs/ab-tool-and-builder.md). Kaching Bundles, AfterSell and Intelligems run there too: [docs/bundle-apps.md](docs/bundle-apps.md).

## New: a single product landing page (December 2026)

`sections/landing-product.liquid` is one section for a product template: a picture, headline and benefits, a pack picker built from the product's variants (1, 2 or 4 packs) with the saving worked out from the prices, an add to cart button that adds without a reload, a sticky bar, a guarantee and a FAQ. It was read back from an unpublished theme on the development store. The limits are in [docs/landing-page.md](docs/landing-page.md).

One test order (a declined card, then an approved one, flat shipping, the test gateway) went through the hosted checkout, and the store's four policies are published. One product graphic was made in Canva (free plan): [docs/checkout-test.md](docs/checkout-test.md).

## New: Squarespace to Shopify migration scripts (December 2026)

`migration/` turns a Squarespace product export and its WordPress XML export into a Shopify product CSV, smart collections, pages, blog posts and 301 redirects from the old addresses, then reads the store from outside to check them. It was built from the two vendors' help pages and run against the development store with the sample export in `migration/sample/`: Shopify's importer took 5 products and 8 variants, and the storefront check passed 19 of 19. Store design is handled separately: [docs/squarespace-migration.md](docs/squarespace-migration.md).

## New: shipping rates set through the Admin API (December 2026)

`scripts/set_shipping.py` sets a flat rate and a free shipping rate over a subtotal threshold on the development store with `deliveryProfileUpdate`, reads them back and changes nothing on a second run: [docs/shipping-rates.md](docs/shipping-rates.md).

## New: an email campaign in Shopify Messaging (December 2026)

A sale email built in Shopify Messaging on the development store from the Upcoming sale template, with its subject, preview text and the email subscribers segment, saved as a draft.

## New: FAQ from metaobjects, subscribe and save, store events (December 2026)

Run on the development store from an unpublished theme and read back over HTTP (`tests/live_store_ops_readback.cjs`, results in `docs/test-runs/store-ops-live-readback.json`).

- `sections/faq-metaobjects.liquid` reads a `faq_item` metaobject (question, answer, position) and writes the FAQPage structured data from the same entries, so the store team edits questions in the admin. `scripts/seed_faq_metaobjects.py` creates the definition with storefront access and upserts the entries through the Admin GraphQL API, and refuses any shop but the development store.
- `sections/subscribe-and-save.liquid` shows the one time price beside each selling plan's price for the selected variant and posts `selling_plan` with the add to cart form. Selling plans are the storefront data subscription apps write; it was run against the sample product that has them.
- `snippets/tracking-tags.liquid` with `assets/store-events.js` sends `view_item` and `add_to_cart` to `dataLayer` for Google Tag Manager and `ViewContent` and `AddToCart` to the Meta Pixel, with one event id on both. The container and pixel ids come from shop metafields, and a blank or malformed id loads nothing. One `{% render %}` line in the layout turns it on (the comment at the top of the snippet).
- `snippets/hub-events.liquid` sends page views, product views and add to cart to the collector of [api-analytics-hub](https://github.com/Exalt24/api-analytics-hub), with the ad click ids of the landing link, only after the visitor says yes. The sale is reported by the store's webhook from the server, and `pixels/checkout-completed.js` uses the same `purchase.<order id>` event id so Meta counts it once. One render line turns it on: `{% render 'hub-events', hub_url: '...', hub_key: '...' %}`. The layout as it was before the line is in `docs/hub-events/`.
- `pixels/checkout-completed.js` is a Shopify custom pixel for the purchase event on checkout, to be pasted under Settings > Customer events with the two ids filled in. It is tested in a sandbox with a sample checkout.

## New: a monthly email built once for Klaviyo, Mailchimp and HubSpot (December 2026)

Open copies: [monthly email](https://sale-sections-preview.pages.dev/email-monthly) and [welcome email](https://sale-sections-preview.pages.dev/email-welcome).

`email/src/monthly.html` is a table layout with inline styles, an Outlook (VML) button and ghost tables, columns that stack on a phone, dark mode colours, a preheader and alt text. `npm run email` writes one file per platform into `email/dist/` with that platform's own first name fallback, conditional block, address and unsubscribe tags; a new month is a new `email/src/monthly.json`. The HubSpot file is uploaded to a HubSpot developer test account with `hs cms upload`, where it is registered as an email template available for new emails (read back through the templates API). A second email, the welcome one (`email/src/welcome.html`: a dark header band and three numbered steps), goes through the same build and checks. Both emails were opened in Gmail on the web (2026-12-30) and rendered as designed. `email/check.cjs` fails a file that Gmail would clip, has an image without alt or width, a relative link, an unbalanced tag or condition, or no unsubscribe link. `npm run test:email` plants each of those faults and also lays the email out in Chromium at desktop and phone widths, with and without the style block.

The welcome email follows a Figma frame, "Welcome email 600" (600 by 1080), which I made by importing an SVG I wrote into a Figma file. `email/figma_check.cjs` lays the built email out in Chromium and holds it against the values read from that frame through Figma's REST API: the colour, size and position of each box, the typeface, size, weight, colour, spacing and position of each line, and the words themselves. It fails on a mismatch, and `npm run test:figma` plants faults to show that it does. The frame's values are saved in `email/figma/welcome.frame.json`, so CI runs without a token; `node email/figma_check.cjs --pull` reads the frame again and exports it (the free Figma plan allows only a few API file reads). The frame is set in Arimo, which is drawn to Arial's widths, so the email keeps its Arial stack.

<img src="email/figma/welcome.frame.png" width="360" alt="The welcome email frame exported from Figma">

## New: a product configurator and a discount code that switches itself off (December 2026)

`sections/product-configurator.liquid` is for a product sold in combinations (size, module count, colour) with priced add-ons. The add-ons are the products listed in the product metafield `custom.add_ons`. It finds the variant for the chosen options, keeps the total and the button current, and adds the variant and each ticked add-on in one `/cart/add.js` request, each add-on labelled with what it belongs to. `scripts/seed_configurator_demo.py` creates the sample product (18 variants), its add-ons and a discount code with its start and end already set. `tests/configurator.test.cjs` renders the section and runs its script in Chromium.

## New: live chat and product reviews apps on the development store (December 2026)

Shopify Inbox, Judge.me and Loox are installed on the development store, each on its free plan. A storefront chat went from the AI assistant's product answer to my reply from the staff inbox, and both review widgets on the product page show a test review of mine. Settings and pictures are in [docs/store-apps.md](docs/store-apps.md).

## What is in here

| Piece | What it does | Reference |
|---|---|---|
| `snippets/seo-breadcrumb-jsonld.liquid` | BreadcrumbList structured data, which the theme emits nowhere, with absolute URLs from `request.origin` and every value through `\| json` | [docs/seo-and-spec-table.md](docs/seo-and-spec-table.md) |
| `sections/product-spec-table.liquid` | A metafield-driven specification table, so adding a spec needs no theme change, with the specs reaching the theme's own Product node | [docs/seo-and-spec-table.md](docs/seo-and-spec-table.md) |
| `perf/app-cost.mjs`, `perf/audit.mjs` | Third-party cost per origin, and Lighthouse median-of-N against a password-gated dev store | [docs/performance.md](docs/performance.md) |
| The original diagnosis | Lighthouse mobile on a public storefront: performance score 39, LCP 43.0 s, TBT 870 ms, 500 requests, 5,921 KB; two thirds of the weight is third-party | [docs/performance.md](docs/performance.md) |

Reference pages in `docs/`: [squarespace-migration](docs/squarespace-migration.md), [shipping-rates](docs/shipping-rates.md), [landing-page](docs/landing-page.md), [funnel-pages](docs/funnel-pages.md), [ab-test-harness](docs/ab-test-harness.md), [ab-tool-and-builder](docs/ab-tool-and-builder.md), [behavior-analytics](docs/behavior-analytics.md), [test-results](docs/test-results.md), [bundle-cart-api](docs/bundle-cart-api.md), [legacy-theme](docs/legacy-theme.md), [sale-sections](docs/sale-sections.md), [storefront-and-preview](docs/storefront-and-preview.md), [overlay-and-own-theme](docs/overlay-and-own-theme.md), [seo-and-spec-table](docs/seo-and-spec-table.md), [performance](docs/performance.md), [cro-review](docs/cro-review.md), [verification](docs/verification.md), [STORE_CHECK](docs/STORE_CHECK.md), [CONVERSION](docs/CONVERSION.md).

![The sale landing page on the real storefront](docs/store-check/landing-desktop-manila.png)

## Architecture

The repo is an overlay on Shopify's stock Dawn theme. Most stock files are git-ignored on purpose (see `.gitignore`). The sale sections are two Liquid sections (`sections/sale-event-hero.liquid`, `sections/bundle-contents.liquid`) with one CSS file each, two scripts (`assets/sale-countdown.js`, a `<sale-countdown>` custom element, and `assets/bundle-add-to-cart.js`, a `<bundle-add-to-cart>` one) and two templates. `scripts/seed_sale_demo.py` seeds the dev store. `tests/` holds the Chromium and LiquidJS suites, `perf/` the measurement scripts and `preview/` the static copy, `legacy-theme/` a second, legacy theme. The tracked stock or edited files and the copy list are in [docs/overlay-and-own-theme.md](docs/overlay-and-own-theme.md).

## Run it

You need the Shopify CLI and a dev store for the push, and Node 20 or newer for the tests and the preview (Playwright 1.64). Node 20.19 or newer is needed for `npm run css` (Sass), and Node 22.19 or newer for `perf/audit.mjs` (Lighthouse).
```bash
shopify theme check
shopify theme push --unpublished
npm install
npx playwright install chromium
npm run preview
```

`npm run preview` renders both sale sections from the real files, fed with the dev store's own product titles, prices and images read from its public Storefront API, and screenshots them at 390px and 1280px. It needs the stock Dawn files this repo overlays, so run it from a checkout of Shopify's Dawn v9.0.0 or earlier with this repo's files copied over it (setup in [docs/storefront-and-preview.md](docs/storefront-and-preview.md)). To use the sections in your own Dawn-based theme, copy the files listed in [docs/overlay-and-own-theme.md](docs/overlay-and-own-theme.md) and merge the new locale keys into your own locale file. The seed scripts seed the author's development store only and refuse any other shop.

![Laptop width](preview/laptop-1280.png)
![Phone width](preview/phone-390.png)

## Tests

```bash
npm test && npm run test:mutants
npm run test:liquid && npm run test:liquid-mutants
npm run test:spec
npm run test:cart && npm run test:cart-mutants
npm run test:legacy && npm run test:legacy-mutants
npm run test:funnel && npm run test:funnel-mutants
npm run test:landing && npm run test:landing-mutants
npm run test:ab && npm run test:ab-mutants
npm run test:ab-analysis && npm run test:ab-analysis-mutants
npm run test:shipping && npm run test:shipping-mutants
npm run test:migration && npm run test:migration-mutants
npm run test:email && npm run test:figma
npm run check:theme
```

The tests need Playwright (`npm install`, then `npx playwright install chromium`); the migration tests need Python 3.9 or newer and `curl` instead. Every suite with its latest count and date is in [docs/test-results.md](docs/test-results.md); the proof line at the top has the headline figures.

## Next steps

What comes next:

- Build and save a page by hand in the editor.
- Click through the funnel pages on the development store and wire the A/B events into Google Tag Manager.
- Take the sale through Shopify's hosted checkout page (the discount was read from a real cart).
- Support bundle quantities beyond one part.
- Price every variant of a multi-variant bundle (today it prices the first available one).

Two limits of the hero (the typed-time zone picker's five fixed offsets, and the contrast of the `accent-2` and `background-2` colour schemes) are written up in [docs/sale-sections.md](docs/sale-sections.md#known-limits).

The performance figures are Lighthouse mobile lab figures and the app-cost figures are an upper bound ([docs/performance.md](docs/performance.md)).

## Stack

Liquid on Shopify's Dawn theme and on Timber (a legacy theme), vanilla JavaScript custom elements, the Shopify CLI and `theme check`, JavaScript tests on Node with Playwright and LiquidJS, Sass, Lighthouse, and Python 3 for the seed and migration scripts.

## License

This repository is an overlay on Shopify's stock Dawn theme. That is MIT with Shopify's added condition that it is used to develop themes that work with Shopify. The full text is in `LICENSE`, next to the MIT licence of my additions. `legacy-theme/` is Shopify's Timber (MIT), with its licence in `legacy-theme/LICENSE`.
