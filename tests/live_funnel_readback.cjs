// LIFESPAN: permanent
// Reads the funnel pages back from the REAL development store, from an UNPUBLISHED theme the funnel sections were pushed to, with plain
// HTTP requests (no browser): it signs in to the password page, loads each page through ?preview_theme_id=, and checks what Shopify's own
// Liquid engine printed. Not part of CI: it needs the storefront password, read from the environment (never an argument).
//
//   STORE_PASSWORD=... node tests/live_funnel_readback.cjs [--out docs/test-runs/funnel-live-readback.json]
//   STORE=dac-dev-store.myshopify.com  THEME_ID=191664881885
//
// It changes nothing in the store: it only reads. What it can show that the stand-in cannot: the sections render on Shopify's engine
// and on the real Dawn (no Liquid error, every `t` key found, the `json` filter prints what the scripts parse, the assets are served).
// What it cannot show: anything a browser does (the quiz flow, the add to cart, the drawer, the sticky bar): see docs/funnel-pages.md.
const fs = require('fs');
const path = require('path');
const Quiz = require('../assets/funnel-quiz.js');

const STORE = process.env.STORE || 'dac-dev-store.myshopify.com';
const THEME = process.env.THEME_ID || '191664881885';
const PASSWORD = process.env.STORE_PASSWORD;
const origin = `https://${STORE}`;
const outArg = process.argv.indexOf('--out');
if (!PASSWORD) {
  console.error('usage: STORE_PASSWORD=... node tests/live_funnel_readback.cjs [--out <file>]');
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
const text = (html, re) => {
  const m = re.exec(html);
  return m ? decode(m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()) : null;
};

(async () => {
  // Sign in to the password page the way a browser does.
  await get(`${origin}/password`);
  const login = await fetch(`${origin}/password`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
    body: new URLSearchParams({ form_type: 'storefront_password', utf8: '✓', password: PASSWORD }),
  });
  remember(login);
  ok(login.status === 302, `the password page answered ${login.status}`);

  const page = async (p) => {
    const r = await get(`${origin}${p}${p.includes('?') ? '&' : '?'}preview_theme_id=${THEME}`);
    ok(r.status === 200, `${p} answered ${r.status}`);
    ok(!/Liquid (syntax )?error|Translation missing/i.test(r.text), `${p} shows a Liquid error or a missing translation`);
    return r.text;
  };

  const adv = await page('/pages/advertorial-demo');
  const lst = await page('/pages/listicle-demo');
  const quiz = await page('/pages/quiz-demo');
  const prod = await page('/products/the-complete-snowboard?view=upsell');
  const found = { advertorial: adv, listicle: lst, quiz, upsell: prod };

  check('every page answers 200 on the unpublished theme with no Liquid error and no missing translation', () => {
    for (const [k, v] of Object.entries(found)) ok(v.length > 20000, `${k} is only ${v.length} characters`);
  });

  check('advertorial: one h1, the disclosure label, the product bar with a numeric variant, and the A/B element with both variants', () => {
    eq((adv.match(/<h1\b/g) || []).length > 0, true, 'an h1');
    eq(text(adv, /class="advertorial__label">([^<]*)</), 'Advertorial', 'label');
    eq(text(adv, /<h1 class="advertorial__title">([^<]*)</), 'How to choose a snowboard that fits the way you ride', 'headline');
    ok(/advertorial__bar[\s\S]*The Complete Snowboard/.test(adv), 'the bar names the product');
    const items = JSON.parse(attr(adv, 'bundle-add-to-cart', 'data-items'));
    ok(/^\d+$/.test(String(items[0].id)) && items[0].quantity === 1 && items[0].properties._funnel === 'advertorial', `bar line ${JSON.stringify(items)}`);
    eq(attr(adv, 'ab-test', 'data-experiment'), 'advertorial-cta-copy', 'experiment');
    eq([attr(adv, 'ab-test', 'data-split'), attr(adv, 'ab-test', 'data-mode'), attr(adv, 'ab-test', 'data-conversion-event')], ['50', 'running', 'cart:added'], 'ab attributes');
    eq((adv.match(/data-ab-variant="[ab]"/g) || []).length, 2, 'both variants printed');
  });

  check('listicle: an ordered list that counts down 4 to 1 and a closing button to the product', () => {
    ok(/<ol class="listicle__list" reversed>/.test(lst), 'a reversed ordered list');
    eq([...lst.matchAll(/class="listicle__number" aria-hidden="true">(\d+)</g)].map((m) => m[1]), ['4', '3', '2', '1'], 'numbers');
    eq(/href="([^"]*)" class="button" data-listicle-cta/.exec(lst)[1], '/products/the-complete-snowboard', 'closing link');
  });

  let liveProducts;
  check('quiz: four questions, eleven answers, and the product table the script parses, with the sold out board marked unavailable', () => {
    eq((quiz.match(/<fieldset class="quiz__step"/g) || []).length, 4, 'fieldsets');
    eq((quiz.match(/<input type="radio"/g) || []).length, 11, 'radio inputs');
    liveProducts = JSON.parse(attr(quiz, 'funnel-quiz', 'data-products'));
    ok(liveProducts.length >= 5, `${liveProducts.length} products`);
    for (const p of liveProducts) ok(/^\d+$/.test(String(p.id)) && typeof p.available === 'boolean' && Array.isArray(p.tags) && typeof p.title === 'string', `bad entry ${JSON.stringify(p)}`);
    const out = liveProducts.find((p) => p.handle === 'the-out-of-stock-snowboard');
    ok(out && out.available === false && out.tags.length === 4, `out of stock board: ${JSON.stringify(out)}`);
    ok(liveProducts.filter((p) => p.tags.length === 4).length >= 6, 'six tagged boards');
  });

  check('quiz: the real scoring run on the live table picks sensible boards and never a sold out one', () => {
    const pick = (answers) => (Quiz.recommend(liveProducts, answers) || {}).product;
    eq(pick(['beginner', 'groomed', 'value', 'relaxed']).handle, 'the-complete-snowboard', 'beginner on groomed runs');
    eq(pick(['expert', 'powder', 'premium', 'precise']).handle, 'the-collection-snowboard-oxygen', 'expert in powder');
    eq(pick(['expert', 'park', 'mid', 'precise']).handle, 'the-videographer-snowboard', 'expert in the park');
    const reversed = [...liveProducts].reverse();
    ok(Quiz.recommend(reversed, ['beginner', 'groomed', 'value', 'relaxed']).product.available, 'a sold out board won a tie');
    eq(Quiz.recommend(liveProducts, ['zzz']), null, 'no match');
  });

  check('upsell: the product page template offers Selling Plans Ski Wax from the product metafield, with a numeric variant and the source tag', () => {
    ok(/class="upsell__name"><a href="\/products\/selling-plans-ski-wax">Selling Plans Ski Wax</.test(prod), 'the offer');
    const el = /<bundle-add-to-cart\b[^>]*class="funnel-add"[^>]*>/s.exec(prod);
    ok(el, 'the add element');
    const items = JSON.parse(decode(/data-items="([^"]*)"/.exec(el[0])[1]));
    ok(/^\d+$/.test(String(items[0].id)) && items[0].properties._funnel === 'upsell', JSON.stringify(items));
    ok(/data-once/.test(el[0]) && /data-add-url="\/cart\/add\.js"/.test(el[0]) && /data-sections="cart-icon-bubble,cart-drawer"/.test(el[0]), 'attributes');
    ok(/<form[^>]*action="\/cart\/add"/.test(prod.slice(prod.indexOf('upsell__card'))), 'the no JavaScript form');
  });

  // Shopify's CDN serves a MINIFIED copy of every script and style sheet, so the bytes differ from the repo. The scripts are therefore
  // run (in a Node sandbox, with no DOM) and compared by what they compute, and the style sheets by the rules that matter.
  const MINE = /\/assets\/(ab-test\.js|funnel-quiz\.js|bundle-add-to-cart\.js|section-ab-cta-split\.css|section-funnel-[a-z]+\.css)/;
  const urls = new Map();
  for (const html of Object.values(found)) for (const m of html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]*)"/g)) if (MINE.test(m[1])) urls.set(MINE.exec(m[1])[1], m[1]);
  const served = {};
  for (const [name, url] of urls) {
    const r = await get(new URL(decode(url), origin).toString());
    served[name] = r.text;
    check(`asset ${name} is served by the store (${r.status}, ${r.text.length} bytes, minified: ${r.text.length < fs.readFileSync(path.join(__dirname, '..', 'assets', name), 'utf8').length})`, () => eq(r.status, 200, 'status'));
  }
  const vm = require('vm');
  const sandbox = (code) => {
    const box = { module: { exports: {} } };
    vm.runInNewContext(code, box);
    return box.module.exports;
  };
  check('the served ab-test.js, run in a sandbox, hashes and places 2000 visitors exactly as the repo file does', () => {
    const live = sandbox(served['ab-test.js']);
    const ids = Array.from({ length: 2000 }, (_, i) => require('crypto').createHash('md5').update(`visitor${i}`).digest('hex'));
    const local = require('../assets/ab-test.js');
    eq(live.hash32('cta-copy:0123456789abcdef0123456789abcdef'), 194613813, 'hash vector');
    for (const split of [10, 50, 90]) eq(ids.map((id) => live.pick(id, 'cta-copy', split)), ids.map((id) => local.pick(id, 'cta-copy', split)), `placement at ${split}`);
    eq([live.pick('x', 'e', 'abc'), live.pick('x', 'e', 100)], ['a', 'b'], 'bad split and full split');
  });
  check('the served funnel-quiz.js scores the live table exactly as the repo file does', () => {
    const live = sandbox(served['funnel-quiz.js']);
    for (const answers of [['beginner', 'groomed', 'value', 'relaxed'], ['expert', 'park', 'mid', 'precise'], ['intermediate', 'groomed'], ['zzz']]) {
      const a = live.recommend(liveProducts, answers);
      const b = Quiz.recommend(liveProducts, answers);
      eq(a && [a.product.handle, a.score], b && [b.product.handle, b.score], `answers ${answers}`);
    }
  });
  check('the served add to cart element carries the cart:added event and data-once, and the served style sheets carry the sticky bar and the grid', () => {
    ok(/cart:added/.test(served['bundle-add-to-cart.js']) && /data-once/.test(served['bundle-add-to-cart.js']), 'element script');
    ok(/\.advertorial__bar\{[^}]*position:\s*sticky/.test(served['section-funnel-advertorial.css']), 'sticky bar');
    ok(/ab-test:not\(:defined\)/.test(served['section-ab-cta-split.css']), 'control shown when the script is missing');
    ok(/\.upsell__card\{[^}]*display:\s*grid/.test(served['section-funnel-upsell.css']), 'upsell grid');
  });

  const failed = results.filter((r) => !r[1]).length;
  console.log(`${results.length - failed}/${results.length} passed`);
  if (outArg > 0) {
    fs.mkdirSync(path.dirname(process.argv[outArg + 1]), { recursive: true });
    fs.writeFileSync(process.argv[outArg + 1], JSON.stringify({ store: STORE, theme: THEME, at: new Date().toISOString(), results: results.map(([name, passed, why]) => ({ name, passed, why })) }, null, 2) + '\n');
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
