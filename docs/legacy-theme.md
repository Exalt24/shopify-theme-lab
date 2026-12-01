# Legacy theme: the bundle button ported to a pre Online Store 2.0 theme

*Reference for `legacy-theme/`. The overview is in the [README](../README.md).*

Everything else in this repo is Online Store 2.0: JSON templates and section schemas on Dawn. `legacy-theme/` is the other kind. It is a vintage theme, where every template is a `.liquid` file, sections are placed by name with `{% section %}`, and their settings live in `config/settings_data.json`. The sale bundle block and its add to cart button are ported into it, and the port is tested and pushed to the development store as an unpublished theme.

| Piece | File |
|---|---|
| The base theme: Shopify's Timber at a pinned tag, MIT | `legacy-theme/` (see `legacy-theme/README.md` for what is unchanged and what changed) |
| The bundle block as a static section with its schema | `legacy-theme/sections/bundle-contents.liquid`, `legacy-theme/assets/section-bundle-contents.css` |
| The cart link of the header and a cart summary, as sections the Section Rendering API can redraw | `legacy-theme/sections/header-cart.liquid`, `legacy-theme/sections/cart-summary.liquid` |
| The template that places the sections, no JSON template | `legacy-theme/templates/page.sale-landing.liquid` |
| Theme settings and the static section settings | `legacy-theme/config/settings_schema.json` (one group added), `legacy-theme/config/settings_data.json` |
| The button | `legacy-theme/assets/bundle-add-to-cart.js` |
| The tests | `tests/legacy_bundle_cart.test.cjs`, `tests/legacy_mutants.cjs`, `tests/render/legacy_theme.cjs`, `tests/live_legacy_theme.cjs` |

## Which legacy theme, and why not Debut

I tried Debut first, the legacy theme most stores had. Its public repository, `github.com/Shopify/debut`, answers 404 on 2026-12-01 (`gh api repos/Shopify/debut` and `git ls-remote` both), so there is no tag to pin and no licence file to read. The development store does carry Shopify's Debut 17.1.0 as an unpublished theme (`debut-vintage-theme`). I pulled it with the Shopify CLI into a scratch folder and read it, to see how a real vintage theme is laid out (`templates/product.liquid` is two `{% section %}` tags, `layout/theme.liquid` places `header` and `footer` the same way, `config/settings_data.json` holds each static section under `current.sections`). None of its files are in this repo, because I could not read a licence for them.

The base is Shopify's open Timber framework instead: `Shopify/Timber`, tag `v2.2.2`, commit `3979f1dff1a6d4e1db7d3d04d29cdeae2c0fc8b4` (17 October 2016), MIT licence ("Copyright (c) 2006-2015 Shopify Inc.", kept as `legacy-theme/LICENSE`). The repository is archived. Timber predates sections, so it has no `sections/` folder at all: the three sections here are mine, written to the conventions of the Debut copy I read. What is Timber's, and old with it: `.scss.liquid` and `.js.liquid` assets, `{% include %}`, `script_tag`, a jQuery ajax cart that builds its drawer in the browser from a Handlebars template.

## How the port differs from the Dawn version

| | Online Store 2.0 (Dawn overlay) | Legacy (this theme) |
|---|---|---|
| Where the sections are placed | `templates/page.sale-landing.json`: a `sections` map and an `order` list | `templates/page.sale-landing.liquid`: one `{% section 'bundle-contents' %}` tag per section, in the order written |
| Where a section's settings live | in that JSON template | in `config/settings_data.json`, `current.sections["bundle-contents"].settings`, keyed by the section's file name |
| A product setting | stored as a handle in the template | stored as a handle in `settings_data.json`, and the section receives the product object |
| Colours | a colour scheme select, Dawn's `color-<scheme> gradient` classes | two theme settings (`color_bundle_bg`, `color_bundle_text`) in `settings_schema.json`, passed to the section's CSS as variables in an inline `<style>` |
| Schema | `tag`, `class`, `presets`, `t:` labels | no `presets` (a preset is what lets the editor offer a section to add; a static section is placed by the template's tag instead), no `tag` or `class`, plain English labels |
| Header cart count | `cart-icon-bubble`, a stock Dawn section | Timber hard-codes the cart link in `layout/theme.liquid`, and the Section Rendering API only returns sections, so the link moved into a new `header-cart` section; `#CartCount` and `#CartCost` keep their ids so Timber's own `ajax-cart.js` still finds them |
| Cart drawer | `cart-drawer`, a Liquid section | Timber's drawer is built in the browser by `ajax-cart.js` and cannot be redrawn by the Section Rendering API, so the page gets a `cart-summary` section (lines, what each includes, total) and the script finds no `cart-drawer` element and opens nothing |
| The button's script | `assets/bundle-add-to-cart.js` | the same file as the Dawn one with one change: its table of section targets (it also carries the `cart:added` event and `data-once` that the funnel pages added to the Dawn copy, kept identical on purpose). `tests/legacy_bundle_cart.test.cjs` fails if any other line drifts |
| Layout and class names | Dawn's `page-width`, `button`, `rem` spacing | Timber's `wrapper`, `btn`, `px` spacing |
| Locale | `en.default.json` keys under `sections.bundle_contents` | the same keys in Timber's `en.default.json`, plus two for the cart summary |

What did not need to change: the Liquid that works out the saving, the `{% form 'product' %}` tag, reading `bundle_items` from the product metafield, the `image_url` and `image_tag` filters (they work in any theme, so the section uses them rather than Timber's deprecated `img_url`), and the cart endpoints. `config/settings_data.json` had to change shape: Timber ships it in the old form (`"current": "Default"`, a preset name), which cannot hold section settings, so `current` is now the object form with the old preset kept beside it.

## What a legacy theme cannot do that Online Store 2.0 can

- **Add, remove or reorder sections on any page.** In this theme the page's sections are the tags written in the template. A merchant can edit a static section's settings in the editor but cannot add another section to that page; a developer edits the file. In Online Store 2.0 every JSON template is a list the merchant edits.
- **A template per page type built from sections.** Only the home page of a vintage theme (`{{ content_for_index }}`) takes dynamic sections. `page.sale-landing` here is a fixed arrangement.
- **Sections in the header and footer area as groups.** Section groups are an Online Store 2.0 feature. Here `header-cart` is placed in the layout by a tag, and the merchant cannot put another section next to it.
- **Dynamic sources.** Connecting a setting to a metafield in the editor belongs to Online Store 2.0 templates. The port reads the metafield in Liquid instead.
- **App blocks.** From Shopify's documentation: app blocks are added to sections in JSON templates. A static section in a vintage theme has no place for one. I did not test an app here.
- **`.scss.liquid` and `{% include %}` are deprecated.** Timber uses both, and `theme check` reports them (see below). The store still compiled the stylesheet and rendered the page.

## How it was checked

*Counts from runs on 2026-12-01.*

| Check | Result |
|---|---|
| `node tests/legacy_bundle_cart.test.cjs` (`npm run test:legacy`): the real template rendered through LiquidJS with `{% section %}` placing the real sections, in Chromium against a stand-in storefront whose `/cart?sections=` answers are the real `header-cart` and `cart-summary` sections | 29 of 29 |
| `node tests/legacy_mutants.cjs` (`npm run test:legacy-mutants`): one planted defect at a time in a copy of the theme | MUTANTS_LINE |
| `shopify theme check` on `legacy-theme/` (`node scripts/theme_check_summary.cjs legacy-theme`) | whole theme 207 offenses, 0 in the files this repo wrote; stock Timber v2.2.2 reports 138, and the 69 more are 70 `MatchingTranslations` (14 new keys missing from Timber's 5 other locale files) less one hard-coded `/cart` route that the move into a section removed |
| `shopify theme push --path legacy-theme --unpublished --theme "legacy-timber-demo"` | accepted by the store: theme `legacy-timber-demo`, #191661572317, unpublished |
| `node tests/live_legacy_theme.cjs`: the pushed theme's preview in an ordinary Edge window, the bundle button clicked twice | 8 of 8 ([run file](test-runs/legacy-live-run.json)) |
| the same live suite with three planted defects served to the page (`json-accept`, `wrong-target`, `refresh-skipped`) | 3 of 3 turn it red, 5 of 8 passing each ([run files](test-runs/)) |

What the stand-in suite covers: no JSON templates and no section groups in the theme, the template and the layout placing the sections by tag, `settings_data.json` feeding the section (the product handle, the heading, the colours) and every stored key being one the schema declares, no `presets` on a static section, the script identical to the Dawn overlay's outside its target table, every section id the block asks for existing as a file and having a target, then the button itself in Chromium: the add request and the sections request in order, the header count, the header total and the cart summary changing with no navigation, only the two target nodes written and the cart link element kept (so Timber's own click handler stays attached), a refused add (sold out, the stock limit, a partly accepted quantity) leaving the cart right, one submit adding once, one listener after a second add, removal aborting the refresh, a slow older refresh not overwriting a newer one, a failed refresh, a reply with no sections, a network failure and a rate-limit page, markup in an error shown as text, items it cannot read falling back to the normal form post.

The planted defects: the targets pointing at an element that is not there, a source element the section does not print, the script left with Dawn's section ids, the script drifting outside its target table, the refresh skipped, the 422 ignored, a refused add not redrawn, the listener left behind, no abort of a stale refresh, no abort on removal, the lock removed, an error written as HTML, an unchanged node rewritten, the sections request asking for JSON, a reply with no sections reported as a success, items it cannot read blocking the form post; in the section a wrong section id, the add endpoint without `.js`, a quantity of zero, the includes text dropped, the items attribute not escaped, the colour ignoring the theme setting, a preset added to a static section; in the cart sections the count id lost, the link id lost, the properties dropped, `item.properties.size` used; in the template a section tag removed (twice) or naming a file that does not exist; in the layout the cart count hard-coded again; in the settings the product handle wrong, `current` back to the preset-name form, a stored setting the schema does not declare, a theme colour setting missing from the schema; a locale text lost; a JSON template added.

**What the run on the real store found that the stand-in had not shown:** the first live run failed 1 check of 8. The cart summary showed the bundle and the total but not the `Includes:` line, because `item.properties.size > 0` behaved as false on the store for a line that has a property (the cause is not something I read; the `size` filter fixed it). The stand-in's LiquidJS answers true for `.size` on a plain object, so only the store showed it. The section now uses the `size` filter, as Debut's own cart does (`{%- assign property_size = item.properties | size -%}`), the stand-in's `size` filter counts a hash's keys the way Ruby does, a test fails if the section reads `properties.size` again, and a planted defect restores it. The failing first run is kept as [legacy-live-run-1-before-the-size-fix.json](test-runs/legacy-live-run-1-before-the-size-fix.json). The second run, after pushing the fixed section, passed 8 of 8.

![The landing page of the pushed legacy theme before the add, with the header reading 0 items](test-runs/legacy-before-add.png)

![The same page after two adds: the header redrawn to 2 items and the cart summary listing the bundle with its Includes line](test-runs/legacy-after-add-top.png)

### The store, before and after

The push created one new unpublished theme and changed no other. Themes on `dac-dev-store.myshopify.com` from `shopify theme list`, before (2026-12-01, before the first push) and after (after the last live run):

| Before | After |
|---|---|
| retro-ornamentation [live] #164746854621 | retro-ornamentation [live] #164746854621 |
| Horizon [unpublished] #164740464861 | Horizon [unpublished] #164740464861 |
| test-data [unpublished] #164740497629 | test-data [unpublished] #164740497629 |
| debut-vintage-theme [unpublished] #164740530397 | debut-vintage-theme [unpublished] #164740530397 |
| spec-and-seo-demo [unpublished] #164746789085 | spec-and-seo-demo [unpublished] #164746789085 |
| sale-sections-demo [unpublished] #189263937757 | sale-sections-demo [unpublished] #189263937757 |
| | legacy-timber-demo [unpublished] #191661572317 |

The push was `shopify theme push --path legacy-theme --unpublished --theme "legacy-timber-demo"`, with the Admin API access token of the development store passed to the CLI in `SHOPIFY_CLI_THEME_TOKEN` (the CLI's device sign-in needed the Shopify account login, which showed a human check on the day, and I did not try to get past it; the CLI accepts the token the same way). The fix to `cart-summary.liquid` was pushed with `--theme 191661572317 --only sections/cart-summary.liquid`. The live theme was never pushed to, published or edited. The pushed theme is kept, like the other lab themes. The store changed in no other way: the carts the live runs filled lived in the browser's own session and were cleared with `/cart/clear.js` at the end of each run.

## Not tested

- **Any other legacy theme.** One theme, Timber v2.2.2 with my three sections. The real Debut 17.1.0 on the store was read, not built on, not run with this button, and no other vintage theme (Brooklyn, Minimal, Supply, Venture and so on) was.
- **The theme editor on the legacy theme.** I could not sign in to the Shopify admin on the day (the account login showed a human check, which I did not try to get past), so nobody opened the static sections' settings in the editor. That `settings_data.json` is read by the store is shown by the rendered page (heading, sub text and the colour came from it), not by the editor.
- **Shopify's current theme store, or any theme submission.** `theme check` reports 207 offenses on the whole theme, 138 of them already in stock Timber.
- **A live shop.** A development store with sample data, one browser session, no orders, no checkout.
- **Timber's own drawer showing the cart.** The live suite checks that clicking the redrawn cart link sets the drawer's open class on the page (Timber's handler still fires). The screenshot captured afterwards does not show the drawer panel, so I make no claim that the drawer's contents were read.
- **The cart page, the notification cart type, other browsers, a screen reader, other markets, other languages, selling plans, discount codes.** Same limits as [bundle-cart-api.md](bundle-cart-api.md#not-tested-on).
- **App blocks and app embeds on a vintage theme.** Not run.
