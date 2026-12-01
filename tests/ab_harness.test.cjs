// LIFESPAN: permanent
// Tests for the A/B harness in the theme: assets/ab-test.js, sections/ab-cta-split.liquid and its CSS. The section is the REAL Liquid
// rendered through LiquidJS, the page is a real Chromium, the script is the real file, and the server is the stand-in storefront.
//   node tests/ab_harness.test.cjs
//   LIQUID_DIR=<dir> FUNNEL_ASSET_DIR=<dir> node tests/ab_harness.test.cjs     a mutated copy (tests/ab_mutants.cjs)
// The first group needs no browser: it runs the same file in Node against hash vectors worked out in Python.
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { funnelStore } = require('./render/funnel_pages.cjs');
const AB = require('../assets/ab-test.js');

const ORIGIN = 'https://store.test';
const URL_PAGE = `${ORIGIN}/pages/funnel`;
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
async function until(fn, what, limit = 4000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
}

// ---- ids with a known bucket ----------------------------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seededIds(count, seed) {
  const rand = mulberry32(seed);
  return Array.from({ length: count }, () => Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join(''));
}
// A visitor id that the REAL file puts in variant `want` for this experiment at this split.
function idFor(want, experiment, split, from = 1) {
  const rand = mulberry32(from);
  for (let i = 0; i < 100000; i += 1) {
    const id = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join('');
    if (AB.pick(id, experiment, split) === want) return id;
  }
  throw new Error('no id found');
}

// ---- the page --------------------------------------------------------------------------------------------------------------
async function boot(browser, { kind = 'split', options = {}, visitor, assignments, jsEnabled = true, init, abort, delay, viewport = { width: 1000, height: 800 } } = {}) {
  const store = funnelStore(kind, options);
  if (delay) Object.assign(store.assetDelay, delay);
  const ctx = await browser.newContext({ viewport, javaScriptEnabled: jsEnabled });
  const cookies = [];
  if (visitor) cookies.push({ name: '_tl_vid', value: visitor, url: ORIGIN });
  if (assignments) cookies.push({ name: '_tl_ab', value: assignments, url: ORIGIN });
  if (cookies.length) await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (init) await page.addInitScript(init);
  await page.route(`${ORIGIN}/**`, (route) => {
    if (abort && abort.test(route.request().url())) return route.abort('failed');
    return store.handler(route);
  });
  await page.goto(URL_PAGE, { waitUntil: 'load' });
  return { ctx, page, store, errors };
}
const events = (page) => page.evaluate(() => (window.dataLayer || []).slice());
const variantOf = (page) => page.evaluate(() => (document.querySelector('ab-test') || {}).dataset && document.querySelector('ab-test').dataset.variant);
const visible = (page) =>
  page.evaluate(() => Array.from(document.querySelectorAll('[data-ab-variant]')).filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.dataset.abVariant));
const cookieMap = async (ctx) => Object.fromEntries((await ctx.cookies()).map((c) => [c.name, c]));
const preventNavigation = (page) => page.evaluate(() => document.addEventListener('click', (e) => e.target.closest && e.target.closest('a') && e.preventDefault(), true));

(async () => {
  // ---- Node: the file itself ---------------------------------------------------------------------------------------------
  await check('the hash matches vectors worked out independently in Python (FNV-1a, murmur3 finaliser)', async () => {
    eq(AB.hash32(''), 2872998923, 'empty');
    eq(AB.hash32('a'), 444641715, 'a');
    eq(AB.hash32('cta-copy:0123456789abcdef0123456789abcdef'), 194613813, 'experiment and visitor');
    eq(AB.hash32('exp:visitor1'), 4290793473, 'exp:visitor1');
    eq(AB.bucket('0123456789abcdef0123456789abcdef', 'cta-copy'), 3813, 'bucket');
  });

  const browser = await chromium.launch({ headless: true });

  // ---- bucketing as served to the page -------------------------------------------------------------------------------------
  await check('the served script puts 300 visitors in exactly the variants the reference puts them in, at three splits', async () => {
    const { ctx, page } = await boot(browser);
    const ids = seededIds(300, 11);
    for (const split of [10, 50, 90]) {
      const got = await page.evaluate(([list, s]) => list.map((id) => window.ThemeLabAB.pick(id, 'cta-copy', s)), [ids, split]);
      const want = ids.map((id) => AB.pick(id, 'cta-copy', split));
      eq(got, want, `variants at ${split}`);
    }
    await ctx.close();
  });

  await check('the split holds: 6000 visitors at 30% put 28 to 32 percent in B, and 0 and 100 put none and all', async () => {
    const { ctx, page } = await boot(browser);
    const ids = seededIds(6000, 12);
    const share = await page.evaluate((list) => list.filter((id) => window.ThemeLabAB.pick(id, 'cta-copy', 30) === 'b').length / list.length, ids);
    ok(share > 0.28 && share < 0.32, `B share ${share}`);
    const none = await page.evaluate((list) => list.filter((id) => window.ThemeLabAB.pick(id, 'cta-copy', 0) === 'b').length, ids);
    const all = await page.evaluate((list) => list.filter((id) => window.ThemeLabAB.pick(id, 'cta-copy', 100) === 'b').length, ids);
    eq([none, all], [0, 6000], 'split 0 and 100');
    await ctx.close();
  });

  await check('two experiments place the same visitors independently: at 50 and 50 about a quarter are in B in both', async () => {
    const { ctx, page } = await boot(browser);
    const ids = seededIds(6000, 13);
    const both = await page.evaluate((list) => list.filter((id) => window.ThemeLabAB.pick(id, 'exp-one', 50) === 'b' && window.ThemeLabAB.pick(id, 'exp-two', 50) === 'b').length / list.length, ids);
    ok(both > 0.23 && both < 0.27, `in B in both: ${both}`);
    await ctx.close();
  });

  await check('a split that is not a number puts nobody in B, and one above 100 or below 0 is clamped', async () => {
    const { ctx, page } = await boot(browser);
    const ids = seededIds(500, 14);
    const count = (split) => page.evaluate(([list, s]) => list.filter((id) => window.ThemeLabAB.pick(id, 'cta-copy', s) === 'b').length, [ids, split]);
    eq([await count('abc'), await count(undefined), await count(-20)], [0, 0, 0], 'bad splits');
    eq(await count(250), 500, 'above 100');
    await ctx.close();
  });

  // ---- the visitor, the cookies ---------------------------------------------------------------------------------------------
  await check('a first visit writes a random visitor id and the assignment, first party, a year long, SameSite Lax', async () => {
    const { ctx, page } = await boot(browser);
    await until(async () => (await variantOf(page)) !== undefined, 'a variant');
    const jar = await cookieMap(ctx);
    ok(/^[0-9a-f]{32}$/.test(jar._tl_vid.value), `visitor id ${jar._tl_vid.value}`);
    const days = (jar._tl_vid.expires - Date.now() / 1000) / 86400;
    ok(days > 360 && days < 370, `expires in ${days} days`);
    eq([jar._tl_vid.path, jar._tl_vid.sameSite, jar._tl_vid.secure, jar._tl_vid.domain], ['/', 'Lax', true, 'store.test'], 'attributes');
    eq(jar._tl_ab.value, `cta-copy.${await variantOf(page)}`, 'assignment cookie');
    await ctx.close();
  });

  await check('two new visitors get different ids', async () => {
    const a = await boot(browser);
    const b = await boot(browser);
    const idA = (await cookieMap(a.ctx))._tl_vid.value;
    const idB = (await cookieMap(b.ctx))._tl_vid.value;
    ok(idA !== idB, 'the same id twice');
    await a.ctx.close();
    await b.ctx.close();
  });

  await check('a returning visitor keeps the id and the variant over five reloads (the bucket does not re-roll)', async () => {
    const { ctx, page } = await boot(browser, { options: { settings: { split: 50 } } });
    const id = (await cookieMap(ctx))._tl_vid.value;
    const first = await variantOf(page);
    for (let i = 0; i < 5; i += 1) {
      await page.reload({ waitUntil: 'load' });
      eq([(await cookieMap(ctx))._tl_vid.value, await variantOf(page)], [id, first], `reload ${i + 1}`);
    }
    eq(first, AB.pick(id, 'cta-copy', 50), 'variant is the hash of the id');
    await ctx.close();
  });

  await check('a visitor already placed in B stays in B when the split is later set to 0, and a new visitor at 0 gets A', async () => {
    const id = idFor('b', 'cta-copy', 50);
    const placed = await boot(browser, { visitor: id, assignments: 'cta-copy.b', options: { settings: { split: 0 } } });
    eq(await variantOf(placed.page), 'b', 'placed visitor');
    const fresh = await boot(browser, { visitor: id, options: { settings: { split: 0 } } });
    eq(await variantOf(fresh.page), 'a', 'same id without the stored placement, split 0');
    await placed.ctx.close();
    await fresh.ctx.close();
  });

  await check('a visitor id that is not 32 hex characters is replaced, never used', async () => {
    const { ctx, page } = await boot(browser, { visitor: 'not-a-valid-id' });
    await until(async () => (await variantOf(page)) !== undefined, 'a variant');
    ok(/^[0-9a-f]{32}$/.test((await cookieMap(ctx))._tl_vid.value), 'replaced');
    await ctx.close();
  });

  await check('a browser that keeps no cookie sees the control and is not counted (a new id on every page would poison the numbers)', async () => {
    const { ctx, page } = await boot(browser, {
      init: () => {
        Object.defineProperty(document, 'cookie', { get: () => '', set: () => {} });
      },
    });
    eq(await variantOf(page), 'a', 'variant');
    eq(await events(page), [], 'events');
    await ctx.close();
  });

  // ---- rendering ----------------------------------------------------------------------------------------------------------------
  await check('a visitor in B never has the control on screen, at any frame from the first paint, even with the script slow to arrive', async () => {
    const id = idFor('b', 'cta-copy', 50);
    const { ctx, page } = await boot(browser, {
      visitor: id,
      delay: { 'ab-test.js': 250 },
      init: () => {
        window.__seen = [];
        const sample = () => {
          const shown = Array.from(document.querySelectorAll('[data-ab-variant]'))
            .filter((e) => getComputedStyle(e).display !== 'none')
            .map((e) => e.dataset.abVariant);
          if (document.querySelector('[data-ab-variant]')) window.__seen.push(shown.join(','));
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      },
    });
    await until(async () => (await variantOf(page)) === 'b', 'variant b');
    await page.waitForTimeout(300);
    const seen = await page.evaluate(() => window.__seen);
    ok(seen.length > 0, 'no frame was sampled');
    ok(seen.every((s) => s === 'b'), `frames showed: ${[...new Set(seen)].join(' | ')}`);
    await ctx.close();
  });

  await check('a visitor in A sees A, and only the visible variant is in the accessibility tree (the other is display none)', async () => {
    const id = idFor('a', 'cta-copy', 50);
    const { ctx, page } = await boot(browser, { visitor: id });
    eq(await visible(page), ['a'], 'visible');
    eq(await page.getByRole('heading', { name: 'Find the board that fits how you ride' }).count(), 1, 'control heading in the tree');
    eq(await page.getByRole('heading', { name: 'Not sure which board to buy?' }).count(), 0, 'variant heading not in the tree');
    await ctx.close();
  });

  await check('with the script blocked, the control shows and nothing throws', async () => {
    const { ctx, page, errors } = await boot(browser, { abort: /ab-test\.js/ });
    eq(await visible(page), ['a'], 'visible');
    eq(errors.filter((e) => !/Failed to load/.test(e)), [], 'page errors');
    await ctx.close();
  });

  await check('with JavaScript off, the control shows', async () => {
    const { ctx, page } = await boot(browser, { jsEnabled: false });
    eq(await visible(page), ['a'], 'visible');
    await ctx.close();
  });

  await check('in the theme editor both variants are shown, labelled, and nothing is counted', async () => {
    const { ctx, page } = await boot(browser, { options: { designMode: true } });
    eq(await visible(page), ['a', 'b'], 'visible');
    const tags = await page.locator('.ab-cta__tag').allTextContents();
    eq(tags, ['Variant A (control)', 'Variant B'], 'labels');
    eq(await events(page), [], 'events');
    eq(Object.keys(await cookieMap(ctx)), [], 'cookies written');
    await ctx.close();
  });

  await check('the call to action fits at 390 and 1280 px with no sideways scroll', async () => {
    for (const width of [390, 1280]) {
      const { ctx, page } = await boot(browser, { viewport: { width, height: 800 } });
      const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, box: document.querySelector('.ab-cta__test').getBoundingClientRect().width }));
      ok(m.scroll <= m.client, `overflow at ${width}: ${m.scroll} > ${m.client}`);
      ok(m.box > 0, 'the box has a width');
      await ctx.close();
    }
  });

  // ---- the events ---------------------------------------------------------------------------------------------------------------
  await check('one exposure per page load, shaped for GA4, carrying the variant that is on screen', async () => {
    const id = idFor('b', 'cta-copy', 50);
    const { ctx, page } = await boot(browser, { visitor: id });
    const log = await events(page);
    eq(log, [{ event: 'experiment_exposure', experiment_id: 'cta-copy', variant_id: 'b' }], 'dataLayer');
    eq(await visible(page), ['b'], 'on screen');
    await ctx.close();
  });

  await check('a re-render of the element (the theme editor swaps the node) does not send a second exposure', async () => {
    const { ctx, page } = await boot(browser);
    await page.evaluate(() => {
      const el = document.querySelector('ab-test');
      el.replaceWith(el.cloneNode(true));
    });
    await page.waitForTimeout(50);
    eq((await events(page)).filter((e) => e.event === 'experiment_exposure').length, 1, 'exposures');
    await ctx.close();
  });

  await check('each page load of the same visitor sends its own single exposure with the same variant', async () => {
    const { ctx, page } = await boot(browser);
    const first = (await events(page))[0].variant_id;
    await page.reload({ waitUntil: 'load' });
    const log = await events(page);
    eq(log.length, 1, 'events after reload');
    eq(log[0].variant_id, first, 'variant');
    await ctx.close();
  });

  await check('a click on the call to action is one conversion with the visitor variant, after the exposure, however often it is clicked', async () => {
    const id = idFor('b', 'cta-copy', 50);
    const { ctx, page } = await boot(browser, { visitor: id });
    await preventNavigation(page);
    eq((await events(page)).length, 1, 'only the exposure before any click');
    await page.locator('[data-ab-variant="b"] .button').click();
    await page.locator('[data-ab-variant="b"] .button').click();
    const log = await events(page);
    eq(log, [
      { event: 'experiment_exposure', experiment_id: 'cta-copy', variant_id: 'b' },
      { event: 'experiment_conversion', experiment_id: 'cta-copy', variant_id: 'b', conversion_name: 'click' },
    ], 'dataLayer');
    await ctx.close();
  });

  await check('a click that is not on a call to action button is not a conversion', async () => {
    const { ctx, page } = await boot(browser);
    await page.locator('.ab-cta__heading:visible').click();
    eq((await events(page)).filter((e) => e.event === 'experiment_conversion').length, 0, 'conversions');
    await ctx.close();
  });

  await check('the conversion event named in the section is the one counted, and only once per page', async () => {
    const { ctx, page } = await boot(browser, { options: { settings: { conversion_event: 'quiz:complete' } } });
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('cart:added'));
      document.dispatchEvent(new CustomEvent('quiz:complete'));
      document.dispatchEvent(new CustomEvent('quiz:complete'));
    });
    const conversions = (await events(page)).filter((e) => e.event === 'experiment_conversion');
    eq(conversions.map((c) => c.conversion_name), ['quiz:complete'], 'conversions');
    await ctx.close();
  });

  await check('an add to cart on the page counts as a conversion through the cart:added event the button sends', async () => {
    const id = idFor('b', 'advertorial-cta', 50);
    const { ctx, page } = await boot(browser, {
      kind: 'advertorial',
      visitor: id,
      options: { withSplit: true, splitSettings: { experiment: 'advertorial-cta' } },
    });
    await page.locator('.advertorial__bar .funnel-add__button').click();
    await until(async () => (await events(page)).some((e) => e.event === 'experiment_conversion'), 'the conversion');
    const log = await events(page);
    eq(log.map((e) => `${e.event}:${e.variant_id}:${e.conversion_name || ''}`), ['experiment_exposure:b:', 'experiment_conversion:b:cart:added'], 'dataLayer');
    await ctx.close();
  });

  await check('the experiment name is cleaned to lower case, digits and hyphens', async () => {
    const { ctx, page } = await boot(browser, { options: { settings: { experiment: 'Hero CTA #2' } } });
    const log = await events(page);
    eq(log.map((e) => e.experiment_id), ['hero-cta-2'], 'experiment_id');
    await ctx.close();
  });

  // ---- modes --------------------------------------------------------------------------------------------------------------------
  await check('paused: everyone sees A and nothing is counted, even a visitor who was placed in B', async () => {
    const id = idFor('b', 'cta-copy', 50);
    const { ctx, page } = await boot(browser, { visitor: id, assignments: 'cta-copy.b', options: { settings: { mode: 'control_only' } } });
    eq([await variantOf(page), await visible(page), await events(page)], ['a', ['a'], []], 'paused');
    await ctx.close();
  });

  await check('winner shipped: everyone sees B and nothing is counted', async () => {
    const id = idFor('a', 'cta-copy', 50);
    const { ctx, page } = await boot(browser, { visitor: id, options: { settings: { mode: 'variant_only' } } });
    eq([await variantOf(page), await visible(page), await events(page)], ['b', ['b'], []], 'shipped');
    await ctx.close();
  });

  await check('a split in the section that is not a number leaves everyone in the control', async () => {
    const id = idFor('b', 'cta-copy', 50);
    const { ctx, page } = await boot(browser, { visitor: id, options: { settings: { split: 'abc' } } });
    eq(await variantOf(page), 'a', 'variant');
    await ctx.close();
  });

  await check('the markup the section prints: experiment, split, mode, conversion event, both variants, the control first', async () => {
    const { ctx, page } = await boot(browser, { options: { settings: { split: 35 } } });
    const a = await page.evaluate(() => {
      const el = document.querySelector('ab-test');
      return { ...el.dataset, variants: Array.from(el.querySelectorAll('[data-ab-variant]')).map((v) => v.dataset.abVariant) };
    });
    eq([a.experiment, a.split, a.mode, a.conversionEvent, a.variants], ['cta-copy', '35', 'running', 'cart:added', ['a', 'b']], 'attributes');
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
