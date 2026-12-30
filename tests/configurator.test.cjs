// The product configurator: the real section rendered through LiquidJS and its real script in Chromium, with /cart/add.js answered
// by a stand-in that records the request. Not Shopify's renderer; the store read back is in the readback script.
//   node tests/configurator.test.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { makeEngine, renderSection } = require('./render/shopify_liquid.cjs');

const ROOT = path.resolve(__dirname, '..');
const script = fs.readFileSync(path.join(ROOT, 'assets', 'product-configurator.js'), 'utf8');
const engine = makeEngine();
engine.registerFilter('json', (v) => JSON.stringify(v === undefined ? null : v).replace(/\//g, '\\/'));

const variant = (id, options, price, available = true) => ({ id, options, price, available });
const variants = [
  variant(11, ['Small', '1'], 40000), variant(12, ['Small', '2'], 80000),
  variant(21, ['Large', '1'], 56000), variant(22, ['Large', '2'], 112000, false),
];
const addOn = (id, title, price, available = true) => ({ title, selected_or_first_available_variant: { id, price, available } });
function html(addOns, list = variants) {
  const product = {
    title: 'Storage Box', variants: list, selected_or_first_available_variant: list[0], metafields: { custom: { add_ons: { value: addOns } } },
    options_with_values: [
      { name: 'Size', values: ['Small', 'Large'], selected_value: 'Small' },
      { name: 'Modules', values: ['1', '2'], selected_value: '1' },
    ],
  };
  const body = renderSection(engine, 'product-configurator.liquid', { objects: { product, shop: { money_format: '${{amount}}' } } })
    .replace(/<script src="[^"]*"[^>]*><\/script>/, '');
  return `<!doctype html><body>${body}<script>${script}</script></body>`;
}

let failed = 0;
let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${String(e.message).slice(0, 300)}`);
  }
}

(async () => {
  const browser = await chromium.launch();
  async function open({ addOns = [addOn(901, 'Lock', 4500), addOn(902, 'Install', 15000), addOn(903, 'Sold out thing', 100, false)], status = 200, reply = {} } = {}) {
    const page = await browser.newPage();
    const posted = [];
    await page.route('https://store.test/**', (route) => {
      if (route.request().url().endsWith('/cart/add.js')) {
        posted.push(route.request().postDataJSON());
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(reply) });
      }
      return route.fulfill({ contentType: 'text/html', body: html(addOns) });
    });
    await page.goto('https://store.test/products/box');
    const pick = (label) => page.locator('label', { hasText: label }).first().click();
    return { page, posted, pick, total: () => page.textContent('[data-total]'), button: page.locator('[data-add]') };
  }

  await check('the first variant is selected with its price, and a sold out add-on is not offered', async () => {
    const t = await open();
    assert.strictEqual(await t.total(), '$400.00');
    assert.strictEqual(await t.page.locator('.configurator__addons input').count(), 2);
    await t.page.close();
  });
  await check('changing an option and ticking add-ons changes the total', async () => {
    const t = await open();
    await t.pick('Large');
    await t.pick('Lock');
    await t.pick('Install');
    assert.strictEqual(await t.total(), '$755.00');
    await t.pick('Lock');
    assert.strictEqual(await t.total(), '$710.00');
    await t.page.close();
  });
  await check('one request holds the chosen variant and each add-on, labelled with what it belongs to', async () => {
    const t = await open();
    await t.pick('Large');
    await t.pick('Lock');
    await t.button.click();
    await t.page.getByRole('link', { name: 'View cart' }).waitFor({ timeout: 5000 });
    assert.deepStrictEqual(t.posted, [{ items: [{ id: 21, quantity: 1 }, { id: 901, quantity: 1, properties: { For: 'Storage Box (Large, 1)' } }] }]);
    await t.page.close();
  });
  await check('a sold out combination disables the button and shows no total', async () => {
    const t = await open();
    await t.pick('Large');
    await t.page.locator('[data-option="1"] label', { hasText: '2' }).click();
    assert.strictEqual(await t.button.isDisabled(), true);
    assert.strictEqual(await t.button.textContent(), 'Not available in this combination');
    assert.strictEqual(await t.total(), '');
    await t.page.close();
  });
  await check('the store refusing the add shows its message and the button works again', async () => {
    const t = await open({ status: 422, reply: { description: 'You can order at most 3.' } });
    await t.button.click();
    await t.page.getByText('You can order at most 3.').waitFor({ timeout: 5000 });
    assert.strictEqual(await t.button.isDisabled(), false);
    await t.page.close();
  });
  await check('a product with no add-ons shows no add-on group', async () => {
    const t = await open({ addOns: [] });
    assert.strictEqual(await t.page.locator('.configurator__addons').count(), 0);
    await t.page.close();
  });

  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
