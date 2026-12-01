// LIFESPAN: permanent
// Tests for assets/bundle-add-to-cart.js plus the Liquid that feeds it, run in a real Chromium against a stand-in
// storefront (tests/render/store_stand_in.cjs). The page is real, its fetch() calls are real, and the server is mine.
//   node tests/bundle_cart.test.cjs                          tests the real asset and the real section
//   BUNDLE_CART_JS=<path> node tests/bundle_cart.test.cjs     tests another copy of the script (bundle_cart_mutants.cjs)
//   LIQUID_DIR=<dir> node tests/bundle_cart.test.cjs          tests a mutated copy of the section
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { createStore, ORIGIN, BUNDLE_VARIANT } = require('./render/store_stand_in.cjs');

const results = [];
async function check(name, fn) {
  if (process.env.DEBUG_TESTS) console.log(`... ${name}`);
  try {
    await fn();
    results.push([name, true, '']);
  } catch (e) {
    results.push([name, false, String(e.message).split('\n')[0]]);
  }
}
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
};

// Poll in 25 ms steps, never a long blind wait.
async function until(fn, what, limit = 4000) {
  const end = Date.now() + limit;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function boot(browser, storeOptions = {}) {
  const store = createStore(storeOptions);
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const navigations = [];
  const failed = [];
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfailed', (r) => failed.push(r.url()));
  // Counts how many submit listeners are live on forms: a leak after removal or a second add shows as a count above one.
  await page.addInitScript(() => {
    window.__submitListeners = 0;
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, fn, opts) {
      if (type === 'submit' && this instanceof HTMLFormElement) window.__submitListeners += 1;
      return add.call(this, type, fn, opts);
    };
    EventTarget.prototype.removeEventListener = function (type, fn, opts) {
      if (type === 'submit' && this instanceof HTMLFormElement) window.__submitListeners -= 1;
      return remove.call(this, type, fn, opts);
    };
  });
  await page.route(`${ORIGIN}/**`, store.handler);
  await page.goto(`${ORIGIN}/pages/sale`, { waitUntil: 'load' });
  await page.waitForFunction(() => customElements.get('bundle-add-to-cart'));
  page.on('framenavigated', (f) => f === page.mainFrame() && navigations.push(f.url()));
  return { ctx, page, store, navigations, failed, errors };
}

const bubble = (page) => page.evaluate(() => (document.querySelector('#cart-icon-bubble .cart-count-bubble [aria-hidden]') || {}).textContent || '0');
const drawerText = (page) => page.evaluate(() => document.querySelector('cart-drawer .drawer__inner').textContent.replace(/\s+/g, ' ').trim());
const messageOf = (page) =>
  page.evaluate(() => {
    const m = document.querySelector('[data-message]');
    return { text: m.textContent, hidden: m.hidden, role: m.getAttribute('role'), state: m.dataset.state || '' };
  });
const adds = (store) => store.log.filter((e) => e.path === '/cart/add.js' && e.method === 'POST');
const refreshes = (store) => store.log.filter((e) => e.path === '/cart' && e.search.includes('sections='));
const click = (page) => page.click('.bundle-contents__button');

(async () => {
  const browser = await chromium.launch({ headless: true });

  await check('adding sends one JSON POST to /cart/add.js with the bundle line and what it includes', async () => {
    const { ctx, page, store } = await boot(browser);
    await click(page);
    await until(() => adds(store).length === 1, 'the add request');
    const body = JSON.parse(adds(store)[0].body);
    eq(body, { items: [{ id: BUNDLE_VARIANT, quantity: 1, properties: { Includes: 'The Complete Snowboard, Selling Plans Ski Wax' } }] }, 'request body');
    await until(async () => (await bubble(page)) === '1', 'the header count');
    await ctx.close();
  });

  await check('the cart is refreshed by a GET to /cart?sections=cart-icon-bubble,cart-drawer after the add, not before', async () => {
    const { ctx, page, store } = await boot(browser);
    await click(page);
    await until(() => refreshes(store).length === 1, 'the sections request');
    const r = refreshes(store)[0];
    eq([r.method, r.path], ['GET', '/cart'], 'method and path');
    eq(new URL(`${ORIGIN}${r.path}${r.search}`).searchParams.get('sections'), 'cart-icon-bubble,cart-drawer', 'sections parameter');
    ok(store.log.indexOf(adds(store)[0]) < store.log.indexOf(r), 'the sections request came before the add');
    await ctx.close();
  });

  await check('the header count and the drawer change with no navigation, and the drawer opens', async () => {
    const { ctx, page, store, navigations } = await boot(browser);
    eq(await bubble(page), '0', 'count before');
    ok((await drawerText(page)).includes('Your cart is empty'), 'drawer starts empty');
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the header count');
    const text = await drawerText(page);
    ok(text.includes('Rider Starter Bundle') && text.includes('Includes:') && text.includes('The Complete Snowboard, Selling Plans Ski Wax'), `drawer shows the line and what it includes: ${text}`);
    ok(!text.includes('Your cart is empty'), 'empty text gone');
    const state = await page.evaluate(() => ({ alive: window.__alive, opened: window.__opened, empty: document.querySelector('cart-drawer').classList.contains('is-empty'), active: document.querySelector('cart-drawer').classList.contains('active') }));
    eq(state, { alive: 'same-document', opened: 1, empty: false, active: true }, 'page state');
    eq(navigations, [], 'navigations after load');
    eq(store.log.filter((e) => e.type === 'document').length, 1, 'document requests (only the first load)');
    eq((await messageOf(page)).text, 'Added to your cart.', 'confirmation text');
    await ctx.close();
  });

  await check('only the two target nodes change: the rest of the page is the same nodes, untouched', async () => {
    const { ctx, page } = await boot(browser);
    await page.evaluate(() => {
      window.__keep = ['sentinel', 'main', 'footer', 'cart-icon-bubble'].map((id) => document.getElementById(id));
      window.__mutations = [];
      const watch = (el, tag) => new MutationObserver((m) => window.__mutations.push([tag, m.length])).observe(el, { childList: true, subtree: true, attributes: true, characterData: true });
      watch(document.getElementById('sentinel'), 'sentinel');
      watch(document.getElementById('footer'), 'footer');
      watch(document.querySelector('.bundle-contents__card'), 'bundle card');
      watch(document.getElementById('CartDrawer-Overlay'), 'overlay');
    });
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the header count');
    const r = await page.evaluate(() => ({
      same: window.__keep.map((n, i) => n === document.getElementById(['sentinel', 'main', 'footer', 'cart-icon-bubble'][i])),
      mutations: window.__mutations.filter(([tag]) => tag !== 'bundle card'),
    }));
    eq(r.same, [true, true, true, true], 'nodes kept');
    eq(r.mutations, [], 'mutations outside the targets');
    await ctx.close();
  });

  await check('a refresh whose markup is unchanged writes nothing at all', async () => {
    const { ctx, page } = await boot(browser);
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the header count');
    await page.evaluate(() => {
      window.__writes = 0;
      const watch = new MutationObserver((m) => (window.__writes += m.length));
      watch.observe(document.getElementById('cart-icon-bubble'), { childList: true, subtree: true, attributes: true, characterData: true });
      watch.observe(document.querySelector('cart-drawer .drawer__inner'), { childList: true, subtree: true, attributes: true, characterData: true });
    });
    await page.evaluate(() => document.querySelector('bundle-add-to-cart').refresh());
    await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
    eq(await page.evaluate(() => window.__writes), 0, 'DOM writes on an unchanged refresh');
    await ctx.close();
  });

  await check('a sold-out bundle shows the server message inline and leaves the cart alone: the quiet redraw writes nothing and opens nothing', async () => {
    const { ctx, page, store, navigations } = await boot(browser, { bundleStock: 0 });
    await page.evaluate(() => (document.querySelector('.bundle-contents__button').disabled = false)); // a stale page still offers the button
    await page.evaluate(() => {
      window.__writes = 0;
      const watch = new MutationObserver((m) => (window.__writes += m.length));
      watch.observe(document.getElementById('cart-icon-bubble'), { childList: true, subtree: true, attributes: true, characterData: true });
      watch.observe(document.querySelector('cart-drawer'), { childList: true, subtree: true, attributes: true, characterData: true });
    });
    await click(page);
    await until(async () => !(await messageOf(page)).hidden, 'the error message');
    await until(() => refreshes(store).length === 1, 'the quiet redraw');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    const m = await messageOf(page);
    eq(m, { text: 'Sorry, Rider Starter Bundle is sold out.', hidden: false, role: 'alert', state: 'error' }, 'message (still the error after the redraw)');
    eq(await bubble(page), '0', 'count');
    ok((await drawerText(page)).includes('Your cart is empty'), 'drawer unchanged');
    eq(store.lines, [], 'server cart');
    eq(await page.evaluate(() => ({ writes: window.__writes, opened: window.__opened })), { writes: 0, opened: 0 }, 'DOM writes and drawer opens');
    eq(navigations, [], 'navigations');
    await ctx.close();
  });

  await check('a 422 after the limit is reached keeps the first add and the count at one', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 1 });
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the first add to show');
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the error');
    eq((await messageOf(page)).text, 'All 1 Rider Starter Bundle are in your cart.', 'message');
    eq(await bubble(page), '1', 'count after the refused add');
    eq(store.count(), 1, 'server cart quantity');
    eq(refreshes(store).length, 2, 'the first add refreshed, and the refused one redrew quietly');
    await ctx.close();
  });

  await check('a partly refused request (a quantity above the stock) keeps what was added, shows the 422 text and redraws the cart to match', async () => {
    const { ctx, page, store } = await boot(browser, { waxStock: 5 });
    await page.evaluate((id) => {
      const el = document.querySelector('bundle-add-to-cart');
      const fresh = el.cloneNode(true);
      fresh.dataset.items = JSON.stringify([{ id, quantity: 1 }, { id: 5002, quantity: 99 }]);
      el.replaceWith(fresh);
    }, BUNDLE_VARIANT);
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the error');
    await until(async () => (await bubble(page)) === '6', 'the header to show the bundle and the five waxes the server did add');
    eq((await messageOf(page)).text, 'Only 5 items were added to your cart due to availability.', 'message');
    eq(store.count(), 6, 'server cart quantity');
    eq(JSON.parse(adds(store)[0].body).items.length, 2, 'both lines were sent in one request');
    eq(await page.evaluate(() => window.__opened), 0, 'the drawer is not opened by a refused add');
    await ctx.close();
  });

  await check('two submits in the same tick add once (the lock, not only the disabled button)', async () => {
    const { ctx, page, store } = await boot(browser);
    await page.evaluate(() => {
      const form = document.querySelector('bundle-add-to-cart form');
      form.requestSubmit();
      form.requestSubmit();
    });
    await until(async () => (await bubble(page)) === '1', 'the header count');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq(adds(store).length, 1, 'add requests');
    eq(store.count(), 1, 'server cart quantity');
    eq(await bubble(page), '1', 'header count');
    await ctx.close();
  });

  await check('two quick real clicks add once', async () => {
    const { ctx, page, store } = await boot(browser);
    await page.dblclick('.bundle-contents__button');
    await until(async () => (await bubble(page)) === '1', 'the header count');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq(adds(store).length, 1, 'add requests');
    eq(store.count(), 1, 'server cart quantity');
    await ctx.close();
  });

  await check('the button is locked while the add is in flight and free again afterwards, including after an error', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 1 });
    let release;
    store.holds.add = new Promise((r) => (release = r));
    await click(page);
    await until(() => adds(store).length === 1, 'the add request');
    const during = await page.evaluate(() => ({ disabled: document.querySelector('.bundle-contents__button').disabled, busy: document.querySelector('.bundle-contents__button').getAttribute('aria-busy') }));
    eq(during, { disabled: true, busy: 'true' }, 'while in flight');
    release();
    await until(async () => (await bubble(page)) === '1', 'the first add to show');
    eq(await page.evaluate(() => document.querySelector('.bundle-contents__button').disabled), false, 'enabled after success');
    store.holds.add = null;
    await click(page); // refused: the only one in stock is already in the cart
    await until(async () => (await messageOf(page)).state === 'error', 'the error');
    eq(await page.evaluate(() => document.querySelector('.bundle-contents__button').disabled), false, 'enabled after the error');
    await click(page);
    await until(() => adds(store).length === 3, 'a third attempt can be made');
    await ctx.close();
  });

  await check('a second add refreshes the same nodes and leaves one submit listener', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 5 });
    const before = await page.evaluate(() => ({ listeners: window.__submitListeners, link: (window.__link = document.getElementById('cart-icon-bubble')) && true, inner: (window.__inner = document.querySelector('cart-drawer .drawer__inner')) && true }));
    eq(before.listeners, 1, 'submit listeners after load');
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'count 1');
    await click(page);
    await until(async () => (await bubble(page)) === '2', 'count 2');
    const after = await page.evaluate(() => ({ listeners: window.__submitListeners, sameLink: window.__link === document.getElementById('cart-icon-bubble'), sameInner: window.__inner === document.querySelector('cart-drawer .drawer__inner') }));
    eq(after, { listeners: 1, sameLink: true, sameInner: true }, 'after two adds');
    ok((await drawerText(page)).includes('x2') || store.lines[0].quantity === 2, 'the same line shows two');
    eq(store.lines.length, 1, 'one cart line holding quantity 2');
    await ctx.close();
  });

  await check('removing the section removes its listener and aborts its refresh, and nothing is painted afterwards', async () => {
    const { ctx, page, store, failed, errors } = await boot(browser);
    let release;
    store.holds.sections = new Promise((r) => (release = r));
    await click(page);
    await until(() => refreshes(store).length === 1, 'the sections request');
    await page.evaluate(() => document.querySelector('bundle-add-to-cart').remove());
    eq(await page.evaluate(() => window.__submitListeners), 0, 'submit listeners after removal');
    await until(() => failed.some((u) => u.includes('sections=')), 'the in-flight request to be aborted');
    release();
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq(await bubble(page), '0', 'header count (nothing painted by a removed section)');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('a section that is re-rendered (replaced) adds once, not twice', async () => {
    const { ctx, page, store } = await boot(browser);
    await page.evaluate(() => {
      const old = document.querySelector('bundle-add-to-cart');
      const fresh = old.cloneNode(true);
      old.replaceWith(fresh); // what the theme editor does: a new node, no page-load JavaScript
    });
    eq(await page.evaluate(() => window.__submitListeners), 1, 'submit listeners after the swap');
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the header count');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq(adds(store).length, 1, 'add requests');
    eq(store.count(), 1, 'server cart quantity');
    await ctx.close();
  });

  await check('a slow older refresh can never paint over a newer cart', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 5 });
    store.sectionsDelay = [800, 0]; // the first refresh answers late, the second at once
    await page.evaluate(() => {
      // Every state the message region passes through, so an error that a later success paints over is still seen.
      window.__states = [];
      const m = document.querySelector('[data-message]');
      new MutationObserver(() => window.__states.push(m.dataset.state || '')).observe(m, { attributes: true, childList: true, characterData: true });
    });
    await click(page);
    await until(() => refreshes(store).length === 1, 'the first refresh to start');
    await click(page); // the first add has finished, so the button is free while the first refresh is still waiting
    await until(async () => (await bubble(page)) === '2', 'the newer cart (2) to show');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 1000))); // long enough for the stale reply to arrive if it could
    eq(await bubble(page), '2', 'header count after the stale reply');
    ok((await drawerText(page)).includes('x2'), `drawer shows the newer cart: ${await drawerText(page)}`);
    eq((await messageOf(page)).state, 'success', 'an aborted refresh is not reported as a failure');
    eq((await page.evaluate(() => window.__states)).includes('error'), false, 'the message never showed an error on the way');
    await ctx.close();
  });

  await check('a failed section refresh says so and does not throw, and the next add still works', async () => {
    const { ctx, page, store, errors } = await boot(browser);
    store.failures.sections = { status: 500, body: 'boom' };
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the refresh error');
    eq((await messageOf(page)).text, 'Added to your cart, but the cart could not be refreshed here. Reload the page to see it.', 'message');
    store.failures.sections = null;
    await click(page);
    await until(async () => (await bubble(page)) === '2', 'a later refresh to work');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('a reply with none of the requested sections (the cart JSON, say) is reported as a failed refresh, not as a success', async () => {
    const { ctx, page, store } = await boot(browser);
    store.failures.sections = { status: 200, body: JSON.stringify({ token: 'x', item_count: 1, items: [] }) };
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the refresh error');
    eq((await messageOf(page)).text, 'Added to your cart, but the cart could not be refreshed here. Reload the page to see it.', 'message');
    eq(await bubble(page), '0', 'nothing was painted');
    await ctx.close();
  });

  await check('the sections request carries no Accept: application/json header (the store would answer with the cart JSON)', async () => {
    const { ctx, page, store } = await boot(browser);
    let accept = null;
    await page.route(/\/cart\?sections=/, (route) => { accept = route.request().headers().accept || ''; return route.fallback(); });
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the header count');
    ok(!/json/i.test(accept), `the Accept header was ${accept}`);
    await ctx.close();
  });

  await check('a network failure and a non-JSON rate-limit page show the generic message and change nothing', async () => {
    const { ctx, page, store, navigations } = await boot(browser);
    store.failures.add = 'abort';
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the error for a failed request');
    eq((await messageOf(page)).text, 'The bundle could not be added. Please try again.', 'network failure message');
    store.failures.add = { status: 429, body: '<!DOCTYPE html><title>Verifying your connection...</title>' };
    await click(page);
    await until(async () => (await messageOf(page)).text === 'The bundle could not be added. Please try again.' && !(await messageOf(page)).hidden, 'the error for a 429 page');
    eq(await bubble(page), '0', 'count');
    eq(store.lines, [], 'server cart');
    eq(navigations, [], 'navigations');
    await ctx.close();
  });

  await check('an error message carrying markup is shown as text, never parsed', async () => {
    const { ctx, page } = await boot(browser);
    await page.route(`${ORIGIN}/cart/add.js`, (route) => route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ status: 422, message: 'x', description: '<img src=x onerror="window.__pwned=1">sold out' }) }));
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the error');
    const r = await page.evaluate(() => ({ pwned: window.__pwned === 1, imgs: document.querySelectorAll('[data-message] img').length, text: document.querySelector('[data-message]').textContent }));
    eq([r.pwned, r.imgs], [false, 0], 'script ran or img created');
    ok(r.text.includes('<img'), 'the markup is visible as text');
    await ctx.close();
  });

  await check('items it cannot read leave the form alone, so it posts the normal way', async () => {
    const { ctx, page, store, navigations } = await boot(browser);
    await page.evaluate(() => {
      const el = document.querySelector('bundle-add-to-cart');
      const fresh = el.cloneNode(true);
      fresh.dataset.items = 'not json';
      el.replaceWith(fresh);
    });
    await click(page);
    await until(() => navigations.length === 1, 'the form post navigation');
    eq(adds(store).length, 0, 'AJAX add requests');
    eq(store.log.filter((e) => e.path === '/cart/add' && e.method === 'POST').length, 1, 'form posts');
    await ctx.close();
  });

  await check('without a cart drawer on the page (a store set to the cart page) the header still updates and nothing throws', async () => {
    const { ctx, page, errors } = await boot(browser, { noDrawer: true });
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the header count');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('a section id the server does not know comes back null and is skipped, the others still paint', async () => {
    const { ctx, page, errors } = await boot(browser);
    await page.evaluate(() => {
      const el = document.querySelector('bundle-add-to-cart');
      const fresh = el.cloneNode(true);
      fresh.dataset.sections = 'no-such-section,cart-icon-bubble';
      el.replaceWith(fresh);
    });
    await click(page);
    await until(async () => (await bubble(page)) === '1', 'the header count');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('the markup the section prints: items, sections, urls and texts the script reads', async () => {
    const { ctx, page } = await boot(browser);
    const a = await page.evaluate(() => {
      const el = document.querySelector('bundle-add-to-cart');
      return { sections: el.dataset.sections, add: el.dataset.addUrl, sectionsUrl: el.dataset.sectionsUrl, items: JSON.parse(el.dataset.items), hasForm: !!el.querySelector('form[action="/cart/add"] input[name="id"]'), live: !!el.querySelector('[data-message][role="status"][hidden]') };
    });
    eq(a, { sections: 'cart-icon-bubble,cart-drawer', add: '/cart/add.js', sectionsUrl: '/cart', items: [{ id: BUNDLE_VARIANT, quantity: 1, properties: { Includes: 'The Complete Snowboard, Selling Plans Ski Wax' } }], hasForm: true, live: true }, 'attributes');
    await ctx.close();
  });

  await browser.close();

  let failed = 0;
  for (const [name, passed, why] of results) {
    if (!passed) failed += 1;
    console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${passed ? '' : '  <- ' + why}`);
  }
  console.log(`${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
