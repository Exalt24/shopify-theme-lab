// Store operation pieces, no browser: the FAQ (metaobjects) and subscribe sections and the tracking snippet rendered from the real
// files through LiquidJS (tests/render/shopify_liquid.cjs), and assets/store-events.js and pixels/checkout-completed.js run in a
// sandbox with a fake page. Not Shopify's renderer; the store read back is tests/live_store_ops_readback.cjs.
//   node tests/store_ops.test.cjs        STORE_OPS_ROOT=<dir> runs the same checks against a mutated copy of the files
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeEngine, renderSection } = require('./render/shopify_liquid.cjs');

const ROOT = process.env.STORE_OPS_ROOT || path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const engine = makeEngine();
engine.options.root = [ROOT];
// Shopify's json filter writes "/" as "\/", which is what keeps a "</script>" inside a title from closing the tag.
engine.registerFilter('json', (v) => JSON.stringify(v === undefined ? null : v).replace(/\//g, '\\/'));

let failed = 0;
let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${String(e.message).split('\n')[0]}`);
  }
}

// ---- FAQ from metaobjects ----
const entry = (handle, position, question, answer) => ({
  system: { handle }, position: { value: position }, question: { value: question }, answer: { value: answer },
});
const faq = (entries) =>
  renderSection(engine, 'faq-metaobjects.liquid', { objects: { shop: { metaobjects: { faq_item: { values: entries } } } } });
const handles = (h) => [...h.matchAll(/<details class="faq-mo__item" data-handle="([^"]+)"/g)].map((x) => x[1]);
const ld = (h) => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(h)[1]);

check('FAQ entries print in position order, whatever order the store returns them in', () => {
  const h = faq([entry('c', 3, 'Q3', 'A3'), entry('a', 1, 'Q1', 'A1'), entry('b', 2, 'Q2', 'A2')]);
  assert.deepStrictEqual(handles(h), ['a', 'b', 'c']);
});
check('an entry with no position, or one past 50, still prints, after the placed ones', () => {
  const h = faq([entry('none', undefined, 'Q', 'A'), entry('far', 90, 'Q', 'A'), entry('first', 1, 'Q', 'A')]);
  assert.deepStrictEqual(handles(h), ['first', 'none', 'far']);
});
check('position 50 is a placed position and prints once', () => {
  assert.deepStrictEqual(handles(faq([entry('x', 50, 'Q', 'A'), entry('y', 1, 'Q', 'A')])), ['y', 'x']);
});
check('an entry missing its question or its answer is skipped in the list and in the structured data', () => {
  const h = faq([entry('ok', 1, 'Q', 'A'), entry('noa', 2, 'Q', '  '), entry('noq', 3, '', 'A')]);
  assert.deepStrictEqual(handles(h), ['ok']);
  assert.strictEqual(ld(h).mainEntity.length, 1);
});
check('text is escaped on the page, line breaks become <br>, and the JSON-LD parses with the raw text', () => {
  const h = faq([entry('x', 1, 'Is 5 < 6 & "so"?', 'Line one\nLine </script> two')]);
  assert.ok(h.includes('Is 5 &lt; 6 &amp;'), 'question escaped');
  assert.ok(/Line one<br \/>\s*Line &lt;\/script&gt; two/.test(h), 'answer escaped with a break');
  assert.strictEqual(ld(h).mainEntity[0].name, 'Is 5 < 6 & "so"?');
  assert.strictEqual(ld(h).mainEntity[0].acceptedAnswer.text, 'Line one\nLine </script> two');
});
check('two entries make valid JSON-LD with a comma between them', () => {
  assert.strictEqual(ld(faq([entry('a', 1, 'Q1', 'A1'), entry('b', 2, 'Q2', 'A2')])).mainEntity.length, 2);
});
check('with no usable entry the section prints no heading and no structured data', () => {
  const h = faq([entry('x', 1, '', '')]);
  assert.ok(!h.includes('faq-mo__heading') && !h.includes('ld+json'));
});

// ---- subscribe and save ----
const allocation = (id, name, price, compare = price) => ({ selling_plan: { id, name }, price, compare_at_price: compare });
const sub = ({ allocations, requires = false, available = true } = {}) => {
  const variant = { id: 111, price: 2495, available, selling_plan_allocations: allocations };
  return renderSection(engine, 'subscribe-and-save.liquid', {
    objects: { product: { title: 'Ski Wax', requires_selling_plan: requires, selected_or_first_available_variant: variant } },
  });
};
const radios = (h) => [...h.matchAll(/name="selling_plan" value="(\d*)"( checked)?/g)].map((x) => [x[1], Boolean(x[2])]);

check('one time is first and checked, and each plan posts its own selling_plan id', () => {
  const h = sub({ allocations: [allocation(9, 'Every month', 2245, 2495), allocation(10, 'Every three months', 2370, 2495)] });
  assert.deepStrictEqual(radios(h), [['', true], ['9', false], ['10', false]]);
  assert.ok(h.includes('name="id" value="111"'), 'variant id posted');
});
check('a plan price is shown with the one time price struck through only when the plan is cheaper', () => {
  const h = sub({ allocations: [allocation(9, 'Every month', 2245, 2495), allocation(10, 'Same price', 2495, 2495)] });
  assert.strictEqual((h.match(/subscribe__was/g) || []).length, 1);
  assert.ok(h.includes('$22.45') && h.includes('<s class="subscribe__was">$24.95</s>'));
});
check('a subscription only product offers no one time purchase and checks the first plan alone', () => {
  const h = sub({ requires: true, allocations: [allocation(9, 'Monthly', 2245), allocation(10, 'Quarterly', 2370)] });
  assert.deepStrictEqual(radios(h), [['9', true], ['10', false]]);
});
check('a sold out variant disables the button and says so', () => {
  const h = sub({ available: false, allocations: [allocation(9, 'Monthly', 2245)] });
  assert.ok(/<button[^>]*disabled[^>]*>\s*Sold out/.test(h));
  assert.ok(!/<button[^>]*disabled/.test(sub({ allocations: [allocation(9, 'Monthly', 2245)] })), 'an available one is enabled');
});
check('a product with no selling plan renders nothing', () => {
  assert.ok(!sub({ allocations: [] }).includes('subscribe__form'));
});

// ---- tracking snippet ----
const snippet = (vars) => engine.parseAndRenderSync(read('snippets/tracking-tags.liquid'), { cart: { currency: { iso_code: 'AUD' } }, ...vars });
const configOf = (h) => JSON.parse(/id="store-events-config">([\s\S]*?)<\/script>/.exec(h)[1]);
const product = { id: 7, title: 'Wax </script> "Pro"', selected_or_first_available_variant: { id: 72 }, variants: [{ id: 71, title: 'Small', price: 1000 }, { id: 72, title: 'Large', price: 1850 }] };

check('the config carries the ids, the store currency and every variant, and a title cannot close the script tag', () => {
  const h = snippet({ gtm_id: 'GTM-ABC123', meta_pixel_id: 123456789, product });
  const c = configOf(h);
  assert.strictEqual(c.gtmId, 'GTM-ABC123');
  assert.strictEqual(c.metaPixelId, '123456789');
  assert.strictEqual(c.currency, 'AUD');
  assert.deepStrictEqual(c.product.variants.map((v) => [v.id, v.cents]), [[71, 1000], [72, 1850]]);
  assert.strictEqual(c.product.title, product.title);
});
check('off a product page the config says product null and blank ids are blank strings', () => {
  const c = configOf(snippet({}));
  assert.deepStrictEqual([c.product, c.gtmId, c.metaPixelId], [null, '', '']);
});

// ---- store-events.js ----
function page(config, { insideBundle = false } = {}) {
  const listeners = {};
  const scripts = [];
  const window = {};
  const document = {
    getElementById: () => ({ textContent: JSON.stringify(config) }),
    createElement: () => ({}),
    head: { appendChild: (s) => scripts.push(s.src) },
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  const context = { window, document };
  vm.createContext(context);
  vm.runInContext(read('assets/store-events.js'), context);
  const form = (action, fields) => ({
    getAttribute: () => action,
    closest: () => (insideBundle ? {} : null),
    querySelector: (sel) => { const n = /name="(\w+)"/.exec(sel)[1]; return n in fields ? { value: fields[n] } : null; },
  });
  const events = () => JSON.parse(JSON.stringify((window.dataLayer || []).filter((e) => e && typeof e.event === 'string' && e.event !== 'gtm.js')));
  const meta = () => JSON.parse(JSON.stringify((window.fbq && window.fbq.queue ? window.fbq.queue.map((a) => Array.from(a)) : [])));
  return { window, scripts, events, meta, rerun: () => vm.runInContext(read('assets/store-events.js'), context),
    add: (items) => listeners['cart:added']({ detail: { items } }),
    submit: (action, fields) => listeners.submit({ target: form(action, fields) }) };
}
const cfg = { gtmId: 'GTM-ABC123', metaPixelId: '123456789', currency: 'AUD', product: { id: 7, title: 'Wax', selectedVariantId: 72, variants: [{ id: 71, title: 'Small', cents: 1000 }, { id: 72, title: 'Large', cents: 1850 }] } };

check('a product page loads both vendors and sends view_item and ViewContent for the selected variant', () => {
  const p = page(cfg);
  assert.deepStrictEqual(p.scripts, ['https://www.googletagmanager.com/gtm.js?id=GTM-ABC123', 'https://connect.facebook.net/en_US/fbevents.js']);
  const [view] = p.events();
  assert.strictEqual(view.event, 'view_item');
  assert.deepStrictEqual(view.ecommerce, { currency: 'AUD', items: [{ item_id: '72', quantity: 1, item_name: 'Wax', item_variant: 'Large', price: 18.5 }], value: 18.5 });
  const track = p.meta().find((a) => a[1] === 'ViewContent');
  assert.deepStrictEqual(track[2], { content_type: 'product', content_ids: ['72'], currency: 'AUD', value: 18.5 });
  assert.strictEqual(track[3].eventID, view.event_id, 'one id for both, so a server copy can be deduplicated');
});
check('malformed or blank ids load nothing, and the events still reach dataLayer', () => {
  for (const bad of [{ gtmId: '', metaPixelId: '' }, { gtmId: 'GTM-ABC"><x', metaPixelId: '12ab' }, { gtmId: 'UA-1234', metaPixelId: '123' }]) {
    const p = page({ ...cfg, ...bad });
    assert.deepStrictEqual(p.scripts, [], JSON.stringify(bad));
    assert.strictEqual(p.events()[0].event, 'view_item');
    assert.strictEqual(p.window.fbq, undefined);
  }
});
check('cart:added sends one add_to_cart with the quantity and the summed value', () => {
  const p = page(cfg);
  p.add([{ id: 72, quantity: 2 }, { id: 71, quantity: 1 }]);
  const adds = p.events().filter((e) => e.event === 'add_to_cart');
  assert.strictEqual(adds.length, 1);
  assert.strictEqual(adds[0].ecommerce.value, 47);
  assert.ok(p.meta().some((a) => a[1] === 'AddToCart'));
});
check('an item with no known price leaves the value out, never a partial sum', () => {
  const p = page(cfg);
  p.add([{ id: 72, quantity: 1 }, { id: 999, quantity: 1 }]);
  const add = p.events().filter((e) => e.event === 'add_to_cart')[0];
  assert.ok(!('value' in add.ecommerce));
  assert.strictEqual(add.ecommerce.items.length, 2);
});
check('a native add to cart form is counted once, a bundle form is left to cart:added, other forms are ignored', () => {
  const p = page(cfg);
  p.submit('/cart/add', { id: '71', quantity: '3' });
  p.submit('/search', { id: '71' });
  p.submit('/cart/add', {});
  const adds = p.events().filter((e) => e.event === 'add_to_cart');
  assert.strictEqual(adds.length, 1);
  assert.strictEqual(adds[0].ecommerce.value, 30);
  const b = page(cfg, { insideBundle: true });
  b.submit('/cart/add', { id: '71' });
  assert.strictEqual(b.events().filter((e) => e.event === 'add_to_cart').length, 0);
});
check('running the script twice counts nothing twice', () => {
  const p = page(cfg);
  p.rerun();
  assert.strictEqual(p.events().filter((e) => e.event === 'view_item').length, 1);
  assert.strictEqual(p.scripts.length, 2);
});

// ---- checkout custom pixel ----
function pixel(ids, checkout) {
  let src = read('pixels/checkout-completed.js');
  if (ids) src = src.replace("const GA4_MEASUREMENT_ID = '';", "const GA4_MEASUREMENT_ID = 'G-TEST12345';").replace("const META_PIXEL_ID = '';", "const META_PIXEL_ID = '123456789';");
  const scripts = [];
  let handler = null;
  const window = {};
  const context = {
    window,
    document: { createElement: () => ({}), head: { appendChild: (s) => scripts.push(s.src) } },
    analytics: { subscribe: (name, fn) => { if (name === 'checkout_completed') handler = fn; } },
  };
  vm.createContext(context);
  vm.runInContext(src, context);
  handler({ data: { checkout } });
  return {
    scripts,
    ga: (window.dataLayer || []).map((a) => Array.from(a)).filter((a) => a[1] === 'purchase').map((a) => JSON.parse(JSON.stringify(a[2]))),
    meta: window.fbq ? JSON.parse(JSON.stringify(window.fbq.queue.map((a) => Array.from(a)))).filter((a) => a[1] === 'Purchase') : [],
  };
}
const checkout = { token: 'tok', currencyCode: 'AUD', order: { id: 'gid://shopify/Order/5' }, totalPrice: { amount: 47, currencyCode: 'AUD' },
  lineItems: [{ id: 'l1', title: 'Wax', quantity: 2, variant: { id: '72', price: { amount: 18.5 } } }, { id: 'l2', title: 'Gift wrap', quantity: 1, variant: null }] };

check('checkout_completed sends one purchase to each, with the order id as the deduplication key', () => {
  const r = pixel(true, checkout);
  assert.strictEqual(r.ga.length, 1);
  // the bare order number, not the gid: the server's copy of the same sale uses it, so the two are counted once
  assert.deepStrictEqual([r.ga[0].transaction_id, r.ga[0].value, r.ga[0].currency, r.ga[0].items.length], ['5', 47, 'AUD', 2]);
  assert.deepStrictEqual(r.ga[0].items[1], { item_id: 'l2', item_name: 'Gift wrap', price: 0, quantity: 1 });
  assert.strictEqual(r.meta[0][3].eventID, 'purchase.5');
  assert.strictEqual(r.scripts.length, 2);
});
check('the pixel as committed, with no ids set, loads and sends nothing', () => {
  const r = pixel(false, checkout);
  assert.deepStrictEqual([r.scripts.length, r.ga.length, r.meta.length], [0, 0, 0]);
});
check('a checkout with no total sends nothing', () => {
  const r = pixel(true, { token: 'x', lineItems: [] });
  assert.deepStrictEqual([r.ga.length, r.meta.length], [0, 0]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
