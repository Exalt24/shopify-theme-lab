// LIFESPAN: permanent
// Planted defects for the four funnel page types: one real defect at a time in the quiz script, the add to cart element they share,
// the sections' Liquid, the shared snippet or a section's CSS, and tests/funnel.test.cjs must go red on each.
//   node tests/funnel_mutants.cjs
const path = require('path');
const { runMutants } = require('./render/mutant_runner.cjs');

const QJS = 'assets/funnel-quiz.js';
const BJS = 'assets/bundle-add-to-cart.js';
const QUIZ = 'sections/funnel-quiz.liquid';
const LIST = 'sections/funnel-listicle.liquid';
const ADV = 'sections/funnel-advertorial.liquid';
const UP = 'sections/funnel-upsell.liquid';
const SNIP = 'snippets/funnel-add-to-cart.liquid';

const mutants = [
  // the quiz's pick and its page
  ['quiz: a tie goes to the later product, not the first in the collection', QJS, 'score > best.score', 'score >= best.score'],
  ['quiz: a sold out product can be recommended', QJS, 'if (!product || !product.available) return;', 'if (!product) return;'],
  ['quiz: a best score of zero still recommends a product', QJS, 'if (!best || best.score === 0) return null;', 'if (!best) return null;'],
  ['quiz: tags are compared case sensitively', QJS, "String(value == null ? '' : value).trim().toLowerCase()", "String(value == null ? '' : value).trim()"],
  ['quiz: tags are not trimmed', QJS, "String(value == null ? '' : value).trim().toLowerCase()", "String(value == null ? '' : value).toLowerCase()"],
  ['quiz: two answers with the same tag count once', QJS, 'const wanted = answers.map(norm).filter(Boolean);', 'const wanted = [...new Set(answers.map(norm).filter(Boolean))];'],
  ['quiz: Next is on before an answer is picked', QJS, 'this.next.disabled = !answered;', 'this.next.disabled = false;'],
  ['quiz: the progress text is one behind', QJS, ".replace('{current}', String(this.index + 1))", ".replace('{current}', String(this.index))"],
  ['quiz: Start over leaves the old answers ticked', QJS, 'this.form.reset();', ''],
  ['quiz: focus does not move to the new question', QJS, 'if (legend) legend.focus();', ''],
  ['quiz: focus does not move to the result', QJS, 'this.result.focus();', ''],
  ['quiz: a product title is written as HTML', QJS, 'if (text != null) node.textContent = text;', 'if (text != null) node.innerHTML = text;'],
  ['quiz: the dataLayer event has another name', QJS, "event: 'quiz_complete',\n          quiz_result", "event: 'quiz_done',\n          quiz_result"],
  ['quiz: the quiz:complete event is never sent', QJS, "this.dispatchEvent(new CustomEvent('quiz:complete'", "void (new CustomEvent('quiz:complete'"],
  ['quiz: the add line forgets where it was sold', QJS, "properties: { _funnel: 'quiz' } }]);", 'properties: {} }]);'],
  ['quiz: the add button can be used twice', QJS, "add.setAttribute('data-once', '');", ''],
  ['quiz: the add goes to the form endpoint, not the AJAX one', QJS, "add.dataset.addUrl = this.dataset.addUrl || '/cart/add.js';", "add.dataset.addUrl = '/cart/add';"],
  ['quiz: the cart sections are not asked for', QJS, "add.dataset.sections = this.dataset.sections || 'cart-icon-bubble,cart-drawer';", "add.dataset.sections = '';"],
  ['quiz: the add line carries the handle, not the variant id', QJS, 'JSON.stringify([{ id: product.id,', 'JSON.stringify([{ id: product.handle,'],
  ['quiz: the match text says zero', QJS, ".replace('{matched}', String(match.score))", ".replace('{matched}', '0')"],
  ['quiz: the product link goes nowhere', QJS, 'link.href = product.url;', "link.href = '#';"],
  ['quiz: the questions stay on screen under the result', QJS, 'this.form.hidden = true;', ''],
  ['quiz: no link back when nothing matches', QJS, 'if (this.dataset.collectionUrl) {', 'if (false) {'],
  ['quiz: Start over leaves the form hidden', QJS, 'this.form.hidden = false;', ''],
  ['quiz: answer lines are split on the wrong character', QUIZ, "| split: '|'", "| split: ','"],
  ['quiz: an answer tag keeps its spaces', QUIZ, '{%- assign option_tag = parts[1] | strip -%}', '{%- assign option_tag = parts[1] -%}'],
  ['quiz: every product is printed as available', QUIZ, '"available": {{ product.available | json }}', '"available": true'],
  ['quiz: the product tags are not printed', QUIZ, '"tags": {{ tags_json }}', '"tags": []'],
  ['quiz: the product id printed is not the variant id', QUIZ, '"id": {{ variant.id | json }},', '"id": {{ product.id | json }},'],
  ['quiz: a question is not escaped', QUIZ, '{{ question.settings.question | escape }}', '{{ question.settings.question }}'],
  ['quiz: an answer is not escaped', QUIZ, '<span>{{ option_label | escape }}</span>', '<span>{{ option_label }}</span>'],
  ['quiz: the no JavaScript style that hides the quiz is gone', QUIZ, '<style>#Quiz-{{ section.id }} funnel-quiz { display: none; }</style>', ''],
  ['quiz: the link to the collection is not printed', QUIZ, 'data-collection-url="{{ section.settings.collection.url }}"', 'data-collection-url=""'],
  ['quiz: the heading is an h2', QUIZ, '<h1 class="quiz__heading">', '<h2 class="quiz__heading">'],
  ['quiz: a quiz with no questions is printed anyway', QUIZ, '{%- if ready -%}', '{%- if true -%}'],
  ['quiz: the question cannot take focus', QUIZ, '<legend class="quiz__question" tabindex="-1">', '<legend class="quiz__question">'],
  ['quiz: every question shares one radio group', QUIZ, 'name="quiz-{{ section.id }}-{{ question_number }}"', 'name="quiz-{{ section.id }}"'],
  // the listicle
  ['listicle: counting down still counts up', LIST, '{%- assign number = forloop.rindex -%}', '{%- assign number = forloop.index -%}'],
  ['listicle: the list is not marked reversed when it counts down', LIST, '{% if counting_down %} reversed{% endif %}', ''],
  ['listicle: the numbers are read out as well as the list position', LIST, '<span class="listicle__number" aria-hidden="true">', '<span class="listicle__number">'],
  ['listicle: a reason title is not escaped', LIST, '{{ block.settings.title | escape }}', '{{ block.settings.title }}'],
  ['listicle: the closing button goes nowhere', LIST, '<a href="{{ offer.url }}" class="button" data-listicle-cta>', '<a href="#" class="button" data-listicle-cta>'],
  ['listicle: the headline is an h2', LIST, '<h1 class="listicle__title">', '<h2 class="listicle__title">'],
  ['listicle: the disclosure label is never printed', LIST, '{%- if section.settings.label != blank -%}\n        <p class="listicle__label">', '{%- if false -%}\n        <p class="listicle__label">'],
  ['listicle: an unordered list instead of an ordered one', LIST, '<ol class="listicle__list"', '<ul class="listicle__list"'],
  ['listicle: the numbering setting is read the wrong way round', LIST, "if section.settings.order == 'down'", "if section.settings.order == 'up'"],
  ['listicle: the reading column has no width limit', 'assets/section-funnel-listicle.css', '.listicle__page {\n  max-width: 72rem;', '.listicle__page {'],
  // the advertorial
  ['advertorial: the disclosure label is never printed', ADV, '{%- if section.settings.label != blank -%}\n          <p class="advertorial__label">', '{%- if false -%}\n          <p class="advertorial__label">'],
  ['advertorial: the headline is an h2', ADV, '<h1 class="advertorial__title">', '<h2 class="advertorial__title">'],
  ['advertorial: the bar does not stick', 'assets/section-funnel-advertorial.css', 'position: sticky;\n  bottom: 0;', 'position: static;\n  bottom: 0;'],
  ['advertorial: the bar button can be used twice', ADV, 'once: true,', 'once: false,'],
  ['advertorial: the add is tagged as another page', ADV, "source: 'advertorial',", "source: 'upsell',"],
  ['advertorial: the lead image is lazy', ADV, "loading: 'eager',", "loading: 'lazy',"],
  ['advertorial: the lead image loses its alt text', ADV, 'alt: section.settings.image.alt', "alt: ''"],
  ['advertorial: the bar is never printed', ADV, '{%- if offer != blank -%}\n      <aside', '{%- if false -%}\n      <aside'],
  ['advertorial: the article has no width limit', 'assets/section-funnel-advertorial.css', '.advertorial__page {\n  max-width: 72rem;', '.advertorial__page {'],
  ['advertorial: the quote is not a blockquote', ADV, '<blockquote><p>{{ block.settings.text | escape }}</p></blockquote>', '<div><p>{{ block.settings.text | escape }}</p></div>'],
  ['advertorial: the article is a div', ADV, '<article class="advertorial__article">', '<div class="advertorial__article">'],
  // the upsell
  ['upsell: the page\'s own product is offered to itself', UP, 'if show and product != blank and offer.id == product.id', 'if false'],
  ['upsell: an offer already in the cart is shown again', UP, 'if already.size > 0', 'if false'],
  ['upsell: the cart is searched by the wrong field', UP, "where: 'product_id', offer.id", "where: 'id', offer.id"],
  ['upsell: the metafield offer is not read', UP, 'assign offer = product.metafields.custom.upsell_offer.value', 'assign offer = blank'],
  ['upsell: a saving is shown when there is none', UP, '{%- if saving > 0 -%}\n              <s class="upsell__was">', '{%- if true -%}\n              <s class="upsell__was">'],
  ['upsell: the add is tagged as another page', UP, "source: 'upsell',", "source: 'advertorial',"],
  ['upsell: the hide when in cart setting is ignored', UP, 'if show and section.settings.hide_if_in_cart', 'if show'],
  ['upsell: the button can be used twice', UP, 'once: true,', 'once: false,'],
  ['upsell: the offer\'s title is not escaped', UP, '<a href="{{ offer.url }}">{{ offer.title | escape }}</a></p>', '<a href="{{ offer.url }}">{{ offer.title }}</a></p>'],
  ['upsell: one column at every width', 'assets/section-funnel-upsell.css', 'grid-template-columns: 16rem 1fr 22rem;', 'grid-template-columns: 1fr;'],
  // the shared button
  ['button: a sold out product has a live button', SNIP, '{% unless can_buy %}\n        disabled\n      {% endunless %}', ''],
  ['button: the wrong cart sections are asked for', SNIP, 'data-sections="cart-icon-bubble,cart-drawer"', 'data-sections="cart-icon,cart-drawer"'],
  ['button: the form loses the source field, so the no JavaScript add forgets where it was sold', SNIP, '<input type="hidden" name="properties[_funnel]" value="{{ source | escape }}">', ''],
  ['button: the line quantity is zero', SNIP, '"quantity": 1', '"quantity": 0'],
  ['button: the add endpoint loses its .js', SNIP, 'data-add-url="{{ routes.cart_add_url }}.js"', 'data-add-url="{{ routes.cart_add_url }}"'],
  ['button: the once flag is never printed', SNIP, '{% if once %}\n    data-once\n  {% endif %}', ''],
  ['button: the AJAX line forgets where it was sold', SNIP, '"_funnel": {{ source | json }}', '"_funnel": "x"'],
  // the add to cart element they share
  ['element: data-once is ignored', BJS, "if (this.hasAttribute('data-once')) this.done = true;", ''],
  ['element: the button comes back on after an add even with data-once', BJS, 'this.button.disabled = on || this.done;', 'this.button.disabled = on;'],
  ['element: cart:added is never sent', BJS, "this.dispatchEvent(new CustomEvent('cart:added', { bubbles: true, detail: { items: this.items } }));", ''],
  ['element: cart:added does not bubble', BJS, "{ bubbles: true, detail: { items: this.items } }", "{ bubbles: false, detail: { items: this.items } }"],
  ['element: cart:added carries no items', BJS, 'detail: { items: this.items } }', 'detail: {} }'],
];

runMutants(path.join(__dirname, 'funnel.test.cjs'), mutants).then((ok) => process.exit(ok ? 0 : 1));
