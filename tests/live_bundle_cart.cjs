// LIFESPAN: permanent
// The bundle button against the REAL development store, in a real Chromium. Not part of CI: it needs the storefront
// password and an Admin API token, both read from the environment (never an argument, so they stay out of the process list).
//
//   STORE_PASSWORD=... SHOPIFY_ADMIN_TOKEN=... node tests/live_bundle_cart.cjs [--shots <dir>]
//   BUNDLE_CART_JS=<path>   serves another copy of assets/bundle-add-to-cart.js to the page instead of the theme's own
//                           (how the planted defects are run against the live store)
//   STORE=dac-dev-store.myshopify.com  THEME_ID=189263937757  PAGE=/pages/winter-sale-landing
//
// It changes the store in one reversible way: the bundle variant's inventory (tracked or not, quantity 0 or 1) for the
// limit and sold-out cases. The state it found is read first and put back in a finally block, and read back.
// Every cart request waits at least PACE_MS (default 1500) after the one before, because the storefront answers a burst
// with a 429 "Verifying your connection" page.
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const STORE = process.env.STORE || 'dac-dev-store.myshopify.com';
const THEME = process.env.THEME_ID || '189263937757';
const PAGE = process.env.PAGE || '/pages/winter-sale-landing';
const PASSWORD = process.env.STORE_PASSWORD;
const TOKEN = process.env.SHOPIFY_ADMIN_TOKEN;
const PACE = Number(process.env.PACE_MS || 1500);
// LIVE_PART=a runs the checks that change nothing in the store, LIVE_PART=b the two that change the bundle's inventory (the store needs
// minutes to show an inventory change), LIVE_PART=c the rest; each part is short enough to run on its own (the tools that close stray automation windows give a headed window a few minutes). No value runs both.
const PART = process.env.LIVE_PART || '';
const SECTIONS_RE = /\/cart\?sections=/;
const MUTANT = process.env.BUNDLE_CART_JS ? fs.readFileSync(process.env.BUNDLE_CART_JS, 'utf8') : null;
const shotsAt = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
const origin = `https://${STORE}`;
if (!PASSWORD || !TOKEN) {
  console.error('usage: STORE_PASSWORD=... SHOPIFY_ADMIN_TOKEN=... node tests/live_bundle_cart.cjs [--shots <dir>]');
  process.exit(2);
}

const T0 = Date.now();
const results = [];
let diagnose = null; // reads what the page shows, appended to a failure so a red run says what was on screen
async function check(name, fn) {
  try {
    await fn();
    results.push([name, true, ""]);
    console.log(`  [${Math.round((Date.now() - T0) / 1000)}s] PASS  ${name}`);
  } catch (e) {
    let seenNow = '';
    try {
      seenNow = diagnose ? ` | on screen: ${await diagnose()}` : '';
    } catch (x) {
      seenNow = '';
    }
    results.push([name, false, String(e.message).split('\n')[0] + seenNow]);
    console.log(`  [${Math.round((Date.now() - T0) / 1000)}s] FAIL  ${name}  <- ${String(e.message).slice(0, 200)}${seenNow}`);
  }
}
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, limit = 15000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}
// Reads the page again every 250 ms for `ms` and fails the moment `fn` returns something other than `want`: a value that must HOLD.
async function stays(fn, want, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    eq(await fn(), want, what);
    await sleep(250);
  }
}

// ---- Admin API: the bundle variant's inventory, read, changed and restored ----------------------------------------
async function gql(query, variables) {
  const res = await fetch(`${origin}/admin/api/2025-10/graphql.json`, {
    method: 'POST',
    headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (body.errors) throw new Error(`Admin API: ${JSON.stringify(body.errors).slice(0, 200)}`);
  return body.data;
}
async function bundleInventory() {
  const d = await gql(`{ products(first: 1, query: "handle:rider-starter-bundle") { nodes { variants(first: 1) { nodes { id inventoryPolicy inventoryItem { id tracked inventoryLevels(first: 5) { nodes { location { id } quantities(names: ["available"]) { name quantity } } } } } } } } }`);
  const v = d.products.nodes[0].variants.nodes[0];
  const level = v.inventoryItem.inventoryLevels.nodes[0];
  return { variantId: v.id, itemId: v.inventoryItem.id, tracked: v.inventoryItem.tracked, policy: v.inventoryPolicy, locationId: level && level.location.id, available: level ? level.quantities[0].quantity : null };
}
async function setBundleStock(state, { tracked, available }) {
  const setTracked = async (value) => {
    const u = await gql(`mutation($id: ID!, $input: InventoryItemInput!) { inventoryItemUpdate(id: $id, input: $input) { userErrors { message } } }`, { id: state.itemId, input: { tracked: value } });
    if (u.inventoryItemUpdate.userErrors.length) throw new Error(JSON.stringify(u.inventoryItemUpdate.userErrors));
  };
  // The quantity can only be written while the item is tracked, so track it, write it, then set the tracking asked for
  // (this is also how an untracked item gets its old quantity back exactly).
  if (state.locationId && available !== null && available !== undefined) {
    await setTracked(true);
    const q = await gql(`mutation($input: InventorySetQuantitiesInput!) { inventorySetQuantities(input: $input) { userErrors { message } } }`, {
      input: { name: 'available', reason: 'correction', ignoreCompareQuantity: true, quantities: [{ inventoryItemId: state.itemId, locationId: state.locationId, quantity: available }] },
    });
    if (q.inventorySetQuantities.userErrors.length) throw new Error(JSON.stringify(q.inventorySetQuantities.userErrors));
  }
  await setTracked(tracked);
}

// ---- storefront ----------------------------------------------------------------------------------------------------
function paced(page) {
  // Space the cart requests out; Playwright's route hook is the one place every fetch of the page passes through.
  let last = 0;
  return page.route(`${origin}/**`, async (route) => {
    const url = route.request().url();
    if (/\/cart(\.js|\/add\.js|\/clear\.js|\?)/.test(url)) {
      const wait = last + PACE - Date.now();
      last = Math.max(Date.now(), last + PACE);
      if (wait > 0) await sleep(wait);
    }
    if (MUTANT && /bundle-add-to-cart\.js/.test(url)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: MUTANT });
    return route.fallback();
  });
}

// One browser context for the whole run: the storefront password is entered once and each block loads the page afresh
// (a burst of sign-ins and page loads is what the storefront's bot check reacts to).
let session = null;
let edge = null;
async function openPage(browser) {
  if (!session) {
    // EDGE_SESSION=<path to a module exporting open(profile)>: drive an ordinary Edge started without automation flags and
    // attached over its debug port, instead of Playwright's own headless Chromium. The storefront's bot check treats a
    // headless browser as a bot; this run does not try to get around that check, it uses a browser that is not headless.
    let ctx;
    let page;
    if (process.env.EDGE_SESSION) {
      for (let attempt = 1; !edge; attempt += 1) {
        try {
          edge = await require(process.env.EDGE_SESSION).open('shopify_store_edge');
        } catch (e) {
          if (attempt >= 4) throw e;
          await sleep(3000); // Edge sometimes needs a moment after the previous run's window closed
        }
      }
      ctx = edge.ctx;
      page = await edge.tab();
      await page.setViewportSize({ width: 1280, height: 900 }); // the window is minimised, so the page needs an emulated size to lay out
    } else {
      ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      page = await ctx.newPage();
    }
    page.setDefaultTimeout(20000);
    const seen = { requests: [], navigations: [], failed: [], errors: [] };
    page.on('pageerror', (e) => seen.errors.push(e.message));
    page.on('requestfailed', (r) => seen.failed.push(r.url()));
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.origin === origin && (u.pathname === '/cart/add.js' || (u.pathname === '/cart' && u.search.includes('sections=')))) seen.requests.push({ method: r.method(), path: u.pathname, search: u.search, body: r.postData(), at: Date.now() });
    });
    page.on('framenavigated', (f) => f === page.mainFrame() && seen.navigations.push(f.url()));
    // Counts the submit listeners that are live on forms inside a <bundle-add-to-cart>, from before the page's own scripts run.
    await page.addInitScript(() => {
      window.__submitListeners = 0;
      const add = EventTarget.prototype.addEventListener;
      const remove = EventTarget.prototype.removeEventListener;
      // Only the element's OWN handler counts: the page and Shopify's scripts add submit listeners to forms too.
      const mine = (t, fn) => {
        const el = t instanceof HTMLFormElement && t.closest('bundle-add-to-cart');
        return !!el && fn === el.onSubmit;
      };
      EventTarget.prototype.addEventListener = function (type, fn, opts) {
        if (type === 'submit' && mine(this, fn)) window.__submitListeners += 1;
        return add.call(this, type, fn, opts);
      };
      EventTarget.prototype.removeEventListener = function (type, fn, opts) {
        if (type === 'submit' && mine(this, fn)) window.__submitListeners -= 1;
        return remove.call(this, type, fn, opts);
      };
    });
    await paced(page);
    session = { ctx, page, seen, unlocked: false };
  }
  const { ctx, page, seen } = session;
  if (!session.unlocked) {
    await page.goto(`${origin}/password`, { waitUntil: 'domcontentloaded' });
    // A real browser is given the time the storefront's own check takes to settle by itself; nothing here answers it.
    await until(async () => (await page.title()) !== 'Just a moment...', 'the storefront check to settle', 60000);
    if (await page.$('input[type="password"]')) {
      if (!(await page.isVisible('input[type="password"]'))) await page.click('text=Enter using password'); // the field sits in a closed dialog
      await page.fill('input[type="password"]', PASSWORD);
      await page.press('input[type="password"]', 'Enter');
      await page.waitForURL((u) => !/password/.test(u.pathname), { timeout: 60000 });
    }
    session.unlocked = true;
  }
  // Every block starts from an empty cart, whatever an earlier or interrupted run left in this browser profile.
  for (let i = 0; i < 6; i += 1) {
    await page.evaluate(() => fetch('/cart/clear.js', { method: 'POST', cache: 'no-store' })).catch(() => {});
    const left = await page.evaluate(async () => (await (await fetch('/cart.js', { cache: 'no-store' })).json()).item_count).catch(() => -1);
    if (left === 0) break;
    await sleep(1500);
  }
  await page.goto(`${origin}${PAGE}?preview_theme_id=${THEME}`, { waitUntil: 'load' });
  await until(async () => (await page.title()) !== 'Just a moment...', 'the storefront check to settle', 60000).catch(() => {});
  try {
    await until(() => page.evaluate(() => !!customElements.get('bundle-add-to-cart') && !!document.querySelector('bundle-add-to-cart')), 'the bundle element on the live page', 45000);
  } catch (e) {
    throw new Error(`${e.message} (page "${await page.title()}" at ${page.url()})`);
  }
  // The page is rendered from the storefront's cached view of the bundle's stock, which can trail an inventory change by
  // a minute: every block starts from a page that offers the button, so load again (read the page each time) until it does.
  for (let i = 0; i < 30; i += 1) {
    if (!(await page.evaluate(() => { const b = document.querySelector('.bundle-contents__button'); return !!b && b.disabled; }))) break;
    await sleep(3500);
    await page.reload({ waitUntil: 'load' });
    await until(() => page.evaluate(() => !!customElements.get('bundle-add-to-cart')), 'the bundle element after a reload', 45000);
  }
  await page.evaluate(() => (window.__alive = 'same-document'));
  diagnose = () =>
    page.evaluate(() => {
      const m = document.querySelector('bundle-add-to-cart [data-message]');
      const b = document.querySelector('.bundle-contents__button');
      return JSON.stringify({ message: m && m.textContent.trim(), state: m && m.dataset.state, button: b && { disabled: b.disabled, text: b.textContent.trim() }, header: (document.querySelector('#cart-icon-bubble .cart-count-bubble [aria-hidden]') || {}).textContent || '0' });
    });
  seen.requests.length = 0;
  seen.navigations.length = 0;
  seen.failed.length = 0;
  seen.errors.length = 0;
  return { ctx: { close: async () => {} }, page, seen };
}

const cartJson = (page) => page.evaluate(async () => (await (await fetch('/cart.js', { cache: 'no-store' })).json()));
const headerCount = (page) => page.evaluate(() => (document.querySelector('#cart-icon-bubble .cart-count-bubble [aria-hidden]') || {}).textContent || '0');
const message = (page) =>
  page.evaluate(() => {
    const m = document.querySelector('bundle-add-to-cart [data-message]');
    return { text: m.textContent.trim(), hidden: m.hidden, role: m.getAttribute('role'), state: m.dataset.state || '' };
  });
const drawer = (page) =>
  page.evaluate(() => {
    const d = document.querySelector('cart-drawer');
    return { active: d.classList.contains('active'), empty: d.classList.contains('is-empty'), text: d.querySelector('.drawer__inner').textContent.replace(/\s+/g, ' ').trim() };
  });
const addRequests = (seen) => seen.requests.filter((r) => r.path === '/cart/add.js');
const sectionRequests = (seen) => seen.requests.filter((r) => r.path === '/cart');
async function shot(page, name) {
  if (!shotsAt) return;
  fs.mkdirSync(shotsAt, { recursive: true });
  // A screenshot is a record, never a verdict: Playwright's own screenshot can hang on a minimised Edge window, so the
  // page is captured over the debug protocol instead and a failure to capture is only logged.
  try {
    const cdp = await page.context().newCDPSession(page);
    const { data } = await Promise.race([cdp.send('Page.captureScreenshot', { format: 'png' }), new Promise((_, no) => setTimeout(() => no(new Error('screenshot timed out')), 8000))]);
    fs.writeFileSync(path.join(shotsAt, name), Buffer.from(data, 'base64'));
    await cdp.detach();
  } catch (e) {
    console.log(`      (no screenshot ${name}: ${String(e.message).slice(0, 80)})`);
  }
}
// An inventory change reaches the storefront a moment after the Admin API accepts it (the first run answered
// "already sold out" to a bundle set to 1 a second earlier), so wait until the storefront itself reports the new state.
async function waitAvailable(page, want, tracked = want) {
  await until(
    async () => (await page.evaluate(async ([wantAvailable, wantTracked]) => { const p = await (await fetch('/products/rider-starter-bundle.js', { cache: 'no-store' })).json(); return p.available === wantAvailable && (!wantAvailable || (p.variants[0].inventory_management === 'shopify') === wantTracked); }, [want, tracked])),
    `the storefront to report the bundle as ${want ? 'available' : 'sold out'}`,
    60000,
  );
  await sleep(PACE);
}
async function clearCart(page) {
  await page.evaluate(() => fetch('/cart/clear.js', { method: 'POST', cache: 'no-store' }));
}

// A block that cannot even open its page (a rate limit, a network drop) is a failed check, not a crashed run.
async function section(fn) {
  try {
    await fn();
  } catch (e) {
    results.push(['live: a block could not run', false, String(e.message).slice(0, 220)]);
  }
}

(async () => {
  const browser = process.env.EDGE_SESSION ? null : await chromium.launch({ headless: true });
  const before = await bundleInventory();
  console.log(`bundle variant before: tracked=${before.tracked} policy=${before.policy} available=${before.available}`);
  try {
    // ---- 1 to 3: a fresh cart, nothing changed in the store ------------------------------------------------------
    if (!PART || PART === 'a') await section(async () => {
      const { ctx, page, seen } = await openPage(browser);
      await check('live: the section prints the element, the form fallback and the line it will send', async () => {
        const a = await page.evaluate(() => {
          const el = document.querySelector('bundle-add-to-cart');
          return { sections: el.dataset.sections, addUrl: el.dataset.addUrl, sectionsUrl: el.dataset.sectionsUrl, items: JSON.parse(el.dataset.items), form: !!el.querySelector('form[action$="/cart/add"] input[name="id"]') };
        });
        eq([a.sections, a.addUrl, a.sectionsUrl, a.form], ['cart-icon-bubble,cart-drawer', '/cart/add.js', '/cart', true], 'attributes');
        ok(a.items.length === 1 && a.items[0].quantity === 1 && /^\d+$/.test(String(a.items[0].id)), 'one numeric line of quantity 1');
        ok(/The Complete Snowboard/.test(a.items[0].properties.Includes) && /Ski Wax/.test(a.items[0].properties.Includes), `what it includes: ${a.items[0].properties.Includes}`);
      });
      await check('live: one click adds with a POST to /cart/add.js, refreshes with a GET to /cart?sections=, and nothing navigates', async () => {
        eq(await headerCount(page), '0', 'header count before');
        await page.click('.bundle-contents__button');
        await until(async () => (await headerCount(page)) === '1', 'the header count to reach 1');
        await until(async () => (await drawer(page)).text.includes('Rider Starter Bundle'), 'the drawer to list the bundle');
        const d = await drawer(page);
        ok(d.text.includes('Includes') && d.text.includes('The Complete Snowboard'), `the drawer shows what the bundle includes: ${d.text.slice(0, 200)}`);
        eq(addRequests(seen).length, 1, 'add requests');
        const body = JSON.parse(addRequests(seen)[0].body);
        ok(Array.isArray(body.items) && body.items.length === 1, 'JSON body with an items array');
        eq(sectionRequests(seen).length, 1, 'section requests');
        eq(new URL(`${origin}${sectionRequests(seen)[0].path}${sectionRequests(seen)[0].search}`).searchParams.get('sections'), 'cart-icon-bubble,cart-drawer', 'sections parameter');
        eq(seen.navigations, [], 'navigations');
        eq(await page.evaluate(() => window.__alive), 'same-document', 'document marker');
        eq((await cartJson(page)).item_count, 1, 'real cart item_count');
        await until(async () => (await drawer(page)).active, 'the drawer to open');
        eq((await drawer(page)).empty, false, 'drawer is-empty class');
        await shot(page, 'cart-api-after-add.png');
      });
      await check('live: a second add refreshes the same nodes with one submit listener left', async () => {
        await page.evaluate(() => {
          window.__link = document.getElementById('cart-icon-bubble');
          window.__inner = document.querySelector('cart-drawer .drawer__inner');
        });
        await page.evaluate(() => document.querySelector('bundle-add-to-cart form').requestSubmit());
        await until(async () => (await headerCount(page)) === '2', 'the header count to reach 2');
        const r = await page.evaluate(() => ({ listeners: window.__submitListeners, sameLink: window.__link === document.getElementById('cart-icon-bubble'), sameInner: window.__inner === document.querySelector('cart-drawer .drawer__inner') }));
        eq(r, { listeners: 1, sameLink: true, sameInner: true }, 'after the second add');
        eq(seen.navigations, [], 'navigations');
        eq((await cartJson(page)).item_count, 2, 'real cart item_count');
        await shot(page, 'cart-api-second-add.png');
      });
      await clearCart(page);
      await ctx.close();
    });

    // ---- 4: two quick submits --------------------------------------------------------------------------------------
    if (!PART || PART === 'a') await section(async () => {
      const { ctx, page, seen } = await openPage(browser);
      await check('live: two submits in the same tick add one bundle, not two', async () => {
        await page.evaluate(() => {
          const form = document.querySelector('bundle-add-to-cart form');
          form.requestSubmit();
          form.requestSubmit();
        });
        await until(async () => (await headerCount(page)) === '1', 'the header count to reach 1');
        await stays(() => addRequests(seen).length, 1, 2500, 'add requests');
        eq((await cartJson(page)).item_count, 1, 'real cart item_count');
        eq(await headerCount(page), '1', 'header count');
      });
      await clearCart(page);
      await ctx.close();
    });

    // ---- 5, 6: a refused add leaves the cart as it was (inventory changed here and restored in the finally) --------
    if (!PART || PART === 'b') await section(async () => {
      await setBundleStock(before, { tracked: true, available: 1 });
      const { ctx, page, seen } = await openPage(browser);
      await waitAvailable(page, true);
      await check("live: with one in stock the first add works and the second shows the store's own 422 text, cart unchanged", async () => {
        await page.click('.bundle-contents__button');
        await until(async () => (await headerCount(page)) === '1', 'the first add to show');
        await page.evaluate(() => document.querySelector('bundle-add-to-cart form').requestSubmit()); // the open drawer covers the button, so submit the form as a click would
        await until(async () => (await message(page)).state === 'error', 'the error message');
        const m = await message(page);
        ok(/in your cart|sold out|unavailable|availab/i.test(m.text), `the store's message: ${m.text}`);
        eq(m.role, 'alert', 'role');
        eq(await headerCount(page), '1', 'header count');
        eq((await cartJson(page)).item_count, 1, 'real cart item_count');
        await until(() => sectionRequests(seen).length === 2, 'the quiet redraw after the refused add');
        eq((await message(page)).state, 'error', 'the error is still shown after the redraw');
        eq(await headerCount(page), '1', 'header count after the redraw');
        eq(seen.navigations, [], 'navigations');
        console.log(`      store message at the stock limit: "${m.text}"`);
        await shot(page, 'cart-api-limit-error.png');
      });
      await check('live: a stale page offering a sold-out bundle shows the 422 inline, and the redraw corrects the stale header', async () => {
        await setBundleStock(before, { tracked: true, available: 0 });
        await waitAvailable(page, false);
        await clearCart(page); // the cart behind the page is now empty while the header still says 1, as on a page left open
        await page.evaluate(() => (document.querySelector('.bundle-contents__button').disabled = false)); // the page was rendered before it sold out
        await page.evaluate(() => document.querySelector('bundle-add-to-cart form').requestSubmit()); // the open drawer covers the button, so submit the form as a click would
        await until(async () => addRequests(seen).length === 3 && (await message(page)).state === 'error', 'the sold-out error');
        const m = await message(page);
        console.log(`      store message when sold out: "${m.text}"`);
        ok(/sold out/i.test(m.text), `the store's sold-out message: ${m.text}`);
        eq((await cartJson(page)).item_count, 0, 'real cart item_count (nothing was added)');
        await until(() => sectionRequests(seen).length === 3, 'the quiet redraw after the second refused add');
        await until(async () => (await headerCount(page)) === '0', 'the redraw to correct the stale header');
        eq((await message(page)).state, 'error', 'the error is still shown after the redraw');
        eq(await page.evaluate(() => document.querySelector('cart-drawer').classList.contains('is-empty')), true, 'the drawer is drawn empty');
        await shot(page, 'cart-api-sold-out-error.png');
      });
      await clearCart(page);
      await ctx.close();
    });
    if (!PART || PART === 'b') await setBundleStock(before, { tracked: before.tracked, available: before.available });
    if ((!PART || PART === 'b') && session) await waitAvailable(session.page, true, false); // the restored state (untracked) has reached the storefront before the next page is loaded

    // ---- 7: a multi-line request, on the real endpoint -----------------------------------------
    if (!PART || PART === 'c') await section(async () => {
      const { ctx, page, seen } = await openPage(browser);
      await check('live: a request with a bundle line and an impossible quantity: the store adds what it can with a 422, and the page redraws to match', async () => {
        await page.evaluate(() => {
          const el = document.querySelector('bundle-add-to-cart');
          const fresh = el.cloneNode(true);
          const items = JSON.parse(el.dataset.items);
          items.push({ id: 48398948630749, quantity: 999 }); // Selling Plans Ski Wax, 10 in stock
          fresh.dataset.items = JSON.stringify(items);
          el.replaceWith(fresh);
        });
        await page.click('.bundle-contents__button');
        await until(async () => (await message(page)).state === 'error', 'the error');
        console.log(`      store message for the failed multi-line add: "${(await message(page)).text}"`);
        eq(addRequests(seen).length, 1, 'one request carried both lines');
        // Measured: the store does NOT refuse the whole request. It adds the bundle and as many waxes as are in stock.
        await until(async () => (await headerCount(page)) === '11', 'the header to show what the store did add');
        eq((await cartJson(page)).item_count, 11, 'real cart item_count (the bundle and 10 waxes)');
        eq(await page.evaluate(() => document.querySelector('cart-drawer').classList.contains('active')), false, 'the drawer is not opened by a refused add');
        eq((await message(page)).state, 'error', 'the error is still shown after the redraw');
      });
      await clearCart(page);
      await ctx.close();
    });

    // ---- 8: a slow refresh, with the store's real answer held back by the browser --------------------------------
    if (!PART || PART === 'c') await section(async () => {
      const { ctx, page, seen } = await openPage(browser);
      let held = 0;
      const slowFirst = async (route) => {
        held += 1;
        if (held === 1) await sleep(3000); // the first refresh answers late
        return route.fallback();
      };
      await page.route(SECTIONS_RE, slowFirst);
      await check('live: a slow older refresh does not paint over the newer cart', async () => {
        await page.click('.bundle-contents__button');
        await until(() => sectionRequests(seen).length === 1, 'the first refresh to start');
        await page.evaluate(() => document.querySelector('bundle-add-to-cart form').requestSubmit());
        await until(async () => (await headerCount(page)) === '2', 'the newer cart (2) to show');
        await stays(() => headerCount(page), '2', 3600, 'header count while the late reply arrives');
        eq((await message(page)).state, 'success', 'an aborted refresh is not reported as an error');
        eq((await cartJson(page)).item_count, 2, 'real cart item_count');
      });
      await page.unroute(SECTIONS_RE, slowFirst);
      await clearCart(page);
      await ctx.close();
    });

    // ---- 9: removing the section while its refresh is in flight --------------------------------------------------
    if (!PART || PART === 'c') await section(async () => {
      const { ctx, page, seen } = await openPage(browser);
      const slowAll = async (route) => {
        await sleep(3000);
        return route.fallback();
      };
      await page.route(SECTIONS_RE, slowAll);
      await check('live: removing the section aborts its refresh in flight and its listener, and nothing is painted', async () => {
        await page.click('.bundle-contents__button');
        await until(() => sectionRequests(seen).length === 1, 'the refresh to start');
        await page.evaluate(() => document.querySelector('bundle-add-to-cart').remove());
        eq(await page.evaluate(() => window.__submitListeners), 0, 'submit listeners after removal');
        await until(() => seen.failed.some((u) => u.includes('sections=')), 'the in-flight request to be aborted');
        await stays(() => headerCount(page), '0', 3300, 'header count (a removed section paints nothing)');
        eq(seen.errors, [], 'page errors');
      });
      await page.unroute(SECTIONS_RE, slowAll);
      await clearCart(page);
      await ctx.close();
    });
  } finally {
    if (!PART || PART === 'b') await setBundleStock(before, { tracked: before.tracked, available: before.available });
    const after = await bundleInventory();
    const restored = after.tracked === before.tracked && after.policy === before.policy && after.available === before.available;
    console.log(`bundle variant after:  tracked=${after.tracked} policy=${after.policy} available=${after.available} (${restored ? 'restored' : 'NOT RESTORED'})`);
    if (!restored) results.push(['live: the bundle variant inventory was restored', false, 'not restored']);
    if (edge) await edge.done();
    else if (browser) await browser.close();
  }

  let failed = 0;
  for (const [name, passed, why] of results) {
    if (!passed) failed += 1;
    console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${passed ? '' : '  <- ' + why}`);
  }
  console.log(`${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
