# A/B test harness inside the theme

*Reference for the split test element, its events and the offline analysis script. The overview is in the [README](../README.md); the pages it can split are in [funnel-pages.md](funnel-pages.md).*

This is a small test harness written in the theme itself: it places visitors into a variant, shows the variant without a flash of the other one, pushes exposure and conversion events to `dataLayer`, and an offline script turns the counts into a verdict. It is not an A/B testing product and is not connected to one. A split test in a testing product (Convert) was run separately on the same development store and is described in [ab-tool-and-builder.md](ab-tool-and-builder.md); nothing was measured against the harness.

| Piece | File |
|---|---|
| The element, the bucketing and the events | `assets/ab-test.js` |
| A section that splits a call to action between two copies | `sections/ab-cta-split.liquid`, `assets/section-ab-cta-split.css` |
| The offline analysis (two proportion z test, sample size, sample ratio check) | `scripts/ab_analysis.cjs` |
| Tests and planted defects | `tests/ab_harness.test.cjs`, `tests/ab_mutants.cjs`, `tests/ab_analysis.test.cjs`, `tests/ab_analysis_mutants.cjs` |

## How a visitor is placed

A visitor gets a random id in a first party cookie, `_tl_vid` (32 hex characters, a year, `SameSite=Lax`, `Secure` on https). The variant is a stable function of that id and the experiment name: the hash of `<experiment>:<visitor>` (FNV-1a over the characters, then the murmur3 finaliser) picks one of 10000 buckets, and a bucket below `split * 100` is variant B, the rest is A, the control. The split is the share of visitors who see B, set per experiment in the section (0 to 100, in steps of 5). The same visitor in the same experiment always lands in the same variant, and the same visitor in two experiments gets two unrelated draws.

The result is also written to a second cookie, `_tl_ab` (`experiment.variant`, newest 20 kept), and the stored result wins over the hash. So changing the split in the middle of a test moves nobody who has already been placed. If the browser will not keep the cookie, the visitor sees the control and is not counted: a visitor who got a new id on every page would be re-rolled on every page and would spoil the numbers.

Three modes, set in the section: running (split and count), paused (everyone sees A, nothing counted) and winner shipped (everyone sees B, nothing counted). In the theme editor both variants are shown with labels, and nothing is counted.

## No flash of the control

The section prints both variants. CSS hides both until `<ab-test>` has chosen one, and the element chooses in `connectedCallback`, which runs when the parser reaches the tag. For that the script is a plain blocking `<script>` placed before the element (a deferred one would paint the control first, and a planted defect checks that). It is a small file and cached. The cost is a parser blocking script, which `theme check` flags (`ParserBlockingScript`) and the section disables with a comment that says why. If the script never loads (blocked, or an error), `ab-test:not(:defined)` shows the control; with JavaScript off the control is shown too. The hidden variant is `display: none`, so it is not in the accessibility tree.

## Events

Pushed to `window.dataLayer` with flat snake_case parameters, the shape a GA4 event has in Google Tag Manager:

```js
{ event: 'experiment_exposure',  experiment_id: 'cta-copy', variant_id: 'b' }
{ event: 'experiment_conversion', experiment_id: 'cta-copy', variant_id: 'b', conversion_name: 'cart:added' }
```

One exposure per experiment per page load (a re-render of the element in the editor does not send another). One conversion per experiment per conversion name per page load, and never before the exposure. A conversion is the DOM event named in the section (default `cart:added`, which the shared add button sends after a successful add, and `quiz:complete`, which the quiz sends) or a click on a button marked `data-ab-convert` (named `click`). Nothing was connected to Google Tag Manager or GA4 here, so the shape is the one GTM expects, not something that was seen arriving in a GA4 report.

## The analysis script

```bash
node scripts/ab_analysis.cjs --a-visitors 10000 --a-conversions 200 --b-visitors 10000 --b-conversions 250
node scripts/ab_analysis.cjs --csv counts.csv --split 50 --mde 0.1 --planned-per-arm 81000
```

`counts.csv` has the header `variant_id,exposures,conversions` and one row for `a` and one for `b`, which is what counting the two events per `variant_id` gives. It prints each rate, the difference with a 95 percent interval, a two proportion z test (pooled standard error, two sided), the visitors per arm the test needed to see `--mde` (the smallest relative change you care about, default 10 percent) on the control's rate at 95 percent confidence and 80 percent power, and a sample ratio check: a chi square test of the two arm sizes against `--split`.

It will not call a result early. If the smaller arm has not reached the planned (or computed) sample size, the verdict is NOT READY whatever the p value says. The example above is the trap: 200 of 10000 against 250 of 10000 is p = 0.017 and a relative lift of 25 percent, and the script says NOT READY because that rate needs 80682 visitors per arm to see a 10 percent change. Reading the p value every day and stopping when it drops under 0.05 turns a 5 percent false positive rate into a much larger one, so the guidance printed under every result is to fix the sample size, the metric and the smallest change before the test starts and to read it once. A sample ratio mismatch (more visitors in one arm than the split allows, p under 0.001) makes the verdict INVALID: the split or the logging is broken and the conversion numbers cannot be trusted.

The normal distribution functions are accurate to about 1e-7, far inside what a conversion count can resolve.

## How it was checked

*Runs on 2026-12-01, in a real Chromium against the stand-in storefront (see [funnel-pages.md](funnel-pages.md#how-it-was-checked)); the analysis tests need no browser.*

| Check | Result |
|---|---|
| `node tests/ab_harness.test.cjs` (`npm run test:ab`): the element and the section's real Liquid | 29 of 29 |
| `node tests/ab_mutants.cjs` (`npm run test:ab-mutants`): one planted defect at a time in the script, the CSS and the Liquid | 25 of 25 caught |
| `node tests/ab_analysis.test.cjs` (`npm run test:ab-analysis`): against values worked out with Python's exact normal distribution | 17 of 17 |
| `node tests/ab_analysis_mutants.cjs` (`npm run test:ab-analysis-mutants`) | 18 of 18 caught |

The harness tests check: the hash against vectors worked out in Python; 300 visitors placed in exactly the variants a reference puts them in, at three splits; 6000 visitors at 30 percent landing between 28 and 32 percent in B, and 0 and 100 putting none and all; two experiments placing the same 6000 visitors independently (about a quarter in B in both); a split that is not a number putting nobody in B; the cookies (random id, one year, `SameSite=Lax`, `Secure`, an invalid id replaced, two new visitors with different ids); a returning visitor keeping the id and the variant over five reloads; a visitor placed in B staying in B when the split is later set to 0; a browser that keeps no cookie seeing the control and sending nothing; a visitor in B never having the control on screen at any frame (sampled every animation frame from the first paint, with the script made slow to arrive); only the visible variant being in the accessibility tree; the script blocked, JavaScript off, the editor preview; 390 and 1280 px with no sideways scroll; one exposure per page load, none from a re-render, one conversion per page however often the button is clicked, the conversion carrying the visitor's variant, a click elsewhere not counting, a custom conversion event, an add to cart counting through `cart:added`, the experiment name cleaned, the three modes, and the markup the section prints.

The planted defects are: a sticky bucket that re-rolls (the stored visitor id ignored), an id of any shape accepted, the stored placement ignored so a split change moves people, an exposure sent twice, a conversion counted on every event, a split that drifts by five points, the experiment name left out of the hash, a bucket count one short, a non numeric split read as 50, a cookie-less browser still counted, a session only cookie, no `Secure`, a paused or shipped experiment still counted, the conversion always saying variant A, the conversion event name ignored, any click counting, the editor preview counting, a flash of the control (the script deferred; nothing hiding the variants), the control not shown when the script never loads, the experiment name not cleaned, and the section printing a fixed split or mode or no preview marker. In the analysis script: an unpooled or one sided test, a pooled rate that is the mean of the two, a 90 percent interval, a sample size that ignores power or counts both arms, an absolute change taken as a relative one, a sample ratio check against 50/50 whatever the split, a mismatch that no longer invalidates, a threshold far too loose, a short sample no longer blocking the verdict, the smaller arm not being the one compared, the few conversions warning gone, more conversions than visitors accepted, a split of 100 accepted, the guidance not printed, and a shifted normal CDF.

One planted defect was dropped: removing `SameSite=Lax` cannot be seen, because Chromium reports a cookie with no attribute as Lax, so a test cannot tell the two apart.

## Not tested

- **A real browser outside Chromium, a real store and real traffic.** The harness ran in Chromium against a stand-in storefront. On the development store only the section's printed markup and the served scripts were read back (the served script, run in a sandbox, places 2000 visitors exactly as the repo file does). Nobody loaded an experiment page in a browser on the store, so no real exposure or conversion event came from there.
- **GA4 and Google Tag Manager.** The events have the shape GTM takes; nothing was connected to either, and nothing was seen in a report.
- **Consent.** The cookies are first party and carry nothing but a random id and the placement, but no consent banner or Do Not Track rule is wired in. A store that needs consent before setting them has to gate the script itself.
- **Caching.** A page cached by a CDN is the same HTML for everyone; the choice is made in the browser, which is why both variants are in the HTML, but a full page cache in front of heavy pages was not tried.
- **Other things to split.** The section splits two copies of a call to action. Splitting a price, a checkout or a whole page is not built; the element can wrap other markup but only this section uses it.
- **Statistics beyond a conversion rate.** Revenue per visitor, sequential testing and multiple variants are not in the analysis script. It is a fixed horizon test of one rate between two arms.
- **Any result.** No test was run on traffic and no lift was measured. The analysis example above is arithmetic on example counts, to show what the script says.
