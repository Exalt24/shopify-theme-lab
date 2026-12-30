// LIFESPAN: permanent
// Reads the FAQ page, the subscribe template and the tracking config back from the REAL development store on an UNPUBLISHED theme,
// over plain HTTP (no browser). It changes nothing.
//   STORE_PASSWORD=... node tests/live_store_ops_readback.cjs [--out docs/test-runs/store-ops-live-readback.json]
const fs = require('fs');
const vm = require('vm');

const STORE = process.env.STORE || 'dac-dev-store.myshopify.com';
const THEME = process.env.THEME_ID || '191664881885';
const PASSWORD = process.env.STORE_PASSWORD;
const origin = `https://${STORE}`;
const outArg = process.argv.indexOf('--out');
if (!PASSWORD) {
  console.error('usage: STORE_PASSWORD=... node tests/live_store_ops_readback.cjs [--out <file>]');
  process.exit(2);
}

const jar = new Map();
function remember(res) {
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
}
const cookie = () => Array.from(jar, ([k, v]) => `${k}=${v}`).join('; ');
async function get(url) {
  let target = url;
  for (let hop = 0; hop < 6; hop += 1) {
    const res = await fetch(target, { redirect: 'manual', headers: { cookie: cookie(), 'user-agent': 'Mozilla/5.0 (compatible; theme-readback)' } });
    remember(res);
    if (res.status >= 300 && res.status < 400) { target = new URL(res.headers.get('location'), target).toString(); continue; }
    return { status: res.status, text: await res.text() };
  }
  throw new Error('too many redirects');
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  <- ${detail}`}`);
}

(async () => {
  await get(`${origin}/password`);
  const login = await fetch(`${origin}/password`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie() },
    body: new URLSearchParams({ form_type: 'storefront_password', utf8: '✓', password: PASSWORD }),
  });
  remember(login);
  if (login.status !== 302) throw new Error(`the password page answered ${login.status}`);
  const page = async (p) => {
    const r = await get(`${origin}${p}${p.includes('?') ? '&' : '?'}preview_theme_id=${THEME}`);
    check(`${p} answers 200 with no Liquid error and no missing translation`, r.status === 200 && !/Liquid (syntax )?error|Translation missing/i.test(r.text), `status ${r.status}`);
    return r.text;
  };

  const faq = await page('/pages/faq-demo');
  const handles = [...faq.matchAll(/<details class="faq-mo__item" data-handle="([^"]+)"/g)].map((m) => m[1]);
  check('FAQ: the three metaobject entries render in position order', JSON.stringify(handles) === JSON.stringify(['waxing', 'board-size', 'shipping']), JSON.stringify(handles));
  const ld = [...faq.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } });
  const faqLd = ld.find((o) => o && o['@type'] === 'FAQPage');
  check('FAQ: the FAQPage JSON-LD parses and holds the three questions', faqLd && faqLd.mainEntity.length === 3, JSON.stringify(faqLd || ld).slice(0, 200));

  const sub = await page('/products/selling-plans-ski-wax?view=subscribe');
  const radios = [...sub.matchAll(/name="selling_plan" value="(\d*)"/g)].map((m) => m[1]);
  check('subscribe: a one time option and at least one selling plan radio from the store', radios.length >= 2 && radios[0] === '' && radios.slice(1).every((v) => v), JSON.stringify(radios));

  const prod = await page('/products/the-complete-snowboard');
  const m = /<script type="application\/json" id="store-events-config">([\s\S]*?)<\/script>/.exec(prod);
  let cfg = null;
  try { cfg = JSON.parse(m[1]); } catch { /* reported below */ }
  check('tracking: the config on a product page parses, with the product, its variants and the currency', cfg && cfg.product && cfg.product.variants.length > 0 && cfg.currency && cfg.product.variants[0].cents > 0, (m && m[1].slice(0, 300)) || 'no config');
  const asset = /src="([^"]*store-events\.js[^"]*)"/.exec(prod);
  const js = asset ? await get(new URL(asset[1], origin).toString()) : { status: 0, text: '' };
  // Shopify minifies theme assets, so the served file is not compared byte for byte: it is run against this page's own config.
  const window = {};
  const document = {
    getElementById: () => ({ textContent: m[1] }),
    createElement: () => ({}),
    head: { appendChild() {} },
    addEventListener() {},
  };
  if (js.status === 200) vm.runInNewContext(js.text, { window, document });
  const view = (window.dataLayer || []).find((e) => e && e.event === 'view_item');
  check('tracking: the served script, run on this page\'s config, pushes view_item with the product price', view && view.ecommerce.value === cfg.product.variants[0].cents / 100 && view.ecommerce.items[0].item_name === cfg.product.title, JSON.stringify(window.dataLayer || null).slice(0, 300));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`${results.length - failed} of ${results.length} passed`);
  if (outArg > -1) fs.writeFileSync(process.argv[outArg + 1], JSON.stringify({ store: STORE, theme: THEME, when: new Date().toISOString(), results }, null, 2) + '\n');
  process.exit(failed ? 1 : 0);
})();
