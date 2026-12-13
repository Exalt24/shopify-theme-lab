// LIFESPAN: permanent
// The single product landing section (sections/landing-product.liquid) rendered from its REAL Liquid through LiquidJS and placed in the
// stand-in storefront's page (tests/render/store_stand_in.cjs), so a real Chromium loads the real markup, CSS and scripts and only the
// server is mine. The stand-in is the same one the funnel pages use; BASE_CSS stands in for the few Dawn classes the section relies on.
//   LIQUID_DIR=<dir>        render the section from a mutated copy (tests/landing_mutants.cjs)
//   FUNNEL_ASSET_DIR=<dir>  serve a mutated copy of landing-product.js or the section's CSS in place of the real one
const path = require('path');
const { makeEngine, renderSection } = require('./shopify_liquid.cjs');
const { createStore } = require('./store_stand_in.cjs');
const { BASE_CSS } = require('./funnel_pages.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

// A product with the pack variants the listing talks about: 1, 2 and 4 packs. Prices in cents. The 1 pack is 25.00, so a 2 pack at 45.00
// saves 10 percent (full price 50.00) and a 4 pack at 80.00 saves 20 percent (full price 100.00).
function makeProduct(overrides = {}) {
  const img = (n) => ({ src: `https://cdn.example.test/gum-${n}.jpg`, alt: `Gum photo ${n}` });
  const variants = overrides.variants || [
    { id: 8101, title: '1 pack', option1: '1 pack', price: 2500, compare_at_price: null, available: true },
    { id: 8102, title: '2 packs', option1: '2 packs', price: 4500, compare_at_price: 5000, available: true },
    { id: 8104, title: '4 packs', option1: '4 packs', price: 8000, compare_at_price: null, available: true },
  ];
  const first = variants.find((v) => v.available) || variants[0];
  const images = overrides.images || [img(1), img(2), img(3), img(4), img(5)];
  return {
    title: 'Mint Focus Gum',
    handle: 'mint-focus-gum',
    url: '/products/mint-focus-gum',
    available: variants.some((v) => v.available),
    variants,
    images,
    featured_image: images[0] || null,
    featured_media: images[0] ? { alt: images[0].alt, preview_image: images[0] } : null,
    selected_or_first_available_variant: first,
    ...overrides.product,
  };
}

const FAQ = [
  { type: 'faq', settings: { question: 'How long does one pack last?', answer: '<p>About a week at two pieces a day.</p>' } },
  { type: 'faq', settings: { question: 'Can I return it?', answer: '<p>Yes, within <strong>30 days</strong>.</p>' } },
];
const BENEFITS = [
  { type: 'benefit', settings: { title: 'Sugar free', text: 'Sweetened with xylitol.' } },
  { type: 'benefit', settings: { title: 'Fits a pocket', text: '' } },
  { type: 'benefit', settings: { title: 'Ships in a day' } },
];

// options: settings, blocks (replace the default benefits and questions), product (a made product), productOverrides, store (createStore options),
// designMode. Returns the stand-in store; its page is /pages/landing.
function landingStore(options = {}) {
  const engine = makeEngine({ root: process.env.LIQUID_DIR || ROOT });
  const product = options.product || makeProduct(options.productOverrides || {});
  const html = () =>
    renderSection(engine, 'landing-product.liquid', {
      settings: { guarantee_text: 'Not happy within 30 days? Send it back for a refund.', ...(options.settings || {}) },
      blocks: options.blocks || [...BENEFITS, ...FAQ],
      objects: { sectionId: 'lp1', product, request: { design_mode: !!options.designMode } },
    });
  const variants = {};
  for (const v of product.variants) variants[v.id] = { title: `${product.title} - ${v.title}`, stock: v.available ? 5 : 0, price: v.price };
  const main = () => [`<style>${BASE_CSS}</style>`, '<div style="height:0"></div>', html(), '<div id="after" style="height:1800px">More page below the section</div>'].join('\n');
  const store = createStore({ path: '/pages/landing', main, extraVariants: variants, bundleStock: 5, ...(options.store || {}) });
  store.product = product;
  store.html = html;
  return store;
}

module.exports = { landingStore, makeProduct, FAQ, BENEFITS };
