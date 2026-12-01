// LIFESPAN: permanent
// The legacy theme (legacy-theme/) pushed to the development store as an UNPUBLISHED theme, loaded in a real browser, and the
// bundle button run on it. Not part of CI: it needs the storefront password, read from the environment (never an argument).
//
//   STORE_PASSWORD=... node tests/live_legacy_theme.cjs --out docs/test-runs [--shots docs/test-runs]
//   EDGE_SESSION=<path to edge_session.cjs>   attach to an ordinary Edge over its debug port instead of Playwright's own
//                                             headless Chromium (the storefront's bot check challenges a headless browser;
//                                             this run does not try to get past that check)
//   BUNDLE_CART_JS=<path>   serves another copy of the script to the live page (how a planted defect is run against the store;
//                           MUTANT_NAME=<word> names its run file)
//   STORE=dac-dev-store.myshopify.com  THEME_ID=191661572317  PAGE=/pages/winter-sale-landing
//
// It changes nothing in the store: a cart in the browser's own session is filled and cleared, and nothing else is written.
// Every cart request waits at least PACE_MS (default 1500) after the one before, because the storefront answers a burst with a
// 429 "Verifying your connection" page.
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const STORE = process.env.STORE || 'dac-dev-store.myshopify.com';
const THEME = process.env.THEME_ID || '191661572317';
const PAGE = process.env.PAGE || '/pages/winter-sale-landing';
const PASSWORD = process.env.STORE_PASSWORD;
const PACE = Number(process.env.PACE_MS || 1500);
const MUTANT = process.env.BUNDLE_CART_JS ? fs.readFileSync(process.env.BUNDLE_CART_JS, 'utf8') : null;
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const outDir = arg('--out');
const shotsAt = arg('--shots');
const origin = `https://${STORE}`;
if (!PASSWORD) {
  console.error('usage: STORE_PASSWORD=... node tests/live_legacy_theme.cjs [--out <dir>] [--shots <dir>]');
  process.exit(2);
}

const T0 = Date.now();
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function check(name, fn) {
  try {
    await fn();
    results.push([name, true, '']);
    console.log(`  [${Math.round((Date.now() - T0) / 1000)}s] PASS  ${name}`);
  } catch (e) {
    results.push([name, false, String(e.message).split('\n')[0]]);
    console.log(`  [${Math.round((Date.now() - T0) / 1000)}s] FAIL  ${name}  <- ${String(e.message).slice(0, 240)}`);
  }
}
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
};
// Short polls on a real signal, never one long blind wait.
async function until(fn, what, limit = 15000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function shot(page, name) {
  if (!shotsAt) return;
  fs.mkdirSync(shotsAt, { recursive: true });
  // A screenshot is a record, never a verdict, so a failure to capture is only logged.
  try {
    await Promise.race([page.bringToFront(), sleep(3000)]).catch(() => {}); // a minimised Edge window does not paint, so the capture would stall
    const cdp = await page.context().newCDPSession(page);
    const { data } = await Promise.race([cdp.send('Page.captureScreenshot', { format: 'png' }), new Promise((_, no) => setTimeout(() => no(new Error('screenshot timed out')), 8000))]);
    fs.writeFileSync(path.join(shotsAt, name), Buffer.from(data, 'base64'));
    await cdp.detach();
    console.log(`        screenshot ${name}`);
  } catch (e) {
    console.log(`        screenshot ${name} not captured: ${e.message}`);
  }
}

(async () => {
  let browser = null;
  let edge = null;
  let page;
  if (process.env.EDGE_SESSION) {
    for (let attempt = 1; !edge; attempt += 1) {
      try {
        edge = await require(process.env.EDGE_SESSION).open('shopify_store_edge');
      } catch (e) {
        if (attempt >= 4) throw e;
        await sleep(3000);
      }
    }
    page = await edge.tab();
    await page.setViewportSize({ width: 1280, height: 900 });
  } else {
    browser = await chromium.launch({ headless: true });
    page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  }
  page.setDefaultTimeout(20000);

  const seen = { requests: [], navigations: [], errors: [], failed: [] };
  page.on('pageerror', (e) => seen.errors.push(e.message));
  page.on('requestfailed', (r) => seen.failed.push(r.url()));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.origin === origin && (u.pathname === '/cart/add.js' || (u.pathname === '/cart' && u.search.includes('sections=')))) seen.requests.push({ method: r.method(), path: u.pathname, search: u.search, body: r.postData() });
  });
  page.on('framenavigated', (f) => f === page.mainFrame() && seen.navigations.push(f.url()));
  let last = 0;
  await page.route(`${origin}/**`, async (route) => {
    const url = route.request().url();
    if (/\/cart(\.js|\/add\.js|\/clear\.js|\?)/.test(url)) {
      const wait = last + PACE - Date.now();
      last = Math.max(Date.now(), last + PACE);
      if (wait > 0) await sleep(wait);
    }
    if (MUTANT && /bundle-add-to-cart\.js/.test(url)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: MUTANT });
    return route.fallback();
  });

  // The storefront password is entered once; a settled page is read before anything is concluded from it.
  await page.goto(`${origin}/password`, { waitUntil: 'domcontentloaded' });
  await until(async () => (await page.title()) !== 'Just a moment...', 'the storefront check to settle', 60000);
  if (await page.$('input[type="password"]')) {
    if (!(await page.isVisible('input[type="password"]'))) await page.click('text=Enter using password');
    await page.fill('input[type="password"]', PASSWORD);
    await page.press('input[type="password"]', 'Enter');
    await page.waitForURL((u) => !/password/.test(u.pathname), { timeout: 60000 });
  }
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate(() => fetch('/cart/clear.js', { method: 'POST', cache: 'no-store' })).catch(() => {});
    const left = await page.evaluate(async () => (await (await fetch('/cart.js', { cache: 'no-store' })).json()).item_count).catch(() => -1);
    if (left === 0) break;
    await sleep(1500);
  }
  await page.goto(`${origin}${PAGE}?preview_theme_id=${THEME}`, { waitUntil: 'load' });
  await until(async () => (await page.title()) !== 'Just a moment...', 'the storefront check to settle', 60000).catch(() => {});
  await sleep(2500); // let the page settle before reading it
  await until(() => page.evaluate(() => !!customElements.get('bundle-add-to-cart') && !!document.querySelector('bundle-add-to-cart')), 'the bundle element on the live page', 45000).catch(async (e) => {
    throw new Error(`${e.message} (page "${await page.title()}" at ${page.url()})`);
  });
  await page.evaluate(() => {
    window.__alive = 'same-document';
    window.__keep = ['HeaderCartLink', 'CartSummary'].map((id) => document.getElementById(id));
    window.__outside = [];
    const allowed = '#HeaderCartLink, #CartSummary, bundle-add-to-cart';
    new MutationObserver((list) => {
      for (const m of list) {
        const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (!el || !el.closest(allowed)) window.__outside.push(m.type + ':' + (el ? el.tagName + '#' + el.id + '.' + el.className : '?'));
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  });
  seen.requests.length = 0;
  seen.navigations.length = 0;
  seen.errors.length = 0;

  const read = (fn) => page.evaluate(fn);
  const count = () => read(() => (document.getElementById('CartCount') || {}).textContent);

  await shot(page, 'legacy-before-add.png');

  await check('the pushed legacy theme renders the landing page through its .liquid template, with the three static sections', async () => {
    const r = await read(() => ({
      sections: [...document.querySelectorAll('.shopify-section')].map((s) => s.id).filter((id) => /header-cart|bundle-contents|cart-summary/.test(id)),
      heading: (document.querySelector('.bundle-contents__heading') || {}).textContent,
      sub: (document.querySelector('.bundle-contents__sub') || {}).textContent,
      items: [...document.querySelectorAll('.bundle-contents__name')].map((n) => n.textContent),
      save: (document.querySelector('.bundle-contents__row--save dd') || {}).textContent,
      bg: getComputedStyle(document.querySelector('.bundle-contents__card')).backgroundColor,
      drawers: document.querySelectorAll('cart-drawer').length,
      timber: !!document.getElementById('CartDrawer') && !!document.querySelector('.site-header'),
    }));
    eq(r.sections.sort(), ['shopify-section-bundle-contents', 'shopify-section-cart-summary', 'shopify-section-header-cart'], 'static sections on the page');
    eq([r.heading, r.sub], ['Rider Starter Bundle', 'Everything in one box, at one price.'], 'heading and sub text from settings_data.json');
    eq(r.items, ['The Complete Snowboard', 'Selling Plans Ski Wax'], 'parts');
    ok(/^You save \$\d+\.\d\d \(\d+(\.\d)?%\)$/.test(r.save.trim()), `saving line: ${r.save}`);
    eq(r.bg, 'rgb(242, 242, 242)', 'bundle background from the theme setting color_bundle_bg');
    eq([r.drawers, r.timber], [0, true], 'no cart-drawer element, Timber layout present');
  });

  await check('before adding: header count 0 and an empty cart summary', async () => {
    eq(await count(), '0', 'CartCount');
    ok(/currently empty/.test(await read(() => document.getElementById('CartSummary').textContent)), 'summary says the cart is empty');
  });

  await check('one click adds with POST /cart/add.js and redraws with GET /cart?sections=header-cart,cart-summary, no navigation', async () => {
    await page.click('.bundle-contents__button');
    await until(async () => (await count()) === '1', 'the header count to reach 1');
    await until(() => read(() => document.querySelector('[data-message]').dataset.state === 'success'), 'the confirmation');
    const adds = seen.requests.filter((r) => r.path === '/cart/add.js');
    const secs = seen.requests.filter((r) => r.path === '/cart');
    eq(adds.length, 1, 'add requests');
    const body = JSON.parse(adds[0].body);
    eq(body.items.length, 1, 'lines');
    eq([body.items[0].quantity, body.items[0].properties], [1, { Includes: 'The Complete Snowboard, Selling Plans Ski Wax' }], 'quantity and Includes property');
    eq(secs.length, 1, 'sections requests');
    eq(new URL(`${origin}${secs[0].path}${secs[0].search}`).searchParams.get('sections'), 'header-cart,cart-summary', 'sections parameter');
    eq(seen.navigations.length, 0, 'navigations');
    eq(await read(() => window.__alive), 'same-document', 'same document');
    eq(await page.evaluate(async () => (await (await fetch('/cart.js', { cache: 'no-store' })).json()).item_count), 1, 'the store cart holds one item');
  });

  await check('the cart summary lists the bundle with its Includes property, and the header total moved off zero', async () => {
    const text = await read(() => document.getElementById('CartSummary').textContent.replace(/\s+/g, ' ').trim());
    ok(text.includes('Rider Starter Bundle') && text.includes('Includes:') && text.includes('The Complete Snowboard, Selling Plans Ski Wax') && /Total: \$\d/.test(text), `summary: ${text}`);
    const total = await read(() => (document.getElementById('CartCost') || {}).textContent);
    ok(/^\$\d+\.\d\d$/.test(total) && total !== '$0.00', `header total ${total}`);
    eq((await read(() => document.querySelector('[data-message]').textContent)).trim(), 'Added to your cart.', 'confirmation text');
  });

  await check('only the two target nodes were written: the cart link element is the same node and nothing else changed', async () => {
    const r = await read(() => ({ same: window.__keep.map((n, i) => n === document.getElementById(['HeaderCartLink', 'CartSummary'][i])), outside: window.__outside }));
    eq(r.same, [true, true], 'nodes kept');
    eq(r.outside, [], 'mutations outside the targets');
  });

  await check('a second click adds again, one submit listener of the element, the same nodes redrawn', async () => {
    await page.click('.bundle-contents__button');
    await until(async () => (await count()) === '2', 'the header count to reach 2');
    const s = await read(() => ({ same: window.__keep.map((n, i) => n === document.getElementById(['HeaderCartLink', 'CartSummary'][i])), text: document.getElementById('CartSummary').textContent.replace(/\s+/g, ' ') }));
    eq(s.same, [true, true], 'nodes kept after the second add');
    ok(s.text.includes('x2'), `summary shows two: ${s.text}`);
    eq(seen.navigations.length, 0, 'navigations');
  });

  await shot(page, 'legacy-after-add.png');
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(400);
  await shot(page, 'legacy-after-add-top.png');

  await check('the stock ajax cart link still works after the redraw: clicking it opens the theme\'s own cart drawer', async () => {
    await page.click('#HeaderCartLink');
    const opened = await until(() => read(() => document.documentElement.classList.contains('js-drawer-open-right') || document.body.classList.contains('js-drawer-open-right')), 'the drawer to open', 6000).catch(() => false);
    await shot(page, 'legacy-timber-drawer.png');
    ok(opened, 'the stock drawer did not open (no drawer-open class found)');
  });

  await check('no page errors and no failed requests of the page itself', async () => {
    eq(seen.errors, [], 'page errors');
    eq(seen.failed.filter((u) => u.startsWith(origin) && !/\/cart\?sections=/.test(u)), [], 'failed same-origin requests');
  });

  // The carts this run filled live in the browser's own session; clear them.
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate(() => fetch('/cart/clear.js', { method: 'POST', cache: 'no-store' })).catch(() => {});
    const left = await page.evaluate(async () => (await (await fetch('/cart.js', { cache: 'no-store' })).json()).item_count).catch(() => -1);
    if (left === 0) break;
    await sleep(1500);
  }

  let failed = 0;
  for (const [, passed] of results) if (!passed) failed += 1;
  const summary = `${results.length - failed}/${results.length} passed`;
  console.log(summary);
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const file = path.join(outDir, MUTANT ? `legacy-live-mutant-${process.env.MUTANT_NAME || 'run'}.json` : 'legacy-live-run.json');
    fs.writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), store: STORE, themeId: THEME, page: PAGE, mutantScript: !!MUTANT, summary, results: results.map(([name, passed, why]) => ({ name, passed, why })), requests: seen.requests.map((r) => ({ method: r.method, path: r.path, search: r.search })) }, null, 2) + '\n');
    console.log(`run file ${file}`);
  }
  if (edge) await edge.done();
  if (browser) await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
