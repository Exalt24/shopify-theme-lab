# Test results

*Every suite in the repo with its latest count and date. The overview is in the [README](../README.md).*

The tests need Playwright (`npm install`, then `npx playwright install chromium`). Each suite that has planted defects names them in the reference page linked from the README. The first rows are from runs on 2026-10-12; the rows dated 2026-12-01 are later.

| Check | Result |
|---|---|
| `shopify theme check --output json`, filtered to the sale sections' own files | 0 offenses |
| `node tests/countdown.test.cjs`: Chromium with a controlled clock | 22 of 22 |
| `node tests/countdown_mutants.cjs`: planted defects | 15 of 15 caught |
| `node tests/liquid.test.cjs`: the real section Liquid executed through LiquidJS with Shopify's objects stubbed | 25 of 25 (20 on 2026-10-12, 5 added 2026-12-01 for the bundle button's attributes) |
| `node tests/liquid_mutants.cjs`: planted defects in the Liquid | 23 of 23 caught (16 on 2026-10-12, 7 added 2026-12-01) |
| `node tests/bundle_cart.test.cjs` (`npm run test:cart`): the real section and script in Chromium against a stand-in storefront (2026-12-01) | 24 of 24 |
| `node tests/bundle_cart_mutants.cjs` (`npm run test:cart-mutants`): planted defects in the script and the Liquid (2026-12-01) | 25 of 25 caught |
| `node tests/live_bundle_cart.cjs`: the same flows in Edge against the development store, not in CI because it needs the storefront password and an Admin token (2026-12-01) | 9 of 9 |
| `node tests/live_mutants.cjs`: four planted defects served to the live page | 4 of 4 caught |
| `node tests/legacy_bundle_cart.test.cjs` (`npm run test:legacy`): the legacy theme's real template, sections and script in Chromium against a stand-in storefront (2026-12-01) | 29 of 29 |
| `node tests/legacy_mutants.cjs` (`npm run test:legacy-mutants`): planted defects in a copy of the legacy theme (2026-12-01) | 37 of 37 caught |
| `shopify theme check` on `legacy-theme/` (`node scripts/theme_check_summary.cjs legacy-theme`) | 207 offenses in the whole theme (138 are stock Timber's), 0 in the files this repo wrote |
| `node tests/live_legacy_theme.cjs`: the pushed unpublished theme `legacy-timber-demo` in Edge, not in CI because it needs the storefront password (2026-12-01) | 8 of 8, and 3 of 3 planted defects caught |
| `node tests/spec_table.test.cjs` (`npm run test:spec`): the older spec table through LiquidJS | 7 of 7 |
| `node tests/funnel.test.cjs` (`npm run test:funnel`): the quiz scoring in Node, then the advertorial, listicle, quiz and upsell in Chromium against a stand-in storefront (2026-12-01) | 43 of 43 |
| `node tests/funnel_mutants.cjs` (`npm run test:funnel-mutants`): planted defects in the quiz script, the shared add element, the sections, the snippet and the CSS (2026-12-01) | 80 of 80 caught |
| `node tests/landing.test.cjs` (`npm run test:landing`): the single product landing section's real Liquid and script in Chromium against a stand-in storefront (2026-12-13) | 27 of 27 |
| `node tests/landing_mutants.cjs` (`npm run test:landing-mutants`): planted defects in the landing Liquid, script, shared add element and CSS (2026-12-13) | 53 of 53 caught |
| `node tests/live_landing_readback.cjs`: the landing page read back over HTTP from the unpublished theme `landing-product-demo` on the development store, not in CI because it needs the storefront password (2026-12-13, [run file](test-runs/landing-live-readback.json)) | 9 of 9 |
| `node scripts/theme_check_root.cjs --own "landing"`: `shopify theme check` on the root theme in a scratch copy (2026-12-13) | 0 offenses in the landing files |
| `node tests/ab_harness.test.cjs` (`npm run test:ab`): the A/B element and the split call to action in Chromium (2026-12-01) | 29 of 29 |
| `node tests/ab_mutants.cjs` (`npm run test:ab-mutants`): planted defects in the element, its CSS and its Liquid (2026-12-01) | 25 of 25 caught |
| `node tests/ab_analysis.test.cjs` (`npm run test:ab-analysis`): the analysis script against values worked out in Python (2026-12-01) | 17 of 17 |
| `node tests/ab_analysis_mutants.cjs` (`npm run test:ab-analysis-mutants`): planted defects in the analysis script (2026-12-01) | 18 of 18 caught |
| `node scripts/theme_check_root.cjs` (`npm run check:theme`): `shopify theme check` on the root theme in a scratch copy (2026-12-01) | 0 offenses in the funnel files; 1275 in the whole theme, 1260 of them `MatchingTranslations` |
| `node tests/live_funnel_readback.cjs`: the funnel pages read back over HTTP from the unpublished theme `funnel-pages-demo` on the development store, not in CI because it needs the storefront password (2026-12-01, [run file](docs/test-runs/funnel-live-readback.json)) | 18 of 18 |
| `node tests/convert_snippet.test.cjs` (`npm run test:convert`): the Convert snippet installer against a stand-in Admin API server (2026-12-02) | 6 of 6 |
| `node tests/convert_snippet_mutants.cjs` (`npm run test:convert-mutants`): planted defects in the installer (2026-12-02) | 9 of 9 caught |
| `node tests/clarity_snippet.test.cjs`: the Clarity snippet installer against a stand-in Admin API server (2026-12-11) | 7 of 7 |
| `node tests/clarity_snippet_mutants.cjs`: planted defects in the Clarity installer (2026-12-11) | 11 of 11 caught |
| `node tests/set_shipping.test.cjs` (`npm run test:shipping`): the shipping rates script against a stand-in Admin GraphQL server (2026-12-13) | 17 of 17 |
| `node tests/set_shipping_mutants.cjs` (`npm run test:shipping-mutants`): planted defects in the shipping rates script (2026-12-13) | 23 of 23 caught |
| `python scripts/set_shipping.py --shop dac-dev-store.myshopify.com`: the two rates set on the development store, read back, then a second run that changed nothing (2026-12-13, [shipping-rates.md](shipping-rates.md)) | read back matched, second run: no change |
| `python tests/test_squarespace_migration.py` (`npm run test:migration`): the Squarespace converter, the Admin API push against a stand-in server and the storefront check against a stand-in storefront (2026-12-23) | 19 of 19 |
| `python tests/test_squarespace_migration.py --mutants` (`npm run test:migration-mutants`): planted defects in the three migration scripts (2026-12-23) | 21 of 21 caught |
| `python migration/verify_store.py --xml ...`: old addresses, collections, products, pages and the blog post read from the development store, not in CI because it needs the storefront password (2026-12-23, [squarespace-migration.md](squarespace-migration.md)) | 19 of 19 |
| `node tests/email.test.cjs` (`npm run test:email`): the built emails, their planted faults and their layout in Chromium (2026-12-30) | 24 of 24 |
| `node tests/figma_email.test.cjs` (`npm run test:figma`): the welcome email against its Figma frame (217 values) and eight planted faults (2026-12-30) | 9 of 9 |

[sale-sections.md](sale-sections.md#how-it-was-checked) covers what each case does, the bug the spec table test found and what the stand-in for Shopify's renderer cannot prove. The `theme check` offense counts for the whole theme are in [verification.md](verification.md).
