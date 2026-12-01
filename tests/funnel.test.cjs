// LIFESPAN: permanent
// Tests for the four funnel page types: the advertorial, the listicle, the quiz and the upsell (sections/funnel-*.liquid,
// snippets/funnel-add-to-cart.liquid, assets/funnel-quiz.js and the add to cart element they share). The Liquid is the real Liquid run
// through LiquidJS, the page is a real Chromium, the scripts and CSS are the real files, and the server is the stand-in storefront.
//   node tests/funnel.test.cjs
//   LIQUID_DIR=<dir> FUNNEL_ASSET_DIR=<dir> BUNDLE_CART_JS=<file> node tests/funnel.test.cjs     a mutated copy (tests/funnel_mutants.cjs)
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { funnelStore, QUESTIONS } = require('./render/funnel_pages.cjs');
// The scoring is tested in Node on the same file the browser is served: a mutated copy (FUNNEL_ASSET_DIR) replaces the real one in both.
const mutatedQuiz = process.env.FUNNEL_ASSET_DIR && require('fs').existsSync(require('path').join(process.env.FUNNEL_ASSET_DIR, 'funnel-quiz.js'));
const Quiz = require(mutatedQuiz ? require('path').join(process.env.FUNNEL_ASSET_DIR, 'funnel-quiz.js') : '../assets/funnel-quiz.js');

const ORIGIN = 'https://store.test';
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

async function boot(browser, kind, options = {}, { viewport = { width: 1000, height: 800 }, jsEnabled = true } = {}) {
  const store = funnelStore(kind, options);
  const ctx = await browser.newContext({ viewport, javaScriptEnabled: jsEnabled });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(`${ORIGIN}/**`, store.handler);
  await page.goto(`${ORIGIN}/pages/funnel`, { waitUntil: 'load' });
  return { ctx, page, store, errors };
}
const bubble = (page) => page.evaluate(() => (document.querySelector('#cart-icon-bubble .cart-count-bubble [aria-hidden]') || {}).textContent || '0');
const drawerText = (page) => page.evaluate(() => document.querySelector('cart-drawer .drawer__inner').textContent.replace(/\s+/g, ' ').trim());
const adds = (store) => store.log.filter((e) => e.path === '/cart/add.js' && e.method === 'POST');
const overflow = (page) => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
const texts = (page, selector) => page.locator(selector).allTextContents().then((list) => list.map((t) => t.replace(/\s+/g, ' ').trim()));

// ---- the quiz helpers ----------------------------------------------------------------------------------------------------------
const visibleStep = (page) => page.evaluate(() => Array.from(document.querySelectorAll('[data-quiz-step]')).map((s) => !s.hidden).indexOf(true));
async function answer(page, tag) {
  await page.locator(`[data-quiz-step]:not([hidden]) input[value="${tag}"]`).check();
  await page.locator('[data-quiz-next]').click();
}
async function takeQuiz(page, tags) {
  for (const tag of tags) await answer(page, tag);
}
const resultText = (page) => page.evaluate(() => document.querySelector('[data-quiz-result]').textContent.replace(/\s+/g, ' ').trim());

(async () => {
  // ---- the quiz's scoring, in Node --------------------------------------------------------------------------------------------
  const { makeCatalog } = require('./render/funnel_pages.cjs');
  const table = () => {
    const c = makeCatalog();
    return Object.values({ soldOut: c.board.soldOut, freeride: c.board.freeride, park: c.board.park, first: c.board.first, cruiser: c.board.cruiser, plain: c.board.plain }).map((p) => ({
      handle: p.handle,
      available: p.available,
      tags: p.metafields.custom.quiz_tags.value || null,
    }));
  };

  await check('the pick: four matching answers choose that product, and a sold out product with the same tags listed first is skipped', async () => {
    const r = Quiz.recommend(table(), ['beginner', 'groomed', 'value', 'relaxed']);
    eq([r.product.handle, r.score, r.total], ['first-steps', 4, 4], 'pick');
    eq(Quiz.recommend(table(), ['expert', 'park', 'mid', 'precise']).product.handle, 'park-master', 'park');
    eq(Quiz.recommend(table(), ['expert', 'powder', 'premium', 'precise']).product.handle, 'freeride-pro', 'freeride');
  });

  await check('the pick: a tie goes to the product that comes first in the collection', async () => {
    const r = Quiz.recommend(table(), ['expert', 'groomed']);
    eq([r.product.handle, r.score], ['freeride-pro', 1], 'tie');
    eq(Quiz.recommend([...table()].reverse(), ['expert', 'groomed']).product.handle, 'cruiser', 'reversed order');
  });

  await check('the pick: tags are compared trimmed and in lower case', async () => {
    eq(Quiz.recommend(table(), ['intermediate', 'groomed', 'mid', 'relaxed']).product.handle, 'cruiser', 'cruiser carries " Intermediate", "GROOMED", "mid "');
    eq(Quiz.recommend(table(), ['  BEGINNER ', 'Groomed']).product.handle, 'first-steps', 'answers with spaces and capitals');
  });

  await check('the pick: no answer that any product carries is no match, never a guess', async () => {
    eq(Quiz.recommend(table(), ['zzz', 'yyy']), null, 'unknown tags');
    eq(Quiz.recommend(table(), []), null, 'no answers');
    eq(Quiz.recommend(table(), ['', '  ']), null, 'blank answers');
    eq(Quiz.recommend([], ['beginner']), null, 'no products');
    eq(Quiz.recommend([{ handle: 'x', available: true, tags: null }, { handle: 'y', available: true }], ['beginner']), null, 'products with no tags');
    eq(Quiz.recommend(table().map((p) => ({ ...p, available: false })), ['beginner', 'groomed']), null, 'everything sold out');
  });

  await check('the pick: every answer counts, so two questions that give the same tag count twice', async () => {
    eq(Quiz.recommend(table(), ['beginner', 'beginner']).score, 2, 'score');
  });

  const browser = await chromium.launch({ headless: true });

  // ---- the quiz page ----------------------------------------------------------------------------------------------------------
  await check('quiz: it opens on the first question only, as a fieldset with a legend, Next off until an answer is picked, no Back', async () => {
    const { ctx, page, errors } = await boot(browser, 'quiz');
    eq(await page.locator('h1').count(), 1, 'one h1');
    eq(await visibleStep(page), 0, 'visible step');
    eq(await texts(page, '[data-quiz-step]:not([hidden]) legend'), ['How long have you been riding?'], 'question');
    eq(await page.locator('[data-quiz-step]:not([hidden]) fieldset, fieldset[data-quiz-step]:not([hidden])').count(), 1, 'a fieldset');
    eq(await page.locator('[data-quiz-step]').evaluateAll((els) => els.map((e) => getComputedStyle(e).display === 'none')), [false, true, true, true], 'hidden steps are display none');
    eq(await texts(page, '[data-quiz-progress]'), ['Question 1 of 4'], 'progress');
    eq(await page.locator('[data-quiz-next]').isDisabled(), true, 'Next disabled');
    eq(await page.locator('[data-quiz-back]').isHidden(), true, 'Back hidden');
    eq(await page.locator('[data-quiz-step]:not([hidden]) input').evaluateAll((els) => els.map((e) => e.value)), ['beginner', 'intermediate', 'expert'], 'radio values are the bare tags');
    eq(errors, [], 'page errors');
    await ctx.close();
  });

  await check('quiz: an answer enables Next, Next moves on and moves focus to the new question, Back returns with the answer kept', async () => {
    const { ctx, page } = await boot(browser, 'quiz');
    await page.locator('input[value="beginner"]').check();
    eq(await page.locator('[data-quiz-next]').isDisabled(), false, 'Next enabled');
    await page.locator('[data-quiz-next]').click();
    eq(await visibleStep(page), 1, 'step 2');
    eq(await texts(page, '[data-quiz-progress]'), ['Question 2 of 4'], 'progress');
    eq(await page.evaluate(() => [document.activeElement.tagName, document.activeElement.textContent]), ['LEGEND', 'Where do you ride most?'], 'focus');
    eq(await page.locator('[data-quiz-next]').isDisabled(), true, 'Next off again on the new question');
    await page.locator('[data-quiz-back]').click();
    eq(await visibleStep(page), 0, 'back to step 1');
    eq(await page.locator('input[value="beginner"]').isChecked(), true, 'answer kept');
    eq(await page.locator('[data-quiz-next]').isDisabled(), false, 'Next on again');
    await ctx.close();
  });

  await check('quiz: Enter with nothing picked does not move on, and Enter on a picked answer does (keyboard only)', async () => {
    const { ctx, page } = await boot(browser, 'quiz');
    await page.locator('input[value="beginner"]').focus();
    await page.keyboard.press('Enter');
    eq(await visibleStep(page), 0, 'still step 1');
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    eq(await visibleStep(page), 1, 'step 2');
    await ctx.close();
  });

  await check('quiz: the last question says See my match, and four answers show First Steps, never the sold out product listed ahead of it', async () => {
    const { ctx, page } = await boot(browser, 'quiz');
    await takeQuiz(page, ['beginner', 'groomed', 'value']);
    eq(await texts(page, '[data-quiz-next]'), ['See my match'], 'last label');
    await answer(page, 'relaxed');
    const text = await resultText(page);
    ok(text.includes('Your match') && text.includes('First Steps') && text.includes('$699.95') && text.includes('Matches 4 of your 4 answers'), `result: ${text}`);
    ok(!text.includes('Sold Out Wonder'), 'the sold out product was shown');
    eq(await page.locator('[data-quiz-form]').isHidden(), true, 'form hidden');
    eq(await page.evaluate(() => document.activeElement === document.querySelector('[data-quiz-result]')), true, 'focus on the result');
    eq(await page.locator('[data-quiz-result] a').first().getAttribute('href'), '/products/first-steps', 'product link');
    await ctx.close();
  });

  await check('quiz: a different set of answers picks a different product', async () => {
    const { ctx, page } = await boot(browser, 'quiz');
    await takeQuiz(page, ['expert', 'park', 'mid', 'precise']);
    ok((await resultText(page)).includes('Park Master'), 'park master');
    await ctx.close();
  });

  await check('quiz: finishing pushes quiz_complete to the dataLayer and sends a bubbling quiz:complete event, once', async () => {
    const { ctx, page } = await boot(browser, 'quiz');
    await page.evaluate(() => {
      window.__quizEvents = [];
      document.addEventListener('quiz:complete', (e) => window.__quizEvents.push(e.detail.handle));
    });
    await takeQuiz(page, ['beginner', 'groomed', 'value', 'relaxed']);
    eq(await page.evaluate(() => window.dataLayer), [{ event: 'quiz_complete', quiz_result: 'first-steps', matched_answers: 4, total_answers: 4 }], 'dataLayer');
    eq(await page.evaluate(() => window.__quizEvents), ['first-steps'], 'DOM event');
    await ctx.close();
  });

  await check('quiz: the result adds to the cart with the AJAX Cart API and redraws the header and drawer, then stays off (taken once)', async () => {
    const { ctx, page, store } = await boot(browser, 'quiz');
    await takeQuiz(page, ['beginner', 'groomed', 'value', 'relaxed']);
    await page.locator('[data-quiz-result] .funnel-add__button').click();
    await until(async () => (await bubble(page)) === '1', 'the header count');
    eq(adds(store).length, 1, 'add requests');
    eq(JSON.parse(adds(store)[0].body), { items: [{ id: 7003, quantity: 1, properties: { _funnel: 'quiz' } }] }, 'body');
    ok((await drawerText(page)).includes('First Steps'), 'the drawer lists the board');
    eq(await page.locator('[data-quiz-result] [data-message]').textContent(), 'Added to your cart.', 'confirmation');
    eq(await page.locator('[data-quiz-result] .funnel-add__button').isDisabled(), true, 'button stays off');
    eq(store.log.filter((e) => e.path === '/cart' && decodeURIComponent(e.search).includes('sections=cart-icon-bubble,cart-drawer')).length, 1, 'one sections refresh');
    eq(store.log.filter((e) => e.type === 'document').length, 1, 'no navigation');
    await ctx.close();
  });

  await check('quiz: Start over clears every answer, returns to question 1 and a second run shows one result, one add button', async () => {
    const { ctx, page } = await boot(browser, 'quiz');
    await takeQuiz(page, ['beginner', 'groomed', 'value', 'relaxed']);
    await page.locator('[data-quiz-restart]').click();
    eq(await page.locator('[data-quiz-result]').isHidden(), true, 'result hidden');
    eq(await page.locator('[data-quiz-form]').isVisible(), true, 'form back');
    eq(await visibleStep(page), 0, 'step 1');
    eq(await page.locator('input:checked').count(), 0, 'no answer left');
    eq(await texts(page, '[data-quiz-progress]'), ['Question 1 of 4'], 'progress');
    await takeQuiz(page, ['expert', 'powder', 'premium', 'precise']);
    ok((await resultText(page)).includes('Freeride Pro'), 'freeride');
    eq(await page.locator('[data-quiz-result] bundle-add-to-cart').count(), 1, 'one add element');
    await ctx.close();
  });

  await check('quiz: answers nothing in the collection fits give a no match message and a link back, never a product', async () => {
    const { ctx, page } = await boot(browser, 'quiz', { blocks: [{ type: 'question', settings: { question: 'Anything?', options: 'Nothing fits | zzz\nStill nothing | yyy' } }] });
    await takeQuiz(page, ['zzz']);
    const text = await resultText(page);
    ok(text.includes('Nothing in the collection fits those answers.'), text);
    eq(await page.locator('[data-quiz-result] .quiz__card').count(), 0, 'no product card');
    eq(await page.locator('[data-quiz-result] bundle-add-to-cart').count(), 0, 'no add button');
    eq(await page.locator('[data-quiz-result] a.button').getAttribute('href'), '/collections/board-quiz', 'link back');
    eq((await page.evaluate(() => window.dataLayer))[0].quiz_result, 'none', 'dataLayer says none');
    await ctx.close();
  });

  await check('quiz: the answer lines are read by the real Liquid: a line without a tag or a label is dropped, and Windows line ends are fine', async () => {
    const { ctx, page } = await boot(browser, 'quiz', { blocks: [{ type: 'question', settings: { question: 'Q', options: 'Good one | tag-a\r\nno bar here\r\n | notag\r\nlabel only |\r\nAlso good |  tag-b  ' } }] });
    eq(await page.locator('[data-quiz-step] input').evaluateAll((els) => els.map((e) => e.value)), ['tag-a', 'tag-b'], 'radio values');
    eq(await texts(page, '.quiz__option'), ['Good one', 'Also good'], 'labels');
    await ctx.close();
  });

  await check('quiz: what the section prints for the script: every collection product with its id, availability and tags (an empty list for an untagged one)', async () => {
    const { ctx, page } = await boot(browser, 'quiz');
    const list = await page.evaluate(() => JSON.parse(document.querySelector('funnel-quiz').dataset.products));
    eq(list.map((p) => [p.handle, p.id, p.available, p.tags && p.tags.length]), [
      ['sold-out-wonder', 7005, false, 4], ['freeride-pro', 7001, true, 4], ['park-master', 7002, true, 4], ['first-steps', 7003, true, 4], ['cruiser', 7004, true, 4], ['untagged-board', 7006, true, 0],
    ], 'products');
    await ctx.close();
  });

  await check('quiz: markup in a product title, a question or an answer is shown as text and never runs', async () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    const { ctx, page } = await boot(browser, 'quiz', {
      tweak: (c) => {
        c.board.first.title = evil;
      },
      blocks: [{ type: 'question', settings: { question: evil, options: `${evil} | beginner` } }],
    });
    await takeQuiz(page, ['beginner']);
    eq(await page.evaluate(() => window.__pwned === 1), false, 'script ran');
    eq(await page.locator('[data-quiz-result] img[src="x"]').count(), 0, 'an element was made from the title');
    ok((await resultText(page)).includes('<img'), 'the title is visible as text');
    eq(await page.locator('legend img, .quiz__option img').count(), 0, 'an element was made from the question or answer');
    await ctx.close();
  });

  await check('quiz: no JavaScript shows a note and a link to the collection, and hides the quiz', async () => {
    const { ctx, page } = await boot(browser, 'quiz', {}, { jsEnabled: false });
    ok(await page.locator('.quiz__nojs').isVisible(), 'note visible');
    eq(await page.locator('.quiz__nojs a').getAttribute('href'), '/collections/board-quiz', 'link');
    eq(await page.locator('funnel-quiz').isHidden(), true, 'quiz hidden');
    await ctx.close();
  });

  await check('quiz: question and result views fit at 390 and 1280 px with no sideways scroll', async () => {
    for (const width of [390, 1280]) {
      const { ctx, page } = await boot(browser, 'quiz', {}, { viewport: { width, height: 800 } });
      let m = await overflow(page);
      ok(m.scroll <= m.client, `question view at ${width}: ${m.scroll} > ${m.client}`);
      const box = await page.locator('.quiz__option').first().boundingBox();
      ok(box.height >= 44, `an answer row is ${box.height}px tall, under a 44px touch target`);
      await takeQuiz(page, ['beginner', 'groomed', 'value', 'relaxed']);
      m = await overflow(page);
      ok(m.scroll <= m.client, `result view at ${width}: ${m.scroll} > ${m.client}`);
      await ctx.close();
    }
  });

  await check('quiz: with no questions or no collection nothing is printed on the storefront, and the editor gets a hint', async () => {
    const live = await boot(browser, 'quiz', { blocks: [] });
    eq(await live.page.locator('.quiz').count(), 0, 'storefront prints nothing');
    await live.ctx.close();
    const editor = await boot(browser, 'quiz', { blocks: [], designMode: true });
    eq(await editor.page.locator('.quiz__hint').count(), 1, 'editor hint');
    await editor.ctx.close();
  });

  // ---- the listicle ------------------------------------------------------------------------------------------------------------
  await check('listicle: counting up numbers the reasons 1 to 4 in an ordered list, the numbers hidden from screen readers, one h1, a disclosure label', async () => {
    const { ctx, page } = await boot(browser, 'listicle');
    eq(await texts(page, '.listicle__number'), ['1', '2', '3', '4'], 'numbers');
    eq(await page.locator('ol.listicle__list').count(), 1, 'an ordered list');
    eq(await page.locator('ol.listicle__list[reversed]').count(), 0, 'not reversed');
    eq(await page.locator('.listicle__number[aria-hidden="true"]').count(), 4, 'numbers aria-hidden');
    eq(await page.locator('h1').count(), 1, 'one h1');
    eq(await texts(page, '.listicle__label'), ['Advertisement'], 'label');
    eq(await texts(page, 'h2.listicle__reason'), ['Reason one', 'Reason two', 'Reason three', 'Reason four'], 'reasons');
    await ctx.close();
  });

  await check('listicle: counting down numbers them 4 to 1 and marks the list reversed', async () => {
    const { ctx, page } = await boot(browser, 'listicle', { settings: { order: 'down' } });
    eq(await texts(page, '.listicle__number'), ['4', '3', '2', '1'], 'numbers');
    eq(await page.locator('ol.listicle__list[reversed]').count(), 1, 'reversed');
    await ctx.close();
  });

  await check('listicle: the closing button goes to the product and says what the merchant wrote, and is absent with no product', async () => {
    const { ctx, page } = await boot(browser, 'listicle');
    eq([await page.locator('[data-listicle-cta]').getAttribute('href'), (await texts(page, '[data-listicle-cta]'))[0]], ['/products/first-steps', 'See First Steps'], 'closing button');
    await ctx.close();
    const none = await boot(browser, 'listicle', { settings: { product: () => null } });
    eq(await none.page.locator('[data-listicle-cta]').count(), 0, 'no button');
    await none.ctx.close();
  });

  await check('listicle: markup in a reason title is shown as text', async () => {
    const { ctx, page } = await boot(browser, 'listicle', { blocks: [{ type: 'reason', settings: { title: '<i>One</i> & two', text: '<p>Body</p>' } }] });
    eq(await texts(page, 'h2.listicle__reason'), ['<i>One</i> & two'], 'title');
    eq(await page.locator('h2.listicle__reason i').count(), 0, 'an element was made');
    await ctx.close();
  });

  await check('listicle: with no reasons nothing is listed and the editor gets a hint', async () => {
    const live = await boot(browser, 'listicle', { blocks: [] });
    eq(await live.page.locator('ol').count(), 0, 'no list');
    await live.ctx.close();
    const editor = await boot(browser, 'listicle', { blocks: [], designMode: true });
    eq(await editor.page.locator('.listicle__hint').count(), 1, 'hint');
    await editor.ctx.close();
  });

  await check('listicle: fits at 390 and 1280 px, no sideways scroll, a reading column no wider than 720px', async () => {
    for (const width of [390, 1280]) {
      const { ctx, page } = await boot(browser, 'listicle', {}, { viewport: { width, height: 800 } });
      const m = await overflow(page);
      ok(m.scroll <= m.client, `overflow at ${width}`);
      const col = await page.locator('.listicle__page').evaluate((e) => e.getBoundingClientRect().width);
      ok(col <= 720.5, `column ${col}px`);
      await ctx.close();
    }
  });

  // ---- the advertorial -----------------------------------------------------------------------------------------------------------
  await check('advertorial: the label comes before the one h1, the article is an article, the quote is a blockquote with its source', async () => {
    const { ctx, page } = await boot(browser, 'advertorial');
    eq(await page.locator('h1').count(), 1, 'one h1');
    eq(await texts(page, '.advertorial__label'), ['Advertorial'], 'label');
    eq(await page.evaluate(() => Boolean(document.querySelector('.advertorial__label').compareDocumentPosition(document.querySelector('h1')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'label before h1');
    eq(await page.locator('article.advertorial__article').count(), 1, 'article');
    eq(await texts(page, '.advertorial__quote blockquote'), ['It rides the way I wanted.'], 'quote');
    eq(await texts(page, '.advertorial__quote figcaption'), ['A reader'], 'source');
    eq(await texts(page, 'h2.advertorial__heading'), ['What changes how a board rides'], 'subheading');
    await ctx.close();
  });

  await check('advertorial: the lead image loads eagerly with high priority, an image block lazily', async () => {
    const { ctx, page } = await boot(browser, 'advertorial', {
      settings: { image: { src: 'https://cdn.example.test/hero.jpg', alt: 'A rider' }, image_caption: 'On the first run' },
      blocks: [{ type: 'image', settings: { image: { src: 'https://cdn.example.test/two.jpg', alt: 'Second' }, caption: 'Later' } }],
    });
    eq(await page.locator('.advertorial__hero img').evaluate((e) => [e.getAttribute('loading'), e.getAttribute('fetchpriority'), e.alt]), ['eager', 'high', 'A rider'], 'lead image');
    eq(await page.locator('.advertorial__figure img').evaluate((e) => [e.getAttribute('loading'), e.alt]), ['lazy', 'Second'], 'block image');
    await ctx.close();
  });

  await check('advertorial: the product bar shows the name, price and button, and sticks to the bottom of the screen while reading, at 390 and 1280', async () => {
    for (const width of [390, 1280]) {
      const { ctx, page } = await boot(browser, 'advertorial', {}, { viewport: { width, height: 800 } });
      const text = (await texts(page, '.advertorial__bar'))[0];
      ok(text.includes('First Steps') && text.includes('$699.95') && text.includes('Add to cart'), `bar text: ${text}`);
      const gap = () => page.evaluate(() => Math.round(window.innerHeight - document.querySelector('.advertorial__bar').getBoundingClientRect().bottom));
      eq(await gap(), 0, `bar gap at the top of the page, ${width}px`);
      await page.evaluate(() => window.scrollTo(0, 600));
      await page.waitForTimeout(60);
      eq(await gap(), 0, `bar gap mid article, ${width}px`);
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      ok(total > 2000, `the page is only ${total}px tall, too short to show anything sticking`);
      await ctx.close();
    }
  });

  await check('advertorial: at the end of the article the bar rests above the footer instead of covering it', async () => {
    const { ctx, page } = await boot(browser, 'advertorial', {}, { viewport: { width: 390, height: 800 } });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(60);
    const r = await page.evaluate(() => ({ bar: document.querySelector('.advertorial__bar').getBoundingClientRect().bottom, footer: document.querySelector('#footer').getBoundingClientRect().top }));
    ok(r.bar <= r.footer + 1, `the bar's bottom ${r.bar} is below the footer's top ${r.footer}`);
    await ctx.close();
  });

  await check('advertorial: the bar adds the product through the AJAX Cart API, tagged with where it was sold, and stays off after', async () => {
    const { ctx, page, store } = await boot(browser, 'advertorial');
    await page.locator('.advertorial__bar .funnel-add__button').click();
    await until(async () => (await bubble(page)) === '1', 'the header count');
    eq(JSON.parse(adds(store)[0].body), { items: [{ id: 7003, quantity: 1, properties: { _funnel: 'advertorial' } }] }, 'body');
    ok((await drawerText(page)).includes('First Steps'), 'drawer');
    eq(await page.locator('.advertorial__bar .funnel-add__button').isDisabled(), true, 'button off');
    eq(store.log.filter((e) => e.type === 'document').length, 1, 'no navigation');
    await ctx.close();
  });

  await check('advertorial: a sold out product gives a disabled Sold out button, and no product gives no bar', async () => {
    const sold = await boot(browser, 'advertorial', { settings: { product: (c) => c.board.soldOut } });
    eq([await sold.page.locator('.advertorial__bar .funnel-add__button').isDisabled(), (await texts(sold.page, '.advertorial__bar .funnel-add__button'))[0]], [true, 'Sold out'], 'sold out');
    await sold.ctx.close();
    const none = await boot(browser, 'advertorial', { settings: { product: () => null } });
    eq(await none.page.locator('.advertorial__bar').count(), 0, 'no bar');
    await none.ctx.close();
  });

  await check('advertorial: the article is a reading column no wider than 720px and fits at 390 and 1280 px with no sideways scroll', async () => {
    for (const width of [390, 1280]) {
      const { ctx, page } = await boot(browser, 'advertorial', {}, { viewport: { width, height: 800 } });
      const m = await overflow(page);
      ok(m.scroll <= m.client, `overflow at ${width}: ${m.scroll} > ${m.client}`);
      const col = await page.locator('.advertorial__page').evaluate((e) => e.getBoundingClientRect().width);
      ok(col <= 720.5, `column ${col}px`);
      await ctx.close();
    }
  });

  // ---- the upsell ----------------------------------------------------------------------------------------------------------------
  await check('upsell: it offers the product with its own price, and shows a was price only when the product really has a higher compare at price', async () => {
    const { ctx, page } = await boot(browser, 'upsell');
    eq(await texts(page, '.upsell__heading'), ['Goes well with this'], 'heading');
    eq([(await texts(page, '.upsell__name'))[0], await page.locator('.upsell__name a').getAttribute('href')], ['Ski Wax', '/products/ski-wax'], 'name');
    eq(await texts(page, '.upsell__price'), ['$9.95Regular price $12.95'], 'price, then the was price with a label for screen readers');
    eq(await page.locator('.upsell__was').count(), 1, 'was price');
    await ctx.close();
    const flat = await boot(browser, 'upsell', { offer: (c) => c.waxNoSaving });
    eq(await texts(flat.page, '.upsell__price'), ['$15.00'], 'no invented saving');
    await flat.ctx.close();
  });

  await check('upsell: the button adds the offer, redraws the header and drawer, sends cart:added, and stays off so it is taken once', async () => {
    const { ctx, page, store } = await boot(browser, 'upsell');
    await page.evaluate(() => {
      window.__added = [];
      document.addEventListener('cart:added', (e) => window.__added.push(e.detail.items));
    });
    await page.locator('.upsell .funnel-add__button').click();
    await until(async () => (await bubble(page)) === '1', 'the header count');
    eq(JSON.parse(adds(store)[0].body), { items: [{ id: 7101, quantity: 1, properties: { _funnel: 'upsell' } }] }, 'body');
    ok((await drawerText(page)).includes('Ski Wax'), 'drawer');
    eq(await page.evaluate(() => window.__added), [[{ id: 7101, quantity: 1, properties: { _funnel: 'upsell' } }]], 'cart:added');
    eq(await page.locator('.upsell .funnel-add__button').isDisabled(), true, 'button off');
    await page.locator('.upsell .funnel-add__button').click({ force: true, timeout: 500 }).catch(() => {});
    await page.waitForTimeout(150);
    eq(adds(store).length, 1, 'add requests after a second click');
    await ctx.close();
  });

  await check('upsell: an add the store refuses shows its words, leaves the cart and header alone and keeps the button usable', async () => {
    const { ctx, page, store } = await boot(browser, 'upsell');
    store.variants[7101].stock = 0;
    await page.locator('.upsell .funnel-add__button').click();
    await until(async () => (await page.locator('.upsell [data-message]').textContent()) !== '', 'the message');
    eq(await page.locator('.upsell [data-message]').textContent(), 'Sorry, Ski Wax is sold out.', 'store text');
    eq(await bubble(page), '0', 'header');
    eq(await page.locator('.upsell .funnel-add__button').isDisabled(), false, 'button usable again');
    await ctx.close();
  });

  await check('upsell: it is hidden when the offer is the page\'s own product, and when it is already in the cart (unless the setting is off)', async () => {
    const own = await boot(browser, 'upsell', { product: (c) => c.wax });
    eq(await own.page.locator('.upsell').count(), 0, 'own product');
    await own.ctx.close();
    const inCart = await boot(browser, 'upsell', { cartItems: [{ product_id: 16101 }] });
    eq(await inCart.page.locator('.upsell').count(), 0, 'already in the cart');
    await inCart.ctx.close();
    const forced = await boot(browser, 'upsell', { cartItems: [{ product_id: 16101 }], settings: { hide_if_in_cart: false } });
    eq(await forced.page.locator('.upsell').count(), 1, 'shown when the setting is off');
    await forced.ctx.close();
  });

  await check('upsell: with no product chosen it reads the page product\'s upsell_offer metafield, and with neither it prints nothing', async () => {
    const meta = await boot(browser, 'upsell', {
      offer: () => null,
      tweak: (c) => {
        c.board.first.metafields.custom.upsell_offer = { value: c.wax };
      },
    });
    eq((await texts(meta.page, '.upsell__name'))[0], 'Ski Wax', 'from the metafield');
    await meta.ctx.close();
    const none = await boot(browser, 'upsell', { offer: () => null });
    eq(await none.page.locator('.upsell').count(), 0, 'nothing');
    await none.ctx.close();
    const editor = await boot(browser, 'upsell', { offer: () => null, designMode: true });
    eq(await editor.page.locator('.upsell__hint').count(), 1, 'editor hint');
    await editor.ctx.close();
  });

  await check('upsell: a sold out offer gives a disabled Sold out button', async () => {
    const { ctx, page } = await boot(browser, 'upsell', { offer: (c) => c.board.soldOut });
    eq([await page.locator('.upsell .funnel-add__button').isDisabled(), (await texts(page, '.upsell .funnel-add__button'))[0]], [true, 'Sold out'], 'button');
    await ctx.close();
  });

  await check('upsell: markup in the offer\'s title is shown as text', async () => {
    const { ctx, page } = await boot(browser, 'upsell', {
      tweak: (c) => {
        c.wax.title = '<b>Wax</b> & more';
      },
    });
    eq((await texts(page, '.upsell__name'))[0], '<b>Wax</b> & more', 'title');
    eq(await page.locator('.upsell__name b').count(), 0, 'an element was made');
    await ctx.close();
  });

  await check('upsell: without JavaScript the form still posts the variant and the source to /cart/add', async () => {
    const { ctx, page } = await boot(browser, 'upsell', {}, { jsEnabled: false });
    const form = await page.locator('.upsell form').evaluate((f) => ({ action: f.getAttribute('action'), method: f.method, fields: Array.from(f.querySelectorAll('input')).map((i) => [i.name, i.value]) }));
    eq(form, { action: '/cart/add', method: 'post', fields: [['id', '7101'], ['properties[_funnel]', 'upsell']] }, 'form');
    await ctx.close();
  });

  await check('upsell: one column at 390px, three at 1280px, no sideways scroll, the button as tall as a touch target', async () => {
    for (const [width, columns] of [[390, 1], [1280, 3]]) {
      const { ctx, page } = await boot(browser, 'upsell', {}, { viewport: { width, height: 800 } });
      const m = await overflow(page);
      ok(m.scroll <= m.client, `overflow at ${width}`);
      eq(await page.locator('.upsell__card').evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length), columns, `columns at ${width}`);
      const h = (await page.locator('.upsell .funnel-add__button').boundingBox()).height;
      ok(h >= 44, `button ${h}px tall`);
      await ctx.close();
    }
  });

  await check('the shared add button: its markup carries the endpoints, the section ids, the line and its texts', async () => {
    const { ctx, page } = await boot(browser, 'upsell');
    const a = await page.evaluate(() => {
      const el = document.querySelector('.upsell bundle-add-to-cart');
      return { add: el.dataset.addUrl, sections: el.dataset.sections, sectionsUrl: el.dataset.sectionsUrl, once: el.hasAttribute('data-once'), items: JSON.parse(el.dataset.items), added: el.dataset.addedText, live: !!el.querySelector('[data-message][role="status"][hidden]') };
    });
    eq(a, { add: '/cart/add.js', sections: 'cart-icon-bubble,cart-drawer', sectionsUrl: '/cart', once: true, items: [{ id: 7101, quantity: 1, properties: { _funnel: 'upsell' } }], added: 'Added to your cart.', live: true }, 'attributes');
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
void QUESTIONS;
