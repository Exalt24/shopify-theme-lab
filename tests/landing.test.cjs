// LIFESPAN: permanent
// Tests for the single product landing section (sections/landing-product.liquid, assets/landing-product.js, assets/section-landing-product.css
// and the add to cart element it reuses). The Liquid is the real Liquid run through LiquidJS, the page is a real Chromium, the scripts and CSS
// are the real files, and the server is the stand-in storefront (tests/render/store_stand_in.cjs).
//   node tests/landing.test.cjs
//   LIQUID_DIR=<dir> FUNNEL_ASSET_DIR=<dir> BUNDLE_CART_JS=<file> node tests/landing.test.cjs     a mutated copy (tests/landing_mutants.cjs)
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { landingStore, makeProduct } = require('./render/landing_page.cjs');

const ORIGIN = 'https://store.test';
const results = [];
async function check(name, fn) {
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

async function boot(browser, options = {}, { viewport = { width: 390, height: 800 }, jsEnabled = true, path = '/pages/landing', init = null } = {}) {
  const store = landingStore(options);
  const ctx = await browser.newContext({ viewport, javaScriptEnabled: jsEnabled });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(`${ORIGIN}/**`, store.handler);
  await page.goto(`${ORIGIN}${path}`, { waitUntil: 'load' });
  return { ctx, page, store, errors };
}
const text = (page, selector) => page.locator(selector).first().evaluate((e) => e.textContent.replace(/\s+/g, ' ').trim());
const texts = (page, selector) => page.locator(selector).allTextContents().then((list) => list.map((t) => t.replace(/\s+/g, ' ').trim()));
const adds = (store) => store.log.filter((e) => e.path === '/cart/add.js' && e.method === 'POST');
const bubble = (page) => page.evaluate(() => (document.querySelector('#cart-icon-bubble .cart-count-bubble [aria-hidden]') || {}).textContent || '0');
const stickyShown = (page) => page.locator('[data-sticky]').evaluate((e) => !e.hidden && getComputedStyle(e).display !== 'none');
const pick = (page, title) => page.locator('.landing__pack', { hasText: title }).locator('input').check({ force: true });

(async () => {
  const browser = await chromium.launch({ headless: true });

  // ---- the markup, read from the page ---------------------------------------------------------------------------------------
  await check('markup: one h1 carrying the product title, one pack per variant with its own price, the first available pack ticked', async () => {
    const { ctx, page, errors } = await boot(browser);
    eq(await texts(page, 'h1'), ['Mint Focus Gum'], 'h1');
    eq(await texts(page, '.landing__pack-title'), ['1 pack', '2 packs', '4 packs'], 'pack titles');
    eq(await texts(page, '.landing__pack-price'), ['$25.00', '$45.00', '$80.00'], 'pack prices');
    eq(await page.locator('.landing__pack input').evaluateAll((els) => els.map((e) => [e.type, e.name, e.value, e.checked])), [['radio', 'id', '8101', true], ['radio', 'id', '8102', false], ['radio', 'id', '8104', false]], 'radios');
    eq(await text(page, '.landing__legend'), 'Choose your pack', 'legend');
    eq(await page.locator('fieldset .landing__legend').count(), 1, 'the legend sits in the fieldset');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('markup: the saving is worked out from the unit price of the 1 pack and floored, and shown only when it is real', async () => {
    const { ctx, page } = await boot(browser);
    eq(await texts(page, '.landing__pack-each'), ['$22.50 each', '$20.00 each'], 'price each');
    eq(await texts(page, '.landing__pack-save'), ['Save 10%', 'Save 20%'], 'saving');
    await ctx.close();
    // A 2 pack that costs more than two singles shows no saving; a pack whose title carries no number shows none either; 3 for 62.50 floors 16.67 to 16.
    const odd = landingStore({
      productOverrides: {
        variants: [
          { id: 1, title: '1 pack', option1: '1 pack', price: 2500, available: true },
          { id: 2, title: '2 packs', option1: '2 packs', price: 5200, available: true },
          { id: 3, title: 'Trial', option1: 'Trial', price: 900, available: true },
          { id: 4, title: '3 packs', option1: '3 packs', price: 6250, available: true },
          { id: 5, title: '5 packs', option1: '5 packs', price: 12499, available: true },
        ],
      },
    }).html();
    ok(!/Save \d+% .*\$26\.00 each/.test(odd.replace(/\s+/g, ' ')), 'no saving printed for a dearer 2 pack');
    eq((odd.match(/landing__pack-save">([^<]*)</g) || []).map((s) => s.replace(/.*">/, '').replace('<', '')), ['Save 16%'], 'only the 3 pack saves, floored from 16.67');
    eq((odd.match(/landing__pack-each">([^<]*)</g) || []).length, 3, 'the trial pack has no price each');
    ok(!odd.includes('Save 0%'), 'a saving that rounds down to nothing is not printed as 0 percent');
  });

  await check('markup: a compare at price equal to the price is no sale, on the ticked pack and on a pack chosen later', async () => {
    const { ctx, page } = await boot(browser, { productOverrides: { variants: [{ id: 1, title: '1 pack', option1: '1 pack', price: 2000, compare_at_price: 2000, available: true }, { id: 2, title: '2 packs', option1: '2 packs', price: 3800, compare_at_price: 3800, available: true }] } });
    eq(await page.locator('[data-compare]').evaluate((e) => [e.hidden, e.textContent.trim()]), [true, ''], 'ticked pack');
    await pick(page, '2 packs');
    eq(await page.locator('[data-compare]').evaluate((e) => [e.hidden, e.textContent.trim()]), [true, ''], 'chosen pack');
    await ctx.close();
  });

  await check('markup: a sold out pack is disabled and says so, and the ticked pack is the first one that can be bought', async () => {
    const { ctx, page } = await boot(browser, {
      productOverrides: {
        variants: [
          { id: 8101, title: '1 pack', option1: '1 pack', price: 2500, available: false },
          { id: 8102, title: '2 packs', option1: '2 packs', price: 4500, available: true },
          { id: 8104, title: '4 packs', option1: '4 packs', price: 8000, available: true },
        ],
      },
    });
    eq(await page.locator('.landing__pack input').evaluateAll((els) => els.map((e) => [e.disabled, e.checked])), [[true, false], [false, true], [false, false]], 'disabled and checked');
    eq(await texts(page, '.landing__pack-out'), ['Sold out'], 'sold out text');
    eq(await text(page, '[data-price]'), '$45.00', 'price of the ticked pack');
    await ctx.close();
    // The printed page, before any script runs: the add line points at the ticked pack, not at the first variant.
    const printed = landingStore({ productOverrides: { variants: [{ id: 8101, title: '1 pack', option1: '1 pack', price: 2500, available: false }, { id: 8102, title: '2 packs', option1: '2 packs', price: 4500, available: true }] } }).html();
    eq((printed.match(/data-items="[^"]*&#34;id&#34;: (\d+)/g) || []).map((s) => s.replace(/.*: /, '')), ['8102', '8102'], 'the printed add lines (main and sticky)');
  });

  await check('markup: no id appears twice on the page, so the two add forms and the section can be told apart', async () => {
    const { ctx, page } = await boot(browser);
    const dupes = await page.evaluate(() => {
      const seen = {};
      // getAttribute, not .id: on a form, .id answers the input named id inside it.
      for (const e of document.querySelectorAll('[id]')) seen[e.getAttribute('id')] = (seen[e.getAttribute('id')] || 0) + 1;
      return Object.keys(seen).filter((k) => seen[k] > 1);
    });
    eq(dupes, [], 'duplicate ids');
    await ctx.close();
  });

  await check('markup: a compare at price equal to the price is hidden in the printed page too, before any script runs', async () => {
    const { ctx, page } = await boot(browser, { productOverrides: { variants: [{ id: 1, title: '1 pack', option1: '1 pack', price: 2000, compare_at_price: 2000, available: true }, { id: 2, title: '2 packs', option1: '2 packs', price: 3800, available: true }] } }, { jsEnabled: false });
    eq(await page.locator('[data-compare]').evaluate((e) => [e.hidden, e.textContent.trim()]), [true, ''], 'printed compare');
    await ctx.close();
  });

  await check('markup: a product with one variant has no picker and posts that variant', async () => {
    const { ctx, page } = await boot(browser, { productOverrides: { variants: [{ id: 9001, title: 'Default Title', option1: 'Default Title', price: 1900, available: true }] } });
    eq(await page.locator('.landing__packs').count(), 0, 'no picker');
    eq(await page.locator('.landing__form input[name="id"]').evaluateAll((els) => els.map((e) => [e.type, e.value])), [['hidden', '9001']], 'hidden id');
    await ctx.close();
  });

  await check('markup: the compare at price shows only on a pack that has one, struck through and with the real figure', async () => {
    const { ctx, page } = await boot(browser, { productOverrides: { variants: [{ id: 1, title: '1 pack', option1: '1 pack', price: 2000, compare_at_price: 2500, available: true }, { id: 2, title: '2 packs', option1: '2 packs', price: 3800, available: true }] } });
    eq(await text(page, '[data-compare]'), '$25.00', 'compare text');
    eq(await page.locator('[data-compare]').evaluate((e) => [e.hidden, getComputedStyle(e).display !== 'none', getComputedStyle(e).textDecorationLine]), [false, true, 'line-through'], 'visible and struck');
    await ctx.close();
    const { ctx: ctx2, page: page2 } = await boot(browser);
    eq(await page2.locator('[data-compare]').evaluate((e) => [e.hidden, getComputedStyle(e).display]), [true, 'none'], 'no compare on the 1 pack');
    await ctx2.close();
  });

  await check('markup: the guarantee shows only when it has text; the FAQ is real details elements with the answers in them', async () => {
    const { ctx, page } = await boot(browser);
    eq(await texts(page, '.landing__guarantee'), ['Our guarantee Not happy within 30 days? Send it back for a refund.'], 'guarantee');
    eq(await texts(page, '.landing__faq-item summary'), ['How long does one pack last?', 'Can I return it?'], 'questions');
    eq(await page.locator('details.landing__faq-item').evaluateAll((els) => els.map((e) => e.open)), [false, false], 'closed at first');
    await page.locator('summary', { hasText: 'Can I return it?' }).click();
    eq(await page.locator('details.landing__faq-item').evaluateAll((els) => els.map((e) => e.open)), [false, true], 'one opens');
    ok(await page.locator('details[open] .rte strong').isVisible(), 'the rich answer is shown');
    await ctx.close();
    const { ctx: c2, page: p2 } = await boot(browser, { settings: { guarantee_text: '' }, blocks: [] });
    eq(await p2.locator('.landing__guarantee, .landing__faq, .landing__benefits').count(), 0, 'nothing printed without text or blocks');
    eq(await p2.locator('script[type="application/ld+json"]').count(), 0, 'no FAQ markup without questions');
    await c2.close();
  });

  await check('markup: the FAQ structured data parses, matches the printed questions and cannot be closed early by a question', async () => {
    const { ctx, page } = await boot(browser, {
      blocks: [
        { type: 'faq', settings: { question: 'Is it "sticky"? </script><b>x</b>', answer: '<p>Yes, <em>very</em>.</p>' } },
        { type: 'faq', settings: { question: 'Second', answer: '<p>Two.</p>' } },
      ],
    });
    const data = await page.locator('script[type="application/ld+json"]').evaluate((e) => JSON.parse(e.textContent));
    eq(data['@type'], 'FAQPage', 'type');
    eq(data.mainEntity.map((q) => [q['@type'], q.acceptedAnswer.text]), [['Question', 'Yes, very.'], ['Question', 'Two.']], 'answers have no tags');
    ok(data.mainEntity[0].name.startsWith('Is it "sticky"?'), 'the question text is kept');
    eq(await page.locator('.landing__faq').count(), 1, 'the page after the script is intact');
    await ctx.close();
  });

  await check('markup: text from the settings and the product is escaped, never written as HTML', async () => {
    const { ctx, page } = await boot(browser, {
      settings: { headline: '<img src=x onerror="window.__x=1"> Gum', subheadline: '<b>bold</b>', guarantee_heading: '<i>g</i>', guarantee_text: '<em>promise</em>' },
      productOverrides: { variants: [{ id: 1, title: '1 <u>pack</u>', option1: '1 pack', price: 2500, available: true }, { id: 2, title: '2 packs', option1: '2 packs', price: 4500, available: true }] },
      blocks: [{ type: 'benefit', settings: { title: '<s>b</s>', text: '<s>t</s>' } }],
    });
    eq(await page.locator('h1 img, .landing__subtitle b, .landing__benefit s, .landing__guarantee-title i, .landing__guarantee em, .landing__pack-title u').count(), 0, 'no markup from text');
    eq(await page.evaluate(() => window.__x), undefined, 'no handler ran');
    eq(await text(page, 'h1'), '<img src=x onerror="window.__x=1"> Gum', 'headline kept as text');
    await ctx.close();
  });

  await check('markup: the hero picture is the one image that loads first, the rest load lazily, the headline setting beats the title', async () => {
    const { ctx, page } = await boot(browser, { settings: { headline: 'Focus that lasts' } });
    eq(await page.locator('.landing__hero').evaluate((e) => [e.getAttribute('loading'), e.getAttribute('fetchpriority')]), ['eager', 'high'], 'hero');
    eq(await page.locator('.landing__thumbs img').evaluateAll((els) => els.map((e) => e.getAttribute('loading'))), ['lazy', 'lazy', 'lazy'], 'thumbs');
    eq(await text(page, 'h1'), 'Focus that lasts', 'headline');
    await ctx.close();
  });

  // ---- choosing a pack -------------------------------------------------------------------------------------------------------
  await check('picker: choosing a pack redraws the price, the compare at price and the sticky bar, and puts ?variant= in the address', async () => {
    const { ctx, page } = await boot(browser);
    await pick(page, '2 packs');
    eq(await text(page, '[data-price]'), '$45.00', 'price');
    eq(await text(page, '[data-compare]'), '$50.00', 'compare');
    eq(await page.locator('[data-compare]').evaluate((e) => e.hidden), false, 'compare shown');
    eq([await text(page, '[data-sticky-pack]'), await text(page, '[data-sticky-price]')], ['2 packs', '$45.00'], 'sticky');
    eq(await page.locator('[data-sticky-id]').evaluate((e) => e.value), '8102', 'sticky id');
    eq(new URL(page.url()).searchParams.get('variant'), '8102', 'address');
    await pick(page, '1 pack');
    eq(await text(page, '[data-price]'), '$25.00', 'price back');
    eq(await page.locator('[data-compare]').evaluate((e) => e.hidden), true, 'compare hidden again');
    eq(await page.locator('.landing__pack input').evaluateAll((els) => els.filter((e) => e.checked).length), 1, 'one ticked');
    await ctx.close();
  });

  await check('picker: the arrow keys move between the packs and the page follows, so the picker works without a mouse', async () => {
    const { ctx, page } = await boot(browser);
    await page.locator('.landing__pack input').first().focus();
    await page.keyboard.press('ArrowDown');
    eq(await text(page, '[data-price]'), '$45.00', 'price after one arrow');
    eq(await page.evaluate(() => document.activeElement.value), '8102', 'focus moved with the choice');
    await ctx.close();
  });

  await check('picker: a ticked pack the browser restored is painted on load, so the price never disagrees with the choice', async () => {
    const { ctx, page } = await boot(browser);
    // What a browser does after a reload: it ticks the radio again without a change event, so the printed price is the old one.
    await page.evaluate(() => {
      const el = document.querySelector('landing-product');
      el.remove();
      el.querySelector('input[value="8104"]').checked = true;
      document.querySelector('main').appendChild(el);
    });
    eq(await text(page, '[data-price]'), '$80.00', 'price after the element came back');
    eq(await page.locator('[data-sticky-id]').evaluate((e) => e.value), '8104', 'sticky id');
    await ctx.close();
  });

  await check('picker: when the element leaves the page it stops watching: its change listener and its observer are removed', async () => {
    const init = () => {
      window.__w = { observersMade: 0, observersStopped: 0, added: 0, removed: 0 };
      const Real = window.IntersectionObserver;
      window.IntersectionObserver = class extends Real {
        constructor(...args) {
          super(...args);
          window.__w.observersMade += 1;
        }
        disconnect() {
          window.__w.observersStopped += 1;
          return super.disconnect();
        }
      };
      const add = EventTarget.prototype.addEventListener;
      const remove = EventTarget.prototype.removeEventListener;
      EventTarget.prototype.addEventListener = function (type, ...rest) {
        if (type === 'change' && this.tagName === 'LANDING-PRODUCT') window.__w.added += 1;
        return add.call(this, type, ...rest);
      };
      EventTarget.prototype.removeEventListener = function (type, ...rest) {
        if (type === 'change' && this.tagName === 'LANDING-PRODUCT') window.__w.removed += 1;
        return remove.call(this, type, ...rest);
      };
    };
    const { ctx, page } = await boot(browser, {}, { init });
    eq(await page.evaluate(() => [window.__w.observersMade, window.__w.added]), [1, 1], 'started once');
    await page.evaluate(() => document.querySelector('landing-product').remove());
    eq(await page.evaluate(() => [window.__w.observersStopped, window.__w.removed]), [1, 1], 'stopped once');
    await ctx.close();
  });

  // ---- adding to the cart ----------------------------------------------------------------------------------------------------
  await check('cart: the main button adds the chosen pack with the landing line property, the header count and the drawer follow, no reload', async () => {
    const { ctx, page, store } = await boot(browser);
    await page.evaluate(() => (window.__same = 'yes'));
    await pick(page, '2 packs');
    await page.locator('[data-buy-button]').click();
    await until(async () => (await bubble(page)) === '1', 'the header count');
    const a = adds(store);
    eq(a.length, 1, 'one add request');
    eq(JSON.parse(a[0].body), { items: [{ id: 8102, quantity: 1, properties: { _funnel: 'landing' } }] }, 'body');
    eq(await page.evaluate(() => window.__same), 'yes', 'same document');
    eq(await text(page, '.landing__adder [data-message]'), 'Added to your cart.', 'message');
    eq(await page.evaluate(() => window.__opened), 1, 'drawer opened');
    eq(store.lines.map((l) => [l.id, l.quantity]), [[8102, 1]], 'server cart');
    await ctx.close();
  });

  await check('cart: the first pack is added as printed when nothing was chosen', async () => {
    const { ctx, page, store } = await boot(browser);
    await page.locator('[data-buy-button]').click();
    await until(async () => adds(store).length === 1, 'the add');
    eq(JSON.parse(adds(store)[0].body).items[0].id, 8101, 'variant');
    await ctx.close();
  });

  await check('cart: the sticky button adds the pack chosen in the picker, and the pack chosen after a first add is the one added next', async () => {
    const { ctx, page, store } = await boot(browser);
    await pick(page, '4 packs');
    await page.locator('#after').scrollIntoViewIfNeeded();
    await until(() => stickyShown(page), 'the sticky bar');
    await page.locator('.landing__sticky-button').click();
    await until(async () => adds(store).length === 1, 'the first add');
    eq(JSON.parse(adds(store)[0].body).items.map((i) => [i.id, i.properties._funnel]), [[8104, 'landing']], 'sticky add');
    await pick(page, '2 packs');
    await page.locator('#after').scrollIntoViewIfNeeded();
    await until(() => stickyShown(page), 'the sticky bar again');
    await page.locator('.landing__sticky-button').click();
    await until(async () => adds(store).length === 2, 'the second add');
    eq(JSON.parse(adds(store)[1].body).items[0].id, 8102, 'second add');
    eq(store.lines.map((l) => [l.id, l.quantity]), [[8104, 1], [8102, 1]], 'server cart');
    await ctx.close();
  });

  await check('cart: a refused add (stock gone) is told next to the button in words and nothing is added', async () => {
    const { ctx, page, store } = await boot(browser, { store: { bundleStock: 5 } });
    store.variants[8102].stock = 0;
    await pick(page, '2 packs');
    await page.locator('[data-buy-button]').click();
    await until(async () => (await page.locator('.landing__adder [data-message]').isVisible()), 'the message');
    ok(/sold out|all .* in the cart|could not/i.test(await text(page, '.landing__adder [data-message]')), 'the refusal is in words');
    eq(await page.locator('.landing__adder [data-message]').getAttribute('role'), 'alert', 'announced as an alert');
    eq(store.count(), 0, 'cart empty');
    await ctx.close();
  });

  await check('cart: a product that is sold out in every pack has a disabled button that says so, on the main and the sticky bar', async () => {
    const { ctx, page } = await boot(browser, { productOverrides: { variants: [{ id: 1, title: '1 pack', option1: '1 pack', price: 2500, available: false }, { id: 2, title: '2 packs', option1: '2 packs', price: 4500, available: false }] } });
    eq(await page.locator('[data-buy-button]').evaluate((e) => [e.disabled, e.textContent.trim()]), [true, 'Sold out'], 'main');
    eq(await page.locator('.landing__sticky-button').evaluate((e) => [e.disabled, e.textContent.trim()]), [true, 'Sold out'], 'sticky');
    await ctx.close();
  });

  // ---- the sticky bar -------------------------------------------------------------------------------------------------------
  await check('sticky: hidden while the main buy box is on screen, shown once it is scrolled away, hidden again on the way back', async () => {
    const { ctx, page } = await boot(browser, {}, { viewport: { width: 390, height: 1400 } });
    eq(await stickyShown(page), false, 'hidden at the top');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await until(() => stickyShown(page), 'sticky shown at the bottom');
    const box = await page.locator('[data-sticky]').boundingBox();
    ok(Math.abs(box.y + box.height - 1400) <= 1, `the bar sits on the bottom edge (${box.y + box.height})`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await until(async () => !(await stickyShown(page)), 'sticky hidden again');
    await ctx.close();
  });

  await check('sticky: on a phone where the add to cart button starts below the fold, the bar is up at once and goes when the button is reached', async () => {
    const { ctx, page } = await boot(browser, {}, { viewport: { width: 390, height: 500 } });
    await until(() => stickyShown(page), 'sticky at the top');
    await page.locator('[data-buy-button]').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await until(async () => !(await stickyShown(page)), 'sticky hidden beside the button');
    await ctx.close();
  });

  await check('sticky: the setting off prints no bar, and the bar shows the product name and the chosen pack with a touch sized button', async () => {
    const { ctx, page } = await boot(browser);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await until(() => stickyShown(page), 'sticky');
    eq(await text(page, '.landing__sticky-name'), 'Mint Focus Gum', 'name');
    eq(await text(page, '.landing__sticky-detail'), '1 pack, $25.00', 'detail');
    const h = (await page.locator('.landing__sticky-button').boundingBox()).height;
    ok(h >= 44, `button ${h}px tall`);
    await ctx.close();
    const { ctx: c2, page: p2 } = await boot(browser, { settings: { show_sticky: false } });
    eq(await p2.locator('[data-sticky]').count(), 0, 'no bar');
    await c2.close();
  });

  await check('sticky: the editor swapping the section (remove, add the same markup again) leaves one working observer and no double add', async () => {
    const { ctx, page, store } = await boot(browser, {}, { viewport: { width: 390, height: 1400 } });
    await page.evaluate(() => {
      const el = document.querySelector('landing-product');
      const html = el.outerHTML;
      el.remove();
      document.querySelector('main').insertAdjacentHTML('afterbegin', html);
    });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await until(() => stickyShown(page), 'sticky after the swap');
    await page.locator('.landing__sticky-button').click();
    await until(async () => adds(store).length >= 1, 'an add');
    await new Promise((r) => setTimeout(r, 150));
    eq(adds(store).length, 1, 'exactly one add');
    await ctx.close();
  });

  // ---- no JavaScript, layout -------------------------------------------------------------------------------------------------
  await check('no JavaScript: the bar stays hidden, and the main form posts the pack that is ticked to /cart/add', async () => {
    const { ctx, page, store } = await boot(browser, {}, { jsEnabled: false });
    eq(await stickyShown(page), false, 'bar hidden');
    await pick(page, '4 packs');
    await page.locator('[data-buy-button]').click();
    await until(async () => store.log.some((e) => e.path === '/cart/add' && e.method === 'POST'), 'the form post');
    const post = store.log.find((e) => e.path === '/cart/add' && e.method === 'POST');
    const field = (name) => (new RegExp(`name="${name.replace(/[[\]]/g, (c) => `\\${c}`)}"\\r?\\n\\r?\\n([^\\r\\n]*)`).exec(post.body) || [])[1];
    eq(field('id'), '8104', 'the ticked variant');
    eq(field('properties[_funnel]'), 'landing', 'the line carries where it was sold');
    await ctx.close();
  });

  await check('layout: one column at 390px and two at 1280px, no sideways scroll, every pack and the button as tall as a touch target', async () => {
    for (const [width, columns] of [[390, 1], [1280, 2]]) {
      const { ctx, page } = await boot(browser, {}, { viewport: { width, height: 900 } });
      const m = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      ok(m.scroll <= m.client, `overflow at ${width}: ${m.scroll} > ${m.client}`);
      eq(await page.locator('.landing__top').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length), columns, `columns at ${width}`);
      for (const box of await page.locator('.landing__pack-box').all()) ok((await box.boundingBox()).height >= 44, 'a pack is shorter than a touch target');
      ok((await page.locator('[data-buy-button]').boundingBox()).height >= 44, 'button height');
      await ctx.close();
    }
  });

  await check('layout: the ticked pack is drawn differently from the others by more than colour (a thicker border), and a keyboard focus ring shows', async () => {
    const { ctx, page } = await boot(browser);
    const widths = await page.locator('.landing__pack-box').evaluateAll((els) => els.map((e) => getComputedStyle(e).borderTopWidth));
    eq(widths, ['2px', '1px', '1px'], 'border widths');
    await page.keyboard.press('Tab');
    let focused = false;
    for (let i = 0; i < 12 && !focused; i += 1) {
      focused = await page.evaluate(() => document.activeElement && document.activeElement.matches && document.activeElement.matches('.landing__pack-input'));
      if (!focused) await page.keyboard.press('Tab');
    }
    ok(focused, 'the picker can be reached with Tab');
    ok((await page.locator('.landing__pack-input:focus-visible + .landing__pack-box').evaluate((e) => getComputedStyle(e).outlineStyle)) !== 'none', 'a focus ring is drawn');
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
void makeProduct;
