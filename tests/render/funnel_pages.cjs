// LIFESPAN: permanent
// The funnel sections (advertorial, listicle, quiz, upsell, A/B call to action) rendered from their REAL Liquid through LiquidJS and
// placed in the stand-in storefront's page (tests/render/store_stand_in.cjs), so a real Chromium loads the real markup, the real CSS
// and the real scripts, and only the server is mine.
//   LIQUID_DIR=<dir>        render the sections and the snippet from a mutated copy (tests/funnel_mutants.cjs)
//   FUNNEL_ASSET_DIR=<dir>  serve a mutated copy of one asset in place of the real one
//
// What the page's CSS is NOT: Dawn's. CI has none of the stock Dawn files (this repo is an overlay), so BASE_CSS below is a short
// stand-in for the handful of Dawn classes the sections use (the 10px root size, .page-width, .button, .visually-hidden, the colour
// scheme variables). The sections' own CSS files are the real ones.
const path = require('path');
const { makeEngine, product, renderSection } = require('./shopify_liquid.cjs');
const { createStore } = require('./store_stand_in.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

const BASE_CSS = `
html { font-size: 62.5%; }
body { margin: 0; font-family: Arial, sans-serif; font-size: 1.6rem; line-height: 1.5; color: rgb(18, 18, 18); background: rgb(255, 255, 255); }
*, *::before, *::after { box-sizing: border-box; }
.page-width { max-width: 120rem; margin: 0 auto; padding: 0 1.5rem; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.button { display: inline-flex; align-items: center; justify-content: center; min-height: 4.5rem; padding: 0 3rem; border: 0; border-radius: 0.4rem; color: rgb(255, 255, 255); background: rgb(18, 18, 18); font: inherit; text-decoration: none; cursor: pointer; }
.button[disabled] { opacity: 0.5; }
.color-background-1, .color-accent-1, .color-accent-2, .color-background-2, .color-inverse { --color-background: 255, 255, 255; --color-foreground: 18, 18, 18; --gradient-background: rgb(255, 255, 255); }
.color-accent-1 { --color-background: 18, 18, 18; --color-foreground: 255, 255, 255; --gradient-background: rgb(18, 18, 18); }
.color-background-2 { --color-background: 243, 243, 243; --gradient-background: rgb(243, 243, 243); }
.color-inverse { --color-background: 36, 40, 51; --color-foreground: 255, 255, 255; --gradient-background: rgb(36, 40, 51); }
:root { --color-background: 255, 255, 255; --color-foreground: 18, 18, 18; --font-heading-family: Georgia, serif; }
header, footer { padding: 1.5rem; }
.icon { width: 2rem; height: 2rem; }
cart-drawer { display: none; }
`;

function makeCatalog() {
  const item = (n, { title, handle, cents, available = true, tags, compare = null }) => {
    const p = product({ title, handle, cents, available, variantId: n });
    p.id = 9000 + n;
    p.selected_or_first_available_variant.compare_at_price = compare;
    p.metafields = { custom: { quiz_tags: tags ? { value: tags } : {} } };
    return p;
  };
  // Collection order is the tie break order. The sold out one comes FIRST and matches the same answers as First Steps.
  const board = {
    soldOut: item(7005, { title: 'Sold Out Wonder', handle: 'sold-out-wonder', cents: 69995, available: false, tags: ['beginner', 'groomed', 'value', 'relaxed'] }),
    freeride: item(7001, { title: 'Freeride Pro', handle: 'freeride-pro', cents: 102500, tags: ['expert', 'powder', 'premium', 'precise'] }),
    park: item(7002, { title: 'Park Master', handle: 'park-master', cents: 88595, tags: ['expert', 'park', 'mid', 'precise'] }),
    first: item(7003, { title: 'First Steps', handle: 'first-steps', cents: 69995, tags: ['beginner', 'groomed', 'value', 'relaxed'] }),
    cruiser: item(7004, { title: 'Cruiser', handle: 'cruiser', cents: 88595, tags: [' Intermediate', 'GROOMED', 'mid ', 'relaxed'] }),
    plain: item(7006, { title: 'Untagged Board', handle: 'untagged-board', cents: 50000 }),
  };
  const wax = item(7101, { title: 'Ski Wax', handle: 'ski-wax', cents: 995, compare: 1295 });
  const waxNoSaving = item(7102, { title: 'Edge Tool', handle: 'edge-tool', cents: 1500, compare: 1500 });
  const variants = {};
  for (const p of [...Object.values(board), wax, waxNoSaving]) {
    const v = p.selected_or_first_available_variant;
    variants[v.id] = { title: p.title, stock: p.available ? 5 : 0, price: v.price };
  }
  const collection = {
    title: 'Board quiz',
    handle: 'board-quiz',
    url: '/collections/board-quiz',
    products: [board.soldOut, board.freeride, board.park, board.first, board.cruiser, board.plain],
  };
  return { board, wax, waxNoSaving, collection, variants };
}

const QUESTIONS = [
  { type: 'question', settings: { question: 'How long have you been riding?', options: 'I have never tried | beginner\nA few seasons | intermediate\nMost of my life | expert' } },
  { type: 'question', settings: { question: 'Where do you ride most?', options: 'Groomed runs | groomed\nPowder and trees | powder\nThe park | park' } },
  { type: 'question', settings: { question: 'What do you want to spend?', options: 'Under $750 | value\n$750 to $900 | mid\nOver $900 | premium' } },
  { type: 'question', settings: { question: 'How do you like to ride?', options: 'Easy and relaxed | relaxed\nFast and precise | precise' } },
];

// kind: advertorial | listicle | quiz | upsell | split. Returns a stand-in store (see createStore) that serves the page at /pages/funnel.
// options: settings, blocks (replace the section's), designMode, cartItems, withSplit and splitSettings (a split call to action under the
// advertorial), store (options for createStore) and tweak(catalog), which may change the catalog before anything is rendered. A value in
// settings, or options.offer / options.product / options.collection, that is a function is called with the catalog.
function funnelStore(kind, options = {}) {
  const catalog = makeCatalog();
  if (options.tweak) options.tweak(catalog);
  const engine = makeEngine({ root: process.env.LIQUID_DIR || ROOT });
  const rendered = (file, spec) => renderSection(engine, file, spec);
  const resolve = (v) => (typeof v === 'function' ? v(catalog) : v);
  const settingsOf = (defaults) => {
    const out = { ...defaults };
    for (const [k, v] of Object.entries(options.settings || {})) out[k] = resolve(v);
    return out;
  };
  const design = { request: { design_mode: !!options.designMode } };
  const split = (settings = {}) => rendered('ab-cta-split.liquid', { settings: { button_link: '/pages/quiz-demo', experiment: 'cta-copy', split: 50, ...settings }, objects: { sectionId: 'ab1', ...design } });
  const html = {
    advertorial: () =>
      rendered('funnel-advertorial.liquid', {
        settings: settingsOf({ product: catalog.board.first, headline: 'How to choose a snowboard', date: 'Demo page' }),
        blocks: options.blocks || [
          { type: 'paragraph', settings: { text: `<p>${'A paragraph about how a board rides. '.repeat(40)}</p>` } },
          { type: 'heading', settings: { text: 'What changes how a board rides' } },
          { type: 'quote', settings: { text: 'It rides the way I wanted.', cite: 'A reader' } },
          { type: 'paragraph', settings: { text: `<p>${'Another paragraph about where you ride. '.repeat(60)}</p>` } },
          { type: 'paragraph', settings: { text: `<p>${'The last paragraph before the end. '.repeat(40)}</p>` } },
        ],
        objects: { sectionId: 'adv1', ...design },
      }),
    listicle: () =>
      rendered('funnel-listicle.liquid', {
        settings: settingsOf({ product: catalog.board.first, button_label: 'See First Steps' }),
        blocks: options.blocks || [
          { type: 'reason', settings: { title: 'Reason one', text: '<p>One.</p>' } },
          { type: 'reason', settings: { title: 'Reason two', text: '<p>Two.</p>' } },
          { type: 'reason', settings: { title: 'Reason three', text: '<p>Three.</p>' } },
          { type: 'reason', settings: { title: 'Reason four', text: '<p>Four.</p>' } },
        ],
        objects: { sectionId: 'list1', ...design },
      }),
    quiz: () =>
      rendered('funnel-quiz.liquid', {
        settings: settingsOf({ collection: resolve(options.collection) || catalog.collection }),
        blocks: options.blocks || QUESTIONS,
        objects: { sectionId: 'quiz1', ...design },
      }),
    upsell: () =>
      rendered('funnel-upsell.liquid', {
        settings: settingsOf({ offer: options.offer === undefined ? catalog.wax : resolve(options.offer) }),
        objects: { sectionId: 'up1', product: options.product === undefined ? catalog.board.first : resolve(options.product), cart: { items: options.cartItems || [] }, ...design },
      }),
    split: () => split(options.settings || {}),
  };
  // The stand-in's page has no stylesheet of its own; the funnel pages get the short base above in front of the sections' own CSS.
  const main = () => [`<style>${BASE_CSS}</style>`, html[kind](), kind === 'advertorial' && options.withSplit ? split(options.splitSettings || {}) : ''].join('\n');
  const store = createStore({ path: '/pages/funnel', main, extraVariants: catalog.variants, bundleStock: 5, ...(options.store || {}) });
  store.catalog = catalog;
  return store;
}

module.exports = { funnelStore, makeCatalog, BASE_CSS, QUESTIONS };
