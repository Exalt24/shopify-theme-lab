// The built emails against email/check.cjs, the planted defects the check has to catch, and the layout in Chromium at a desktop
// and a phone width, with and without the <style> block (some mail apps drop it). Chromium is not Outlook or Apple Mail.
//   node tests/email.test.cjs [--shots <dir>]
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { build, PLATFORMS } = require('../email/build.cjs');
const { problems, GMAIL_CLIP_BYTES } = require('../email/check.cjs');

const ROOT = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'email', 'src', 'monthly.html'), 'utf8').replace(/\r\n/g, '\n');
const content = JSON.parse(fs.readFileSync(path.join(ROOT, 'email', 'src', 'monthly.json'), 'utf8'));
const out = build(source, content);
const shotsArg = process.argv.indexOf('--shots');

let failed = 0;
let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${String(e.message).split('\n')[0]}`);
  }
}

(async () => {
  for (const name of [...Object.keys(PLATFORMS), 'preview']) {
    await check(`${name}: the built email passes every check`, () => assert.deepStrictEqual(problems(out[name]), []));
  }
  await check('the committed dist files and preview are what the source builds', () => {
    const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
    for (const name of Object.keys(PLATFORMS)) assert.strictEqual(read(`email/dist/monthly.${name}.html`), out[name], name);
    assert.strictEqual(read('preview/email-monthly.html'), out.preview, 'preview');
  });
  await check('the welcome email passes every check, and its committed files are what the source builds', () => {
    const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
    const built = build(read('email/src/welcome.html'), JSON.parse(read('email/src/welcome.json')));
    for (const name of Object.keys(PLATFORMS)) {
      assert.deepStrictEqual(problems(built[name]), [], name);
      const expected = name === 'hubspot' ? built[name].replace('monthly email', 'welcome email') : built[name];
      assert.strictEqual(read(`email/dist/welcome.${name}.html`), expected, name);
    }
    assert.strictEqual(read('preview/email-welcome.html'), built.preview, 'preview');
  });
  await check('each platform gets its own tags and none of another platform', () => {
    assert.ok(out.klaviyo.includes("{{ first_name|default:'there' }}") && out.klaviyo.includes('{% unsubscribe_link %}') && !out.klaviyo.includes('*|'));
    assert.ok(out.mailchimp.includes('*|UNSUB|*') && out.mailchimp.includes('*|IF:FNAME|*') && !/\{%|\{\{/.test(out.mailchimp));
    assert.ok(out.hubspot.includes('contact.firstname|default("there")') && out.hubspot.includes('{{ unsubscribe_link }}') && !out.hubspot.includes('*|'));
  });
  await check('content text is escaped, and a placeholder with no value stops the build', () => {
    assert.ok(build(source, { ...content, headline: 'Wax & <edges>' }).klaviyo.includes('Wax &amp; &lt;edges&gt;'));
    assert.throws(() => build(source + '[[nobody]]', content), /no value for \[\[nobody\]\]/);
  });

  const good = out.klaviyo;
  const DEFECTS = [
    ['an image loses its alt', (h) => h.replace(/ alt="[^"]*"/, ''), /without alt/],
    ['an image loses its width', (h) => h.replace('width="600" alt', 'alt'), /without a width/],
    ['a relative link', (h) => h.replace('href="https://', 'href="/'), /not absolute/],
    ['an http image', (h) => h.replace('src="https://', 'src="http://'), /not absolute/],
    ['a flex layout', (h) => h.replace('display:none', 'display:flex;display:none'), /flex/],
    ['an unclosed table', (h) => h.replace('</table>', ''), /unbalanced table/],
    ['an unclosed Outlook comment', (h) => h.replace('<![endif]-->', ''), /unbalanced conditional comment/],
    ['a conditional with no end', (h) => h.replace('{% endif %}', ''), /unbalanced klaviyo/],
    ['no unsubscribe', (h) => h.replace('{% unsubscribe_link %}', 'https://x.test').replace('>Unsubscribe<', '>Stop<'), /no unsubscribe/],
    ['a table announced to screen readers', (h) => h.replace(' role="presentation"', ''), /without role/],
    ['a message Gmail would clip', (h) => h + ' '.repeat(GMAIL_CLIP_BYTES), /clips/],
    ['no preheader', (h) => h.replace(/<div style="display:none;[^"]*">[\s\S]*?<\/div>/, ''), /preheader/],
  ];
  for (const [name, mutate, expected] of DEFECTS) {
    await check(`planted defect is caught: ${name}`, () => {
      const bad = mutate(good);
      assert.notStrictEqual(bad, good, 'the defect did not change the file');
      assert.ok(problems(bad).some((p) => expected.test(p)), JSON.stringify(problems(bad)));
    });
  }

  const browser = await chromium.launch();
  const png = fs.readFileSync(path.join(ROOT, 'preview', 'assets', 'email-board.png'));
  for (const width of [640, 375]) {
    for (const stripped of [false, true]) {
      const label = `${width}px wide${stripped ? ', style block removed' : ''}`;
      await check(`layout at ${label}: no sideways scroll, product cards ${width < 600 ? 'stack' : 'sit side by side'}, button tall enough to tap`, async () => {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        await page.route('https://sale-sections-preview.pages.dev/assets/**', (route) => {
          const file = path.join(ROOT, 'preview', 'assets', path.basename(new URL(route.request().url()).pathname));
          return route.fulfill({ status: 200, contentType: 'image/png', body: fs.existsSync(file) ? fs.readFileSync(file) : png });
        });
        await page.setContent(stripped ? out.preview.replace(/<style>[\s\S]*?<\/style>/g, '') : out.preview, { waitUntil: 'networkidle' });
        const m = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          cards: [...document.querySelectorAll('h2')].map((h) => { const r = h.closest('table').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }),
          button: [...document.querySelectorAll('a')].find((a) => a.textContent.trim() === 'See the boards').getBoundingClientRect().height,
          broken: [...document.images].filter((i) => !i.naturalWidth).length,
        }));
        if (shotsArg > -1 && !stripped) await page.screenshot({ path: path.join(process.argv[shotsArg + 1], `email-${width}.png`), fullPage: true });
        await page.close();
        assert.ok(m.scroll <= width, `page is ${m.scroll}px wide`);
        assert.strictEqual(m.broken, 0, 'a picture did not load');
        assert.ok(m.button >= 44, `button ${m.button}px`);
        if (width >= 600) assert.strictEqual(m.cards[0][1], m.cards[1][1], `cards at ${JSON.stringify(m.cards)}`);
        else if (!stripped) assert.ok(m.cards[1][1] > m.cards[0][1], `cards at ${JSON.stringify(m.cards)}`);
      });
    }
  }
  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
