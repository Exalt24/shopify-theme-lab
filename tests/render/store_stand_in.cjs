// LIFESPAN: permanent
// A stand-in for the parts of a Shopify storefront the bundle button talks to, served to a real Chromium page with
// page.route so the page, its fetch() calls and its DOM are all real and only the server is mine.
//
//   GET  /pages/sale                    the page: header cart link, cart drawer, and the REAL bundle-contents section
//                                       rendered through LiquidJS (tests/render/shopify_liquid.cjs)
//                                       With options.themeDir (or LEGACY_DIR) it serves the LEGACY theme instead: the real
//                                       templates/page.sale-landing.liquid places the sections with {% section %}, the real
//                                       header-cart and cart-summary sections answer /cart?sections=, and there is no drawer.
//   GET  .../assets/bundle-add-to-cart.js  the script under test (BUNDLE_CART_JS swaps in a mutated copy)
//   POST /cart/add.js                   AJAX Cart API: JSON { items: [{ id, quantity, properties }] }, line by line, 422 when any line is refused or clamped
//   GET  /cart?sections=a,b             Section Rendering API: { a: "<html>", b: "<html>" }, null for an id it does not know
//   POST /cart/add                      the no-JavaScript form post (answers with a plain page so a navigation is visible)
//   GET  .../assets/<file>              any other file of the theme's assets/ folder (options.assetDir, or FUNNEL_ASSET_DIR, is looked in first,
//                                       which is how a mutated copy of one script is served in place of the real one)
//   options.main(store)                 the HTML of <main> in place of the bundle section, and options.path the page's path, which is how
//                                       the funnel pages (tests/render/funnel_pages.cjs) reuse this cart, header and drawer
//   options.extraVariants               more variants for the cart to know: { id: { title, stock, price } }
//
// What it is not: Shopify. The response shapes were read from the real development store on 2026-12-01 (the 422 body is
// { status, message, description }, a section is wrapped in <div id="shopify-section-ID" class="shopify-section">) and
// the cart drawer and header markup are a short copy of stock Dawn's, not its Liquid. The same flows run against the
// real store in tests/live_bundle_cart.cjs.
const fs = require('fs');
const path = require('path');
const { makeEngine, product, bundleProduct, renderSection } = require('./shopify_liquid.cjs');
const { makeLegacy } = require('./legacy_theme.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ORIGIN = 'https://store.test';
const BUNDLE_VARIANT = 4411;

function makeEngineFor(liquidDir) {
  const engine = makeEngine();
  if (liquidDir) engine.options.root = [liquidDir];
  return engine;
}

const iconSvg = '<svg class="icon icon-cart" aria-hidden="true" viewBox="0 0 40 40"><path d="m15 11h-3"/></svg>';

function iconSection(count) {
  const bubble = count ? `<div class="cart-count-bubble"><span aria-hidden="true">${count}</span><span class="visually-hidden">${count} items</span></div>` : '';
  return `<div id="shopify-section-cart-icon-bubble" class="shopify-section">${iconSvg}<span class="visually-hidden">Cart</span>${bubble}</div>`;
}

function drawerInner(lines) {
  if (!lines.length) return '<div class="drawer__inner-empty"><h2 class="cart__empty-text">Your cart is empty</h2></div>';
  const rows = lines
    .map((l) => `<li class="cart-line" data-variant="${l.id}"><span class="cart-line__title">${l.title}</span> <span class="cart-line__qty">x${l.quantity}</span>${Object.entries(l.properties || {}).map(([k, v]) => `<dl class="cart-line__props"><dt>${k}:</dt><dd>${v}</dd></dl>`).join('')}</li>`)
    .join('');
  return `<ul class="cart-lines">${rows}</ul><p class="cart__total">Total lines: ${lines.length}</p>`;
}

function drawerSection(lines) {
  return `<div id="shopify-section-cart-drawer" class="shopify-section"><cart-drawer class="drawer${lines.length ? '' : ' is-empty'}"><div id="CartDrawer" class="cart-drawer"><div id="CartDrawer-Overlay" class="cart-drawer__overlay"></div><div class="drawer__inner" role="dialog" aria-label="Your cart">${drawerInner(lines)}</div></div></cart-drawer></div>`;
}

function createStore(options = {}) {
  const legacyDir = options.themeDir || process.env.LEGACY_DIR || null;
  const jsPath = path.resolve(options.js || process.env.BUNDLE_CART_JS || (legacyDir ? path.join(legacyDir, 'assets', 'bundle-add-to-cart.js') : path.join(ROOT, 'assets', 'bundle-add-to-cart.js')));
  const engine = legacyDir ? null : makeEngineFor(options.liquidDir || process.env.LIQUID_DIR);
  const board = product({ title: 'The Complete Snowboard', handle: 'the-complete-snowboard', cents: 69995, variantId: 5001 });
  const wax = product({ title: 'Selling Plans Ski Wax', handle: 'selling-plans-ski-wax', cents: 2495, variantId: 5002 });
  const pagePath = options.path || '/pages/sale';
  const assetDirs = [options.assetDir || process.env.FUNNEL_ASSET_DIR, path.join(ROOT, 'assets')].filter(Boolean);
  const variants = {
    ...(options.extraVariants || {}),
    [BUNDLE_VARIANT]: { title: 'Rider Starter Bundle', stock: options.bundleStock === undefined ? 5 : options.bundleStock, price: 67995 },
    5001: { title: 'The Complete Snowboard', stock: 5, price: 69995 },
    5002: { title: 'Selling Plans Ski Wax', stock: options.waxStock === undefined ? 0 : options.waxStock, price: 2495 },
  };
  const bundle = bundleProduct([board, wax], 67995, true, BUNDLE_VARIANT);
  const sectionHtml = legacyDir ? '' : renderSection(engine, 'bundle-contents.liquid', { settings: { bundle_product: bundle, show_add_to_cart: true, ...(options.settings || {}) } });

  const store = {
    lines: [], // the server-side cart: { id, title, quantity, properties }
    log: [], // every request the page made to the stand-in, in order
    variants,
    holds: {}, // 'sections' | 'add': a promise the handler waits on before answering
    failures: {}, // 'sections' | 'add': 'abort' | { status, body, type }
    assetDelay: {}, // asset file name: ms to wait before serving it
    sectionsDelay: [], // one entry per sections request in order: ms to wait before answering
    sectionHtml,
    jsPath,
    count: () => store.lines.reduce((n, l) => n + l.quantity, 0),
  };

  // The legacy theme's Liquid is the real files; only the objects around them (cart, page, shop) are stubbed here.
  const legacy = legacyDir ? makeLegacy(legacyDir, { products: { 'rider-starter-bundle': bundle } }) : null;
  const legacyGlobals = () => ({
    settings: legacy.settings,
    routes: { cart_add_url: '/cart/add', cart_url: '/cart', root_url: '/' },
    request: { design_mode: false },
    page: { title: 'Winter sale', content: '<p>A sale page.</p>' },
    cart: {
      item_count: store.count(),
      total_price: store.lines.reduce((n, l) => n + l.quantity * variants[l.id].price, 0),
      items: store.lines.map((l) => ({ product: { title: l.title }, quantity: l.quantity, properties: l.properties || {} })),
    },
  });
  const legacyPage = () => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sale</title></head><body>
<div id="PageContainer"><header class="site-header"><nav id="sentinel">Menu</nav>${legacy.renderString("{% section 'header-cart' %}", legacyGlobals())}</header>
<main id="main">${legacy.renderTemplate('page.sale-landing', legacyGlobals())}</main>
<footer id="footer">Footer</footer></div>
<script>window.__alive = 'same-document';</script>
</body></html>`;

  const page = () => legacy ? legacyPage() : `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sale</title></head><body>
<header><nav id="sentinel">Menu</nav><a href="/cart" id="cart-icon-bubble" class="header__icon">${iconSection(0).replace(/^<div[^>]*>|<\/div>$/g, '')}</a></header>
<cart-drawer class="drawer is-empty"><div id="CartDrawer" class="cart-drawer"><div id="CartDrawer-Overlay" class="cart-drawer__overlay"></div><div class="drawer__inner" role="dialog" aria-label="Your cart">${drawerInner([])}</div></div></cart-drawer>
<main id="main">${options.main ? options.main(store) : sectionHtml}</main>
<footer id="footer">Footer</footer>
<script>
  window.__alive = 'same-document';
  window.__opened = 0;
  customElements.define('cart-drawer', class extends HTMLElement { open() { window.__opened += 1; this.classList.add('active'); } });
</script>
${options.noDrawer ? '<script>document.querySelector("cart-drawer").remove();</script>' : ''}
</body></html>`;

  const sections = legacy
    ? {
        'header-cart': () => legacy.renderSection('header-cart', legacyGlobals()),
        'cart-summary': () => legacy.renderSection('cart-summary', legacyGlobals()),
      }
    : {
        'cart-icon-bubble': () => iconSection(store.count()),
        'cart-drawer': () => drawerSection(store.lines),
      };

  async function waitFor(name) {
    if (store.holds[name]) await store.holds[name];
  }

  store.handler = async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const entry = { method: request.method(), path: url.pathname, search: url.search, body: request.postData(), type: request.resourceType(), at: Date.now() };
    store.log.push(entry);
    const json = (status, body, extra = {}) => route.fulfill({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body), ...extra });

    if (url.pathname === pagePath) {
      // A theme whose Liquid does not render (a section placed by a name that has no file) is a 500 the tests see, never an
      // exception inside the route handler that would end the whole test process before it reports anything.
      let html;
      try {
        html = page();
      } catch (e) {
        return route.fulfill({ status: 500, contentType: 'text/plain', body: `the page did not render: ${String(e.message).slice(0, 300)}` });
      }
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    if (url.pathname.endsWith('/assets/bundle-add-to-cart.js')) return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(store.jsPath, 'utf8') });
    const asset = /\/assets\/([\w.-]+)$/.exec(url.pathname);
    if (asset) {
      const dir = assetDirs.find((d) => fs.existsSync(path.join(d, asset[1])));
      if (!dir) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'no such asset' });
      // A delay on one asset (store.assetDelay['ab-test.js'] = ms) is how a slow script is made to show a flash of what the page paints first.
      if (store.assetDelay[asset[1]]) await new Promise((r) => setTimeout(r, store.assetDelay[asset[1]]));
      return route.fulfill({ status: 200, contentType: asset[1].endsWith('.css') ? 'text/css' : 'text/javascript', body: fs.readFileSync(path.join(dir, asset[1]), 'utf8') });
    }

    if (url.pathname === '/cart/add.js' && request.method() === 'POST') {
      if (store.failures.add === 'abort') return route.abort('failed');
      if (store.failures.add) return route.fulfill({ status: store.failures.add.status, contentType: store.failures.add.type || 'text/html', body: store.failures.add.body });
      await waitFor('add');
      let body;
      try {
        body = JSON.parse(entry.body || '');
      } catch (e) {
        body = null;
      }
      const isJson = /json/i.test(request.headers()['content-type'] || '');
      if (!isJson || !body || !Array.isArray(body.items) || !body.items.length) {
        return json(422, { status: 422, message: 'Parameter Missing or Invalid', description: 'Parameter Missing or Invalid: items' });
      }
      // Line by line, like the real endpoint (measured on the development store, 2026-12-01): a quantity above the stock is
      // clamped to what is left and the request still answers 422 "Only N items were added to your cart due to
      // availability.", while the other lines are added. A line with nothing left to add is refused outright.
      let problem = null;
      for (const item of body.items) {
        const v = variants[item.id];
        if (!v) return json(404, { status: 404, message: 'Not Found', description: 'Cannot find variant' });
        const inCart = store.lines.filter((l) => String(l.id) === String(item.id)).reduce((n, l) => n + l.quantity, 0);
        const left = v.stock - inCart;
        let quantity = item.quantity;
        if (v.stock === 0) {
          problem = problem || `Sorry, ${v.title} is sold out.`;
          continue;
        }
        if (left <= 0) {
          problem = problem || `All ${v.stock} ${v.title} are in your cart.`;
          continue;
        }
        if (quantity > left) {
          problem = problem || `Only ${left} items were added to your cart due to availability.`;
          quantity = left;
        }
        const same = store.lines.find((l) => String(l.id) === String(item.id) && JSON.stringify(l.properties || {}) === JSON.stringify(item.properties || {}));
        if (same) same.quantity += quantity;
        else store.lines.push({ id: item.id, title: v.title, quantity, properties: item.properties || {} });
      }
      if (problem) return json(422, { status: 422, message: problem, description: problem });
      return json(200, { items: body.items.map((i) => ({ id: i.id, quantity: i.quantity })) });
    }

    if (url.pathname === '/cart' && url.searchParams.has('sections')) {
      // Like the real store (found 2026-12-01): asked for JSON, /cart answers with the cart itself, not the sections.
      if (/json/i.test(request.headers().accept || '')) return json(200, { token: 'stand-in', item_count: store.count(), items: [] });
      const ids = url.searchParams.get('sections').split(',');
      const out = {};
      for (const id of ids) out[id] = sections[id] ? sections[id]() : null;
      const n = store.log.filter((e) => e.path === '/cart' && e.search.includes('sections=')).length - 1;
      const wait = store.sectionsDelay[n] || 0;
      if (store.failures.sections === 'abort') return route.abort('failed');
      if (store.failures.sections) return route.fulfill({ status: store.failures.sections.status, contentType: 'text/html', body: store.failures.sections.body || 'error' });
      await waitFor('sections');
      if (wait) await new Promise((r) => setTimeout(r, wait));
      // A request the page aborted while it waited cannot be answered; Playwright throws, and that is fine.
      return json(200, out).catch(() => {});
    }

    if (url.pathname === '/cart/add' && request.method() === 'POST') {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Form posted</title><p id="posted">form posted</p>' });
    }
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
  };

  return store;
}

module.exports = { createStore, ORIGIN, BUNDLE_VARIANT };
