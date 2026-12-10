# Behavior analytics: Microsoft Clarity on an unpublished theme

`scripts/clarity_snippet.py` puts the Microsoft Clarity tag (free heatmaps and session recordings) on one unpublished theme of the development store through the Admin API, and takes it off again.

```
SHOPIFY_ADMIN_TOKEN=... python scripts/clarity_snippet.py --theme <theme id> --project <clarity project id> install
SHOPIFY_ADMIN_TOKEN=... python scripts/clarity_snippet.py --theme <theme id> status
SHOPIFY_ADMIN_TOKEN=... python scripts/clarity_snippet.py --theme <theme id> remove
```

It writes `snippets/clarity-tracking.liquid` and one `{% render 'clarity-tracking' %}` line before `</head>` in `layout/theme.liquid`. The old layout is saved first in `docs/behavior-analytics/`, `remove` restores it byte for byte, a second `install` changes nothing, and a theme whose role is `main` (the live one) is refused. A project id that is not lower case letters and digits is refused, because it ends up inside a script tag.

## What ran

- A free Clarity project was created for the development store and the tag was installed on the unpublished `funnel-pages-demo` theme (the funnel pages in [funnel-pages.md](funnel-pages.md)).
- A browser signed in to the storefront password page and visited the advertorial, listicle, quiz and product pages through `?preview_theme_id=`, three rounds each, scrolling, moving the mouse and clicking.
- Read back in the page: `window.clarity` is a function, the Clarity script element is present, and the page made requests to `www.clarity.ms/tag/<project>`, `scripts.clarity.ms/.../clarity.js` and `k.clarity.ms/collect` (the call that sends the events).

Clarity processes a new project's data after a delay, and the dashboard, recordings and heatmaps tabs stay locked until it arrives. Visits came from one automated browser on a development store, so there is no real visitor behavior to read and no conclusion about the funnel pages is drawn from them.

## Tests

`node tests/clarity_snippet.test.cjs` runs the script against a stand-in Admin API server written from Shopify's Asset API (no store is touched): install, a second install, status, remove, the live theme refused, a missing project id, and project ids carrying a quote, a space, an upper case letter or a script fragment. `node tests/clarity_snippet_mutants.cjs` plants eleven defects one at a time and every one turns the tests red.
