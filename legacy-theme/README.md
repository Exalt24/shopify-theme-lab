# legacy-theme

A vintage (pre Online Store 2.0) Shopify theme: Shopify's open Timber framework at a pinned release, with the sale bundle block and its add to cart button ported into it the legacy way. Nothing in here is a JSON template. The write-up is in [../docs/legacy-theme.md](../docs/legacy-theme.md).

- **Base:** Shopify/Timber, tag `v2.2.2`, commit `3979f1dff1a6d4e1db7d3d04d29cdeae2c0fc8b4` (17 October 2016), MIT licence, `LICENSE` is Shopify's own. Every Timber file not named below is unchanged.
- **Changed Timber files:** `layout/theme.liquid` (the header cart link is now `{% section 'header-cart' %}`), `config/settings_schema.json` (one settings group added), `config/settings_data.json` (rewritten to the object form of `current` that can hold section settings, with the old preset kept), `locales/en.default.json` (14 keys added).
- **Added files:** `sections/bundle-contents.liquid`, `sections/header-cart.liquid`, `sections/cart-summary.liquid`, `templates/page.sale-landing.liquid`, `assets/section-bundle-contents.css`, `assets/bundle-add-to-cart.js`.
- **Push it:** `shopify theme push --path legacy-theme --unpublished --theme "legacy-timber-demo"` (unpublished, never the live theme).
