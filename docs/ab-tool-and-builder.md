# A testing product and a page builder on the development store

*Run on 2026-12-02 against `dac-dev-store.myshopify.com`. One testing product (Convert Experiences) was set up and ran a split test on an unpublished theme. A page builder (GemPages, free plan) was installed after the store owner completed Shopify's identity check, and one landing page was built and saved in it. The overview is in the [README](../README.md); the in-theme harness is in [ab-test-harness.md](ab-test-harness.md).*

Platform terms, in one line: Convert's terms and privacy policy were accepted for the store owner's own trial account, on the owner's own development store, for testing and portfolio use.

## Result per tool

| Tool | Result | Evidence |
|---|---|---|
| Convert Experiences (15 day free trial, no card) | Done: project, tracking snippet on an unpublished theme, one 50/50 split test, one click goal, scripted visits | screenshots 05 to 12 |
| Shoplift (Shopify app, listed "From $99/month, free trial available") | Blocked when tried: the install page asked for the store owner's identity check first. Not retried afterwards | screenshots 01, 02 |
| VWO (30 day free trial, no card) | Blocked at sign-up: the form refuses a gmail.com address as "not a business domain" | screenshot 04 |
| GemPages (page builder, free plan) | Blocked at first by the identity check (screenshot 03); installed from the Shopify App Store once the owner had completed it. One landing page built and saved, not published | screenshots 03, 13 |
| Replo, Shogun | Not tried: they are Shopify apps and the check is on the store, not on one app | none |

## What ran in Convert

- **Project**: `shopify-theme-lab dev store`, web project, main URL the development store. Convert gave a one line script tag for the project.
- **Tracking snippet**: `scripts/convert_snippet.py` adds `snippets/convert-tracking.liquid` and one `{% render 'convert-tracking' %}` line before `</head>` of `layout/theme.liquid` in the unpublished theme `funnel-pages-demo` (#191664881885), through the Admin API, and reads it back. It refuses a theme whose role is main, so the live theme carries no Convert tag. A plain HTTP fetch of the advertorial through `?preview_theme_id=` showed the script tag, and in Edge `window.convert` existed and the `_conv_v` and `_conv_s` cookies were set.
- **The experience**: A/B, "Advertorial add to cart button copy", location the advertorial page URL, audience All Visitors, traffic 50/50. Original against Variation 1, which sets the add to cart button text to "Get this board" (the original says "Add to cart"). Convert's visual editor did not load the page (it showed a blocked page icon; the store is password protected), so the variation is Convert's "Edit Variation JS/CSS Code" editor with a 200 step wait for the button.
- **Goals**: a new goal, "Add to cart button click" (Convert's "click something on a page", selector `.funnel-add__button`), set as the primary goal. Convert's two default goals, Decrease BounceRate and Increase Engagement, stayed on.
- **Status**: Active. Convert published the change to its CDN (the script file for the project then listed the experience as active, with the variation code inside).
- **Scripted visits**: about eighteen visits from one Edge window to the advertorial in the preview theme. The first eight reused one Convert visitor and all landed in the original (a mistake in the script: it did not clear Convert's cookies). After the script cleared them, eight fresh visitors split five to Variation 1 (button read "Get this board") and three to the original (button read "Add to cart"), and one visit clicked the button. Convert's report counted 17 tested users at that point. Its live log listed views per variation and conversions for the click goal (id 100164052) and the two default goals. The Report page's "Total Conversions" still read 0 when it was captured, a few minutes after the click, so the live log is the evidence for the goal, not the report.
- **Weight**: the project's script file is 195,404 bytes, 60,096 gzipped, served with `Cache-Control: public, max-age=300`. It is one extra blocking script in the head of every page of a theme that carries it. For comparison the whole native A/B element in this repo, `assets/ab-test.js`, is 7,866 bytes.

Screenshots (small PNGs in [ab-tool-and-builder/](ab-tool-and-builder/), the one email address that showed was covered):

| File | Shows |
|---|---|
| `05-convert-trial-account-created.png` | Convert's sign-up confirmation |
| `06-convert-project-and-snippet.png` | the project and its snippet |
| `07-convert-experience-summary.png` | the experience: location, audience, 50/50 split, two variations, default goals |
| `08-convert-variation-js.png` | the variation code in the code editor |
| `09-convert-experience-with-goal.png` | the click goal as the primary goal |
| `10-convert-experience-active-zero-users.png` | the experience active with 0 tested users, and Convert's own baseline screenshot, which caught the store's password page |
| `11-convert-report-17-qa-visits.png` | 17 tested users, 0 conversions in the summary |
| `12-convert-live-logs.png` | views per variation and conversions in the live log |

## What was built in GemPages

- **Install**: GemPages Landing Page Builder, the free plan, from the Shopify App Store, on the development store.
- **The page**: a Landing Page created in the GemPages 7 editor from a blank page. A Hero Section was added from GemPages' own section library, and its headline was edited to "Flash sale: 20% off the starter kit". The editor showed "Page saved successfully". The rest of the hero (the star rating line, the body text, the button and the guarantee line) is the library section's own placeholder text and was left as it came.
- **Not published**: the free plan allows one published page, and this page was only saved. No theme file was edited by hand for it.
- **What it shows**: the page builder route to the same kind of page as the native sections in [funnel-pages.md](funnel-pages.md): a section dropped from a library and edited in a visual editor, with no Liquid written.

Screenshot (the editor after the save, no email address or store admin address in the frame): `13-gempages-editor-hero-section-saved.png`.

## What was not run

- GemPages: only the free plan was used, one page was saved and none was published. Its output was not compared with the native sections for weight, speed or editing effort, so nothing is claimed on that. Its other features (templates, theme sections, the paid plans, other page types) were not used.
- No traffic and no result. The store is a development store behind a password and the Convert tag is only on an unpublished theme, so the only visitors were the scripted ones above. There is no conversion rate, no lift, no significance and no sample size reached; reading Convert's statistics engine on 17 test visits would mean nothing.
- The visual editor, split URL tests, multivariate, personalisation, price testing and the Shopify integration were not used.
- Convert's events were not connected to Google Analytics or Google Tag Manager.
- Convert asked for two step sign-in within 14 days; "Remind me later" was chosen, so none is set up.
- The in-theme harness `<ab-test>` and Convert are separate: the experiment on the advertorial page is Convert's, and the harness's own `advertorial-cta-copy` split sits further down the same page on a different element.
- The trial lasts 15 days from 2026-12-02. After that the experience stops serving.

## Why the Shopify apps first did not install

On the Install page for Shoplift and for GemPages Shopify showed the same red banner, "Identity verification required: To install third party apps on a development store, you or the owner of the organization that owns the store needs to verify their identity", with the Install button disabled. The Verify identity button opens a Stripe screen that asks for a photo of a valid photo ID and a selfie with biometric matching. That is a personal check only the account owner can complete, so it was first closed without continuing. The owner then completed it himself, which unlocked GemPages (installed, above). Shoplift was not tried again, and Replo, Shogun and Intelligems were not used.

For a later comparison of a builder against native sections, the native side of the advertorial is: `sections/funnel-advertorial.liquid` 8,816 bytes, its stylesheet 3,516 bytes and the shared funnel stylesheet 731 bytes.

## Settings changed, and the old values

| Where | Change | Old value |
|---|---|---|
| Theme `funnel-pages-demo` (unpublished), `layout/theme.liquid` | one `render` line before `</head>` | the file as it was is saved in [ab-tool-and-builder/theme-liquid-before-convert-191664881885.liquid](ab-tool-and-builder/theme-liquid-before-convert-191664881885.liquid) |
| Same theme | new file `snippets/convert-tracking.liquid` | did not exist |
| Convert | new account, project, experience, goal | none existed |
| Shopify account | the passkey prompt after sign-in was dismissed with "Remind me next time" | the prompt had not been answered |
| Store | GemPages (free plan) installed from the App Store, and one unpublished landing page saved in it. Nothing else changed by hand: no product, price, stock or live theme edit. The scripted click put one item in a browser session cart; no order was created | no app of this kind was installed |

`python scripts/convert_snippet.py --theme 191664881885 remove` takes the line and the snippet out again.

## How the installer was tested

`tests/convert_snippet.test.cjs` runs the real script against a stand-in Admin API server: the install writes one snippet and one render line before `</head>`, a second install changes nothing and keeps the first backup, status writes nothing, remove puts the layout back byte for byte, the live theme is refused, and an install without a project id is refused. `tests/convert_snippet_mutants.cjs` plants nine defects one at a time and the test goes red on each. Writing the remove test found a real bug on its first run (the line was added with extra indentation and removed without it, leaving spaces behind), fixed before the live install was repeated.
