// LIFESPAN: permanent
// Reads the single product landing page back from the REAL development store, from an UNPUBLISHED theme the section was pushed to, with
// plain HTTP requests (no browser): it signs in to the password page, loads the product through ?preview_theme_id=, and checks what
// Shopify's own Liquid engine printed. Not part of CI: it needs the storefront password, read from the environment (never an argument).
//
//   STORE_PASSWORD=... node tests/live_landing_readback.cjs [--out docs/test-runs/landing-live-readback.json]
//   STORE=dac-dev-store.myshopify.com  THEME_ID=192207749341  HANDLE=board-wax-pack
//
// It changes nothing in the store: it only reads. What it can show that the stand-in cannot: the section renders on Shopify's engine and on
// the real Dawn (no Liquid error, every `t` key found, the `json` and `money` filters print what the script reads, integer division of the
// saving, the assets are served). What it cannot show: anything a browser does (choosing a pack, the sticky bar, the add to cart, the drawer)
// and the hosted checkout; see docs/landing-page.md.
const fs = require('fs');
const path = require('path');

const STORE = process.env.STORE || 'dac-dev-store.myshopify.com';
const THEME = process.env.THEME_ID || '192207749341';
const HANDLE = process.env.HANDLE || 'board-wax-pack';
const PASSWORD = process.env.STORE_PASSWORD;
const origin = `https://${STORE}`;
const outArg = process.argv.indexOf('--out');
if (!PASSWORD) {
  console.error('usage: STORE_PASSWORD=... node tests/live_landing_readback.cjs [--out <file>]');
  process.exit(2);
}

const jar = new Map();
function remember(res) {
  for (const line of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
}
const cookieHeader = () => Array.from(jar, ([k, v]) => `${k}=${v}`).join('; ');
// Follows redirects by hand so every Set-Cookie on the way is kept.
async function get(url, init = {}) {
  let target = url;
  for (let hop = 0; hop < 6; hop += 1) {
    const res = await fetch(target, { redirect: 'manual', ...init, headers: { cookie: cookieHeader(), 'user-agent': 'Mozilla/5.0 (compatible; theme-readback)', ...(init.headers || {}) } });
    remember(res);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      target = new URL(res.headers.get('location'), target).toString();
      init = { method: 'GET' };
      continue;
    }
    return { status: res.status, url: target, text: await res.text() };
  }
  throw new Error('too many redirects');
}

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push([name, true, '']);
    console.log(`  PASS  ${name}`);
  } catch (e) {
    results.push([name, false, String(e.message).split('\n')[0]]);
    console.log(`  FAIL  ${name}  <- ${String(e.message).slice(0, 240)}`);
  }
}
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
};
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attr = (html, tag, name) => {
  const m = new RegExp(`<${tag}\\b[^>]*?\\s${name}="([^"]*)"`, 's').exec(html);
  return m ? decode(m[1]) : null;
};
const strip = (s) => decode(s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());

(async () => {
  await get(`${origin}/password`);
  const login = await fetch(`${origin}/password`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
    body: new URLSearchParams({ form_type: 'storefront_password', utf8: '✓', password: PASSWORD }),
  });
  remember(login);
  ok(login.status === 302, `the password page answered ${login.status}`);

  const load = async (p) => {
    const r = await get(`${origin}${p}${p.includes('?') ? '&' : '?'}preview_theme_id=${THEME}`);
    ok(r.status === 200, `${p} answered ${r.status}`);
    ok(!/Liquid (syntax )?error|Translation missing/i.test(r.text), `${p} shows a Liquid error or a missing translation`);
    return r;
  };
  const page = (await load(`/products/${HANDLE}`)).text;
  const section = (/<landing-product\b[\s\S]*?<\/landing-product>/.exec(page) || [''])[0];

  check('the product page answers 200 on the unpublished theme with no Liquid error and no missing translation, and prints the landing section', () => {
    ok(page.length > 20000, `only ${page.length} characters`);
    ok(section.length > 3000, `the landing section is ${section.length} characters`);
  });

  let packs = [];
  check('one h1 with the product title, three packs (1, 2 and 4) with numeric variant ids, the first one ticked', () => {
    eq((section.match(/<h1\b/g) || []).length, 1, 'h1 count');
    eq(strip(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(section)[1]), 'Board Wax Pack', 'h1 text');
    packs = [...section.matchAll(/<input\b[^>]*?class="landing__pack-input"[^>]*>/g)].map((m) => ({
      value: /value="(\d+)"/.exec(m[0])[1],
      checked: /\schecked\b/.test(m[0]),
      title: decode(/data-pack-title="([^"]*)"/.exec(m[0])[1]),
      price: decode(/data-pack-price="([^"]*)"/.exec(m[0])[1]),
      compare: decode(/data-pack-compare="([^"]*)"/.exec(m[0])[1]),
    }));
    eq(packs.map((p) => p.title), ['1 pack', '2 packs', '4 packs'], 'titles');
    eq(packs.map((p) => p.checked), [true, false, false], 'ticked');
    ok(packs.every((p) => /^\d+$/.test(p.value)), 'numeric ids');
  });

  check('the prices are the store\'s own, formatted by Shopify, and only the 2 pack carries a compare at price', () => {
    eq(packs.map((p) => p.price), ['$25.00', '$45.00', '$80.00'], 'prices');
    eq(packs.map((p) => p.compare), ['', '$50.00', ''], 'compare at prices');
    eq(strip(/data-price>([^<]*)</.exec(section)[1]), '$25.00', 'price shown');
  });

  check('the saving is worked out by Shopify\'s own Liquid: 10 percent for 2 packs and 20 percent for 4, with the price each', () => {
    eq([...section.matchAll(/landing__pack-save">([^<]*)</g)].map((m) => m[1]), ['Save 10%', 'Save 20%'], 'saving');
    eq([...section.matchAll(/landing__pack-each">([^<]*)</g)].map((m) => decode(m[1])), ['$22.50 each', '$20.00 each'], 'each');
  });

  check('the add line points at the ticked pack with the landing source, for the main button and for the sticky bar, with the endpoints the script uses', () => {
    const lines = [...section.matchAll(/<bundle-add-to-cart\b[^>]*>/g)].map((m) => m[0]);
    eq(lines.length, 2, 'two add elements');
    for (const tag of lines) {
      const items = JSON.parse(decode(/data-items="([^"]*)"/.exec(tag)[1]));
      eq(items, [{ id: Number(packs[0].value), quantity: 1, properties: { _funnel: 'landing' } }], 'items');
      eq([/data-add-url="([^"]*)"/.exec(tag)[1], /data-sections="([^"]*)"/.exec(tag)[1]], ['/cart/add.js', 'cart-icon-bubble,cart-drawer'], 'endpoints');
    }
    eq(/name="id" value="(\d+)" data-sticky-id/.exec(section)[1], packs[0].value, 'sticky id');
    ok(/<div class="landing__sticky" data-sticky hidden>/.test(section), 'the bar is printed hidden');
  });

  check('guarantee, three benefits and two FAQ items are printed, the FAQ structured data parses and carries both questions', () => {
    ok(/Return it within 30 days for a refund\./.test(section), 'guarantee text');
    eq((section.match(/class="landing__benefit"/g) || []).length, 3, 'benefits');
    eq((section.match(/<details class="landing__faq-item"/g) || []).length, 2, 'details');
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(section)[1]);
    eq([ld['@type'], ld.mainEntity.map((q) => q.name)], ['FAQPage', ['How long does shipping take?', 'What if it does not suit me?']], 'questions');
  });

  check('the hero picture loads first and the section has no app and no third party script of its own', () => {
    ok(/<img\b[^>]*landing__hero[^>]*/.test(section) || /<img\b[^>]*class="landing__hero"/.test(section), 'hero image');
    const hero = /<img\b[^>]*landing__hero[^>]*>/.exec(section)[0];
    ok(/loading="eager"/.test(hero) && /fetchpriority="high"/.test(hero) && /width="\d+"/.test(hero) && /height="\d+"/.test(hero), `hero attributes: ${hero.slice(0, 200)}`);
    // The two script tags sit right after the closing element: both are deferred and both are the theme's own files from the store's CDN.
    const tags = [...page.matchAll(/<script\b[^>]*\ssrc="([^"]*(?:landing-product|bundle-add-to-cart)\.js[^"]*)"[^>]*>/g)];
    eq(tags.map((m) => /defer/.test(m[0])), [true, true], 'deferred');
    ok(tags.every((m) => /\/cdn\/shop\/t\/\d+\/assets\//.test(m[1])), `scripts: ${tags.map((m) => m[1]).join(' ')}`);
  });

  const second = (await load(`/products/${HANDLE}?variant=${packs[1].value}`)).text;
  check('?variant= for the 2 pack ticks the 2 pack, and the price shown and the sticky bar follow it', () => {
    const s = (/<landing-product\b[\s\S]*?<\/landing-product>/.exec(second) || [''])[0];
    const ticked = [...s.matchAll(/<input\b[^>]*?class="landing__pack-input"[^>]*>/g)].map((m) => /\schecked\b/.test(m[0]));
    eq(ticked, [false, true, false], 'ticked');
    eq(strip(/data-price>([^<]*)</.exec(s)[1]), '$45.00', 'price');
    eq(strip(/data-compare[^>]*>([^<]*)</.exec(s)[1]), '$50.00', 'compare');
    eq(strip(/data-sticky-pack>([^<]*)</.exec(s)[1]), '2 packs', 'sticky pack');
  });

  const assets = {};
  for (const name of ['landing-product.js', 'section-landing-product.css', 'bundle-add-to-cart.js']) {
    const href = new RegExp(`(?:src|href)="([^"]*${name.replace('.', '\\.')}[^"]*)"`).exec(page);
    ok(href, `${name} is not referenced by the page`);
    const url = new URL(decode(href[1]), `${origin}/`).toString();
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; theme-readback)' } });
    assets[name] = r.status;
  }
  check('the three assets the section references answer 200', () => {
    eq(assets, { 'landing-product.js': 200, 'section-landing-product.css': 200, 'bundle-add-to-cart.js': 200 }, 'assets');
  });

  const failed = results.filter((r) => !r[1]).length;
  console.log(`${results.length - failed}/${results.length} passed`);
  if (outArg > 0) {
    const file = path.resolve(process.argv[outArg + 1]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ store: STORE, theme: THEME, handle: HANDLE, results: results.map(([name, passed, why]) => ({ name, passed, why })) }, null, 2) + '\n');
  }
  process.exit(failed ? 1 : 0);
})();
