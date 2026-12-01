// LIFESPAN: permanent
// Tests for the LEGACY (pre Online Store 2.0) theme in legacy-theme/: the bundle block ported to a vintage theme, run in
// a real Chromium against a stand-in storefront (tests/render/store_stand_in.cjs in legacy mode). The page is the real
// templates/page.sale-landing.liquid rendered through LiquidJS with {% section %} placing the sections, the cart
// answers are the real header-cart and cart-summary sections, and the script is legacy-theme/assets/bundle-add-to-cart.js.
//   node tests/legacy_bundle_cart.test.cjs
//   LEGACY_DIR=<copy of legacy-theme> node tests/legacy_bundle_cart.test.cjs     tests a mutated copy (tests/legacy_mutants.cjs)
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { createStore, ORIGIN, BUNDLE_VARIANT } = require('./render/store_stand_in.cjs');
const { DEFAULT_DIR, readJson } = require('./render/legacy_theme.cjs');

const DIR = process.env.LEGACY_DIR || DEFAULT_DIR;
const ROOT = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(DIR, ...p), 'utf8');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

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
  const store = createStore({ themeDir: DIR, ...storeOptions });
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const navigations = [];
  const failed = [];
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfailed', (r) => failed.push(r.url()));
  // Counts the submit listeners live on forms: a leak after removal or a second add shows as a count above one.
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
  const response = await page.goto(`${ORIGIN}/pages/sale`, { waitUntil: 'load' });
  // A theme that does not render is reported at once, not after a wait for an element that can never come.
  if (!response.ok()) throw new Error(`the page answered ${response.status()}: ${(await response.text()).slice(0, 160)}`);
  await page.waitForFunction(() => customElements.get('bundle-add-to-cart'));
  page.on('framenavigated', (f) => f === page.mainFrame() && navigations.push(f.url()));
  return { ctx, page, store, navigations, failed, errors };
}

const count = (page) => page.evaluate(() => document.getElementById('CartCount').textContent.trim());
const cost = (page) => page.evaluate(() => (document.getElementById('CartCost') || {}).textContent || '');
const summary = (page) => page.evaluate(() => document.getElementById('CartSummary').textContent.replace(/\s+/g, ' ').trim());
const messageOf = (page) =>
  page.evaluate(() => {
    const m = document.querySelector('[data-message]');
    return { text: m.textContent, hidden: m.hidden, role: m.getAttribute('role'), state: m.dataset.state || '' };
  });
const adds = (store) => store.log.filter((e) => e.path === '/cart/add.js' && e.method === 'POST');
const refreshes = (store) => store.log.filter((e) => e.path === '/cart' && e.search.includes('sections='));
const click = (page) => page.click('.bundle-contents__button');

(async () => {
  // ---- the files: what makes this theme a legacy one, and that its parts agree with each other -------------------------

  await check('no JSON templates and no section groups: every template is a .liquid file', () => {
    const files = walk(DIR).map((f) => path.relative(DIR, f).replace(/\\/g, '/'));
    eq(files.filter((f) => /^templates\/.*\.json$/.test(f)), [], 'JSON templates');
    eq(files.filter((f) => /^sections\/.*\.json$/.test(f)), [], 'section groups');
    ok(files.includes('templates/page.sale-landing.liquid') && files.includes('templates/product.liquid') && files.includes('templates/index.liquid'), 'the liquid templates are there');
  });

  await check('the template places the sections with {% section %}, and the layout places the header cart the same way', () => {
    const tpl = read('templates', 'page.sale-landing.liquid');
    const placed = [...tpl.replace(/\{% comment %\}[\s\S]*?\{% endcomment %\}/g, '').matchAll(/\{%-?\s*section\s+'([\w-]+)'\s*-?%\}/g)].map((m) => m[1]);
    eq(placed, ['bundle-contents', 'cart-summary'], 'sections placed by the template');
    const layout = read('layout', 'theme.liquid');
    ok(/\{%-?\s*section\s+'header-cart'\s*-?%\}/.test(layout), "layout/theme.liquid places the 'header-cart' section");
    ok(!/id="CartCount"/.test(layout), 'the cart count is no longer hard-coded in the layout (it lives in the section)');
    for (const name of placed.concat('header-cart')) ok(fs.existsSync(path.join(DIR, 'sections', `${name}.liquid`)), `sections/${name}.liquid exists`);
  });

  await check('settings_data.json holds the static section settings and the theme settings the section reads', () => {
    const data = readJson(path.join(DIR, 'config', 'settings_data.json'));
    const schema = readJson(path.join(DIR, 'config', 'settings_schema.json'));
    ok(data.current && typeof data.current === 'object', 'current is the object form, which is the one that can hold section settings');
    eq(data.current.sections['bundle-contents'].type, 'bundle-contents', 'section type');
    eq(data.current.sections['bundle-contents'].settings.bundle_product, 'rider-starter-bundle', 'the bundle product handle');
    const ids = schema.flatMap((g) => (g.settings || []).map((s) => s.id)).filter(Boolean);
    for (const id of ['color_bundle_bg', 'color_bundle_text']) {
      ok(ids.includes(id), `settings_schema.json defines ${id}`);
      ok(typeof data.current[id] === 'string', `settings_data.json sets ${id}`);
    }
    // Every static section in the data file is one that exists, and every stored key is one its schema declares.
    for (const [name, s] of Object.entries(data.current.sections)) {
      const src = read('sections', `${name}.liquid`);
      const declared = (JSON.parse(/\{% schema %\}([\s\S]*?)\{% endschema %\}/.exec(src)[1]).settings || []).map((x) => x.id);
      for (const key of Object.keys(s.settings)) ok(declared.includes(key), `${name}: stored setting ${key} is declared by the section's schema`);
    }
  });

  await check('a static section has no presets (a preset is what would make it addable from the editor on a JSON template)', () => {
    for (const name of ['bundle-contents', 'cart-summary', 'header-cart']) {
      const schema = JSON.parse(/\{% schema %\}([\s\S]*?)\{% endschema %\}/.exec(read('sections', `${name}.liquid`))[1]);
      ok(!('presets' in schema), `${name} declares presets`);
    }
  });

  await check("the cart summary counts a line's properties with the size filter, never with .size (the real store answered false for .size)", () => {
    const src = read('sections', 'cart-summary.liquid').replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, '');
    ok(!/properties\.size/.test(src), 'cart-summary.liquid reads item.properties.size');
    ok(/item\.properties\s*\|\s*size/.test(src), 'cart-summary.liquid applies the size filter to item.properties');
  });

  await check('the legacy script is the Dawn overlay script with one change: the table of section targets', () => {
    const strip = (s) => s.replace(/\r\n/g, '\n').replace(/  \/\/ Where each section's HTML goes[\s\S]*?\n  \};\n/, '  TARGETS-BLOCK\n');
    const original = strip(fs.readFileSync(path.join(ROOT, 'assets', 'bundle-add-to-cart.js'), 'utf8'));
    const legacy = strip(read('assets', 'bundle-add-to-cart.js'));
    ok(original.includes('TARGETS-BLOCK') && legacy.includes('TARGETS-BLOCK'), 'the targets block was found in both files');
    eq(legacy, original, 'the rest of the script');
  });

  await check('every section id the block asks for exists as a section file and has a target in the script', () => {
    const section = read('sections', 'bundle-contents.liquid');
    const ids = /data-sections="([^"]+)"/.exec(section)[1].split(',');
    const script = read('assets', 'bundle-add-to-cart.js');
    for (const id of ids) {
      ok(fs.existsSync(path.join(DIR, 'sections', `${id}.liquid`)), `sections/${id}.liquid exists`);
      ok(new RegExp(`'${id}': \\{ selector: '[^']+', source: '[^']+' \\}`).test(script), `the script has a target for ${id}`);
    }
  });

  const browser = await chromium.launch({ headless: true });

  // ---- the rendered page ---------------------------------------------------------------------------------------------

  await check('the template renders the section with the settings of settings_data.json and the theme colours', async () => {
    const { ctx, page } = await boot(browser);
    const r = await page.evaluate(() => {
      const card = document.querySelector('.bundle-contents');
      return {
        wrapper: !!document.querySelector('#shopify-section-bundle-contents.shopify-section'),
        heading: document.querySelector('.bundle-contents__heading').textContent,
        sub: document.querySelector('.bundle-contents__sub').textContent,
        items: [...document.querySelectorAll('.bundle-contents__name')].map((n) => n.textContent),
        bg: card.style.getPropertyValue('--bundle-bg') || getComputedStyle(card).getPropertyValue('--bundle-bg').trim(),
        save: document.querySelector('.bundle-contents__row--save dd').textContent,
        summaryHeading: document.querySelector('#CartSummary h2').textContent,
      };
    });
    eq(r, { wrapper: true, heading: 'Rider Starter Bundle', sub: 'Everything in one box, at one price.', items: ['The Complete Snowboard', 'Selling Plans Ski Wax'], bg: '#f2f2f2', save: 'You save $44.95 (6.2%)', summaryHeading: 'In your cart' }, 'rendered page');
    await ctx.close();
  });

  await check('the markup the section prints: items, section ids, urls and texts the script reads', async () => {
    const { ctx, page } = await boot(browser);
    const a = await page.evaluate(() => {
      const el = document.querySelector('bundle-add-to-cart');
      return { sections: el.dataset.sections, add: el.dataset.addUrl, sectionsUrl: el.dataset.sectionsUrl, items: JSON.parse(el.dataset.items), hasForm: !!el.querySelector('form[action="/cart/add"] input[name="id"]'), live: !!el.querySelector('[data-message][role="status"][hidden]') };
    });
    eq(a, { sections: 'header-cart,cart-summary', add: '/cart/add.js', sectionsUrl: '/cart', items: [{ id: BUNDLE_VARIANT, quantity: 1, properties: { Includes: 'The Complete Snowboard, Selling Plans Ski Wax' } }], hasForm: true, live: true }, 'attributes');
    await ctx.close();
  });

  // ---- adding --------------------------------------------------------------------------------------------------------

  await check('adding sends one JSON POST to /cart/add.js with the bundle line and what it includes', async () => {
    const { ctx, page, store } = await boot(browser);
    await click(page);
    await until(() => adds(store).length === 1, 'the add request');
    eq(JSON.parse(adds(store)[0].body), { items: [{ id: BUNDLE_VARIANT, quantity: 1, properties: { Includes: 'The Complete Snowboard, Selling Plans Ski Wax' } }] }, 'request body');
    await until(async () => (await count(page)) === '1', 'the header count');
    await ctx.close();
  });

  await check('the cart is redrawn by a GET to /cart?sections=header-cart,cart-summary after the add, not before', async () => {
    const { ctx, page, store } = await boot(browser);
    await click(page);
    await until(() => refreshes(store).length === 1, 'the sections request');
    const r = refreshes(store)[0];
    eq([r.method, r.path], ['GET', '/cart'], 'method and path');
    eq(new URL(`${ORIGIN}${r.path}${r.search}`).searchParams.get('sections'), 'header-cart,cart-summary', 'sections parameter');
    ok(store.log.indexOf(adds(store)[0]) < store.log.indexOf(r), 'the sections request came before the add');
    await ctx.close();
  });

  await check('the header count, the header total and the cart summary change with no navigation', async () => {
    const { ctx, page, store, navigations } = await boot(browser);
    eq([await count(page), await cost(page)], ['0', '$0.00'], 'header before');
    ok((await summary(page)).includes('Your cart is currently empty.'), 'summary starts empty');
    await click(page);
    await until(async () => (await count(page)) === '1', 'the header count');
    eq(await cost(page), '$679.95', 'header total');
    const text = await summary(page);
    ok(text.includes('Rider Starter Bundle') && text.includes('Includes:') && text.includes('The Complete Snowboard, Selling Plans Ski Wax') && text.includes('Total: $679.95'), `summary shows the line, what it includes and the total: ${text}`);
    ok(!text.includes('currently empty'), 'empty text gone');
    eq(await page.evaluate(() => window.__alive), 'same-document', 'same document');
    eq(navigations, [], 'navigations after load');
    eq(store.log.filter((e) => e.type === 'document').length, 1, 'document requests (only the first load)');
    eq((await messageOf(page)).text, 'Added to your cart.', 'confirmation text');
    await ctx.close();
  });

  await check('only the two target nodes are written: the cart link element itself is kept and nothing else on the page changes', async () => {
    const { ctx, page } = await boot(browser);
    await page.evaluate(() => {
      window.__keep = ['sentinel', 'footer', 'HeaderCartLink', 'CartSummary', 'main'].map((id) => document.getElementById(id));
      window.__outside = [];
      const allowed = '#HeaderCartLink, #CartSummary, bundle-add-to-cart';
      new MutationObserver((list) => {
        for (const m of list) {
          const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
          if (!el || !el.closest(allowed)) window.__outside.push(m.type + ':' + (el ? el.tagName + '#' + el.id : '?'));
        }
      }).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    });
    await click(page);
    await until(async () => (await count(page)) === '1', 'the header count');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
    const r = await page.evaluate(() => ({
      same: window.__keep.map((n, i) => n === document.getElementById(['sentinel', 'footer', 'HeaderCartLink', 'CartSummary', 'main'][i])),
      outside: window.__outside,
    }));
    eq(r.same, [true, true, true, true, true], 'nodes kept');
    eq(r.outside, [], 'mutations outside the targets');
    await ctx.close();
  });

  await check('a refresh whose markup is unchanged writes nothing at all', async () => {
    const { ctx, page } = await boot(browser);
    await click(page);
    await until(async () => (await count(page)) === '1', 'the header count');
    await page.evaluate(() => {
      window.__writes = 0;
      const watch = new MutationObserver((m) => (window.__writes += m.length));
      watch.observe(document.getElementById('HeaderCartLink'), { childList: true, subtree: true, attributes: true, characterData: true });
      watch.observe(document.getElementById('CartSummary'), { childList: true, subtree: true, attributes: true, characterData: true });
    });
    await page.evaluate(() => document.querySelector('bundle-add-to-cart').refresh());
    await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
    eq(await page.evaluate(() => window.__writes), 0, 'DOM writes on an unchanged refresh');
    await ctx.close();
  });

  await check('the theme has no cart-drawer element, so the button redraws the two sections and opens nothing', async () => {
    const { ctx, page, errors } = await boot(browser);
    eq(await page.evaluate(() => document.querySelectorAll('cart-drawer').length), 0, 'cart-drawer elements');
    await click(page);
    await until(async () => (await count(page)) === '1', 'the header count');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  // ---- refusals --------------------------------------------------------------------------------------------------------

  await check('a sold-out bundle shows the server message inline and leaves the cart alone', async () => {
    const { ctx, page, store, navigations } = await boot(browser, { bundleStock: 0 });
    await page.evaluate(() => (document.querySelector('.bundle-contents__button').disabled = false)); // a stale page still offers the button
    await page.evaluate(() => {
      window.__writes = 0;
      const watch = new MutationObserver((m) => (window.__writes += m.length));
      watch.observe(document.getElementById('HeaderCartLink'), { childList: true, subtree: true, attributes: true, characterData: true });
      watch.observe(document.getElementById('CartSummary'), { childList: true, subtree: true, attributes: true, characterData: true });
    });
    await click(page);
    await until(async () => !(await messageOf(page)).hidden, 'the error message');
    await until(() => refreshes(store).length === 1, 'the quiet redraw');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq(await messageOf(page), { text: 'Sorry, Rider Starter Bundle is sold out.', hidden: false, role: 'alert', state: 'error' }, 'message (still the error after the redraw)');
    eq(await count(page), '0', 'count');
    eq(store.lines, [], 'server cart');
    eq(await page.evaluate(() => window.__writes), 0, 'DOM writes in the cart nodes');
    eq(navigations, [], 'navigations');
    await ctx.close();
  });

  await check('a 422 after the limit is reached keeps the first add and the count at one', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 1 });
    await click(page);
    await until(async () => (await count(page)) === '1', 'the first add to show');
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the error');
    eq((await messageOf(page)).text, 'All 1 Rider Starter Bundle are in your cart.', 'message');
    eq(await count(page), '1', 'count after the refused add');
    eq(store.count(), 1, 'server cart quantity');
    eq(refreshes(store).length, 2, 'the first add refreshed, and the refused one redrew quietly');
    await ctx.close();
  });

  await check('a partly refused request keeps what was added, shows the 422 text and redraws the cart to match', async () => {
    const { ctx, page, store } = await boot(browser, { waxStock: 5 });
    await page.evaluate((id) => {
      const el = document.querySelector('bundle-add-to-cart');
      const fresh = el.cloneNode(true);
      fresh.dataset.items = JSON.stringify([{ id, quantity: 1 }, { id: 5002, quantity: 99 }]);
      el.replaceWith(fresh);
    }, BUNDLE_VARIANT);
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the error');
    await until(async () => (await count(page)) === '6', 'the header to show the bundle and the five waxes the server did add');
    eq((await messageOf(page)).text, 'Only 5 items were added to your cart due to availability.', 'message');
    eq(store.count(), 6, 'server cart quantity');
    await ctx.close();
  });

  // ---- one write at a time ---------------------------------------------------------------------------------------------

  await check('two submits in the same tick, and two quick real clicks, each add once', async () => {
    const a = await boot(browser);
    await a.page.evaluate(() => {
      const form = document.querySelector('bundle-add-to-cart form');
      form.requestSubmit();
      form.requestSubmit();
    });
    await until(async () => (await count(a.page)) === '1', 'the header count');
    await a.page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq([adds(a.store).length, a.store.count()], [1, 1], 'same-tick submits: requests and cart quantity');
    await a.ctx.close();
    const b = await boot(browser);
    await b.page.dblclick('.bundle-contents__button');
    await until(async () => (await count(b.page)) === '1', 'the header count');
    await b.page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq([adds(b.store).length, b.store.count()], [1, 1], 'double click: requests and cart quantity');
    await b.ctx.close();
  });

  await check('the button is locked while the add is in flight and free again afterwards, including after an error', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 1 });
    let release;
    store.holds.add = new Promise((r) => (release = r));
    await click(page);
    await until(() => adds(store).length === 1, 'the add request');
    eq(await page.evaluate(() => ({ disabled: document.querySelector('.bundle-contents__button').disabled, busy: document.querySelector('.bundle-contents__button').getAttribute('aria-busy') })), { disabled: true, busy: 'true' }, 'while in flight');
    release();
    await until(async () => (await count(page)) === '1', 'the first add to show');
    eq(await page.evaluate(() => document.querySelector('.bundle-contents__button').disabled), false, 'enabled after success');
    store.holds.add = null;
    await click(page); // refused: the only one in stock is already in the cart
    await until(async () => (await messageOf(page)).state === 'error', 'the error');
    eq(await page.evaluate(() => document.querySelector('.bundle-contents__button').disabled), false, 'enabled after the error');
    await ctx.close();
  });

  await check('a second add redraws the same nodes and leaves one submit listener', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 5 });
    eq(await page.evaluate(() => window.__submitListeners), 1, 'submit listeners after load');
    await page.evaluate(() => {
      window.__link = document.getElementById('HeaderCartLink');
      window.__sum = document.getElementById('CartSummary');
    });
    await click(page);
    await until(async () => (await count(page)) === '1', 'count 1');
    await click(page);
    await until(async () => (await count(page)) === '2', 'count 2');
    eq(await page.evaluate(() => ({ listeners: window.__submitListeners, sameLink: window.__link === document.getElementById('HeaderCartLink'), sameSummary: window.__sum === document.getElementById('CartSummary') })), { listeners: 1, sameLink: true, sameSummary: true }, 'after two adds');
    ok((await summary(page)).includes('x2'), 'the same line shows two');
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
    eq(await count(page), '0', 'header count (nothing painted by a removed section)');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('a section that is re-rendered (replaced) adds once, not twice', async () => {
    const { ctx, page, store } = await boot(browser);
    await page.evaluate(() => {
      const old = document.querySelector('bundle-add-to-cart');
      old.replaceWith(old.cloneNode(true)); // what the theme editor does: a new node, no page-load JavaScript
    });
    eq(await page.evaluate(() => window.__submitListeners), 1, 'submit listeners after the swap');
    await click(page);
    await until(async () => (await count(page)) === '1', 'the header count');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    eq([adds(store).length, store.count()], [1, 1], 'add requests and server cart quantity');
    await ctx.close();
  });

  await check('a slow older refresh can never paint over a newer cart', async () => {
    const { ctx, page, store } = await boot(browser, { bundleStock: 5 });
    store.sectionsDelay = [800, 0];
    await page.evaluate(() => {
      window.__states = [];
      const m = document.querySelector('[data-message]');
      new MutationObserver(() => window.__states.push(m.dataset.state || '')).observe(m, { attributes: true, childList: true, characterData: true });
    });
    await click(page);
    await until(() => refreshes(store).length === 1, 'the first refresh to start');
    await click(page);
    await until(async () => (await count(page)) === '2', 'the newer cart (2) to show');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 1000)));
    eq(await count(page), '2', 'header count after the stale reply');
    ok((await summary(page)).includes('x2'), `summary shows the newer cart: ${await summary(page)}`);
    eq((await messageOf(page)).state, 'success', 'an aborted refresh is not reported as a failure');
    eq((await page.evaluate(() => window.__states)).includes('error'), false, 'the message never showed an error on the way');
    await ctx.close();
  });

  // ---- failures --------------------------------------------------------------------------------------------------------

  await check('a failed section refresh says so and does not throw, and the next add still works', async () => {
    const { ctx, page, store, errors } = await boot(browser);
    store.failures.sections = { status: 500, body: 'boom' };
    await click(page);
    await until(async () => (await messageOf(page)).state === 'error', 'the refresh error');
    eq((await messageOf(page)).text, 'Added to your cart, but the cart could not be refreshed here. Reload the page to see it.', 'message');
    store.failures.sections = null;
    await click(page);
    await until(async () => (await count(page)) === '2', 'a later refresh to work');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('a reply with none of the requested sections is a failed refresh, and the request carries no Accept: application/json', async () => {
    const a = await boot(browser);
    a.store.failures.sections = { status: 200, body: JSON.stringify({ token: 'x', item_count: 1, items: [] }) };
    await click(a.page);
    await until(async () => (await messageOf(a.page)).state === 'error', 'the refresh error');
    eq(await count(a.page), '0', 'nothing was painted');
    await a.ctx.close();
    const b = await boot(browser);
    let accept = null;
    await b.page.route(/\/cart\?sections=/, (route) => { accept = route.request().headers().accept || ''; return route.fallback(); });
    await click(b.page);
    await until(async () => (await count(b.page)) === '1', 'the header count');
    ok(!/json/i.test(accept), `the Accept header was ${accept}`);
    await b.ctx.close();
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
    eq([await count(page), store.lines, navigations], ['0', [], []], 'count, server cart, navigations');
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

  await check('items it cannot read leave the form alone, so it posts the normal way; an unknown section id is skipped', async () => {
    const a = await boot(browser);
    await a.page.evaluate(() => {
      const el = document.querySelector('bundle-add-to-cart');
      const fresh = el.cloneNode(true);
      fresh.dataset.items = 'not json';
      el.replaceWith(fresh);
    });
    await click(a.page);
    await until(() => a.navigations.length === 1, 'the form post navigation');
    eq([adds(a.store).length, a.store.log.filter((e) => e.path === '/cart/add' && e.method === 'POST').length], [0, 1], 'AJAX adds and form posts');
    await a.ctx.close();
    const b = await boot(browser);
    await b.page.evaluate(() => {
      const el = document.querySelector('bundle-add-to-cart');
      const fresh = el.cloneNode(true);
      fresh.dataset.sections = 'no-such-section,header-cart';
      el.replaceWith(fresh);
    });
    await click(b.page);
    await until(async () => (await count(b.page)) === '1', 'the header count');
    eq(b.errors, [], 'page errors');
    await b.ctx.close();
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
