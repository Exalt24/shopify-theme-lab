// LIFESPAN: permanent
// Planted defects for the single product landing section: one real defect at a time in the section's Liquid, its script, the add to cart
// element it reuses or its CSS, and tests/landing.test.cjs must go red on each.
//   node tests/landing_mutants.cjs
const path = require('path');
const { runMutants } = require('./render/mutant_runner.cjs');

const LQ = 'sections/landing-product.liquid';
const JS = 'assets/landing-product.js';
const CSS = 'assets/section-landing-product.css';
const BJS = 'assets/bundle-add-to-cart.js';

const mutants = [
  // the saving and the price each
  ['liquid: the saving is not floored to a whole percent', LQ, 'divided_by: full_price | floor', 'divided_by: full_price'],
  ['liquid: the saving is measured against the largest pack, not the smallest', LQ, 'or pack_count < unit_base_count', 'or pack_count > unit_base_count'],
  ['liquid: a saving of zero percent is printed', LQ, 'if save_percent > 0', 'if save_percent >= 0'],
  ['liquid: the full price ignores how many units the pack holds', LQ, 'assign full_price = unit_base | times: pack_count', 'assign full_price = unit_base'],
  ['liquid: the price each is the pack price', LQ, 'assign each_money = variant.price | divided_by: pack_count | floor | money', 'assign each_money = variant.price | money'],
  ['liquid: the 1 pack gets a price each and a saving too', LQ, 'if pack_count > 1 and unit_base > 0', 'if pack_count > 0 and unit_base > 0'],
  ['liquid: the unit count is read from the last word of the title', LQ, "assign first_word = variant.option1 | split: ' ' | first\n    assign pack_count = first_word | plus: 0\n    if pack_count > 0 and variant.price > 0", "assign first_word = variant.option1 | split: ' ' | last\n    assign pack_count = first_word | plus: 0\n    if pack_count > 0 and variant.price > 0"],
  // the picker
  ['liquid: the first pack is ticked even when it is sold out', LQ, '{% if variant.id == selected.id %}', '{% if forloop.first %}'],
  ['liquid: a sold out pack can be chosen', LQ, '{% unless variant.available %}\n                          disabled\n                        {% endunless %}', ''],
  ['liquid: the sold out note is not printed', LQ, '{%- unless variant.available -%}\n                          <span class="landing__pack-out">', '{%- unless true -%}\n                          <span class="landing__pack-out">'],
  ['liquid: the radios do not share the name id, so the form does not post the choice', LQ, 'name="id"\n                        value="{{ variant.id }}"', 'name="pack"\n                        value="{{ variant.id }}"'],
  ['liquid: the radio value is the title, not the variant id', LQ, 'value="{{ variant.id }}"\n                        class="landing__pack-input"', 'value="{{ variant.title | escape }}"\n                        class="landing__pack-input"'],
  ['liquid: the pack price printed for the script is the first pack price', LQ, 'data-pack-price="{{ variant.price | money | escape }}"', 'data-pack-price="{{ selected.price | money | escape }}"'],
  ['liquid: the compare at price of a pack is printed when it equals the price', LQ, '{% if variant.compare_at_price > variant.price %}{{ variant.compare_at_price | money | escape }}', '{% if variant.compare_at_price >= variant.price %}{{ variant.compare_at_price | money | escape }}'],
  ['liquid: the compare at price shows when it equals the price', LQ, '{% unless selected.compare_at_price > selected.price %} hidden{% endunless %}>{% if selected.compare_at_price > selected.price %}', '{% unless selected.compare_at_price >= selected.price %} hidden{% endunless %}>{% if selected.compare_at_price >= selected.price %}'],
  ['liquid: a product with one variant still gets a picker', LQ, '{%- if pick_count > 1 -%}', '{%- if pick_count > 0 -%}'],
  ['liquid: a pack title is not escaped', LQ, '<span class="landing__pack-title">{{ variant.title | escape }}</span>', '<span class="landing__pack-title">{{ variant.title }}</span>'],
  // the buy button and the line it sends
  ['liquid: the add line starts on the first variant, not the ticked one', LQ, '[{ "id": {{ selected.id | json }}', '[{ "id": {{ offer.variants.first.id | json }}'],
  ['liquid: the add line forgets where it was sold', LQ, '"properties": { "_funnel": "landing" } }]\n{%- endcapture -%}', '"properties": {} }]\n{%- endcapture -%}'],
  ['liquid: the button stays on when the ticked pack is sold out', LQ, 'data-buy-button\n                {% unless selected.available %}\n                  disabled\n                {% endunless %}', 'data-buy-button'],
  ['liquid: the sticky button stays on when the ticked pack is sold out', LQ, 'class="button landing__sticky-button"\n            {% unless selected.available %}\n              disabled\n            {% endunless %}', 'class="button landing__sticky-button"'],
  ['liquid: the sticky bar does not follow the setting', LQ, '{%- if section.settings.show_sticky -%}', '{%- if true -%}'],
  ['liquid: the sticky bar is not hidden at first', LQ, '<div class="landing__sticky" data-sticky hidden>', '<div class="landing__sticky" data-sticky>'],
  ['liquid: the two forms share one id', LQ, "assign sticky_form_id = 'LandingStickyForm-' | append: section.id", "assign sticky_form_id = 'LandingForm-' | append: section.id"],
  // the copy blocks
  ['liquid: the guarantee shows with no text', LQ, '{%- if section.settings.guarantee_text != blank -%}', '{%- if true -%}'],
  ['liquid: the guarantee text is not escaped', LQ, '<p>{{ section.settings.guarantee_text | escape }}</p>', '<p>{{ section.settings.guarantee_text }}</p>'],
  ['liquid: the headline is not escaped', LQ, '{{ section.settings.headline | default: offer.title | escape }}', '{{ section.settings.headline | default: offer.title }}'],
  ['liquid: the headline setting is ignored', LQ, '{{ section.settings.headline | default: offer.title | escape }}', '{{ offer.title | escape }}'],
  ['liquid: a benefit is not escaped', LQ, '<strong>{{ block.settings.title | escape }}</strong>', '<strong>{{ block.settings.title }}</strong>'],
  ['liquid: the FAQ questions are not real details elements', LQ, '<details class="landing__faq-item"', '<div class="landing__faq-item"'],
  ['liquid: the FAQ structured data keeps a tag in the answer', LQ, '"text":{{ block.settings.answer | strip_html | replace', '"text":{{ block.settings.answer | replace'],
  ['liquid: a question can close the structured data script', LQ, '"name":{{ block.settings.question | strip_html | replace: \'<\', \'\' | json }}', '"name":{{ block.settings.question | json }}'],
  ['liquid: the structured data is printed without questions', LQ, '{%- if faqs.size > 0 -%}\n      <div class="landing__faq">', '{%- if true -%}\n      <div class="landing__faq">'],
  ['liquid: the picture loads lazily', LQ, "loading: 'eager',\n              fetchpriority: 'high',", "loading: 'lazy',\n              fetchpriority: 'low',"],
  ['liquid: the page has two h1', LQ, '<h2 class="landing__faq-title">', '<h1 class="landing__faq-title">'],
  // the script
  ['script: a chosen pack does not change the price shown', JS, "if (price) price.textContent = input.dataset.packPrice || '';", ''],
  ['script: the compare at price stays after a pack with none is chosen', JS, 'compare.hidden = !input.dataset.packCompare;', ''],
  ['script: the sticky bar keeps the old pack name', JS, "if (stickyPack) stickyPack.textContent = input.dataset.packTitle || '';", ''],
  ['script: the sticky form keeps the old variant id', JS, 'if (stickyId) stickyId.value = input.value;', ''],
  ['script: the add lines keep the old variant', JS, 'adder.dataset.items = JSON.stringify(items.map((item) => ({ ...item, id: Number(input.value) })));', ''],
  ['script: the add lines lose the property that says where it was sold', JS, '({ ...item, id: Number(input.value) })', '({ id: Number(input.value), quantity: item.quantity })'],
  ['script: the address does not keep the pack', JS, "url.searchParams.set('variant', input.value);", ''],
  ['script: a ticked pack the browser restored is not painted on load', JS, 'if (ticked) this.paint(ticked);', ''],
  ['script: the sticky bar is shown while the buy box is in view', JS, 'this.sticky.hidden = entry.isIntersecting;', 'this.sticky.hidden = !entry.isIntersecting;'],
  ['script: the sticky bar never shows', JS, 'this.sticky.hidden = entry.isIntersecting;', 'this.sticky.hidden = true;'],
  ['script: the observer is not stopped when the element leaves the page', JS, 'if (this.observer) this.observer.disconnect();', ''],
  ['script: the change listener is not removed when the element leaves the page', JS, "this.removeEventListener('change', this.onChange);\n      if (this.observer)", 'if (this.observer)'],
  // the add element they share
  ['add element: items are read once at load, so a chosen pack is never sent', BJS, "// The section may have changed data-items since the page loaded (the landing page's pack picker does), so read it again.\n        this.items = this.readItems();", ''],
  // the CSS
  ['css: the sticky bar is not fixed to the bottom', CSS, '.landing__sticky {\n  position: fixed;', '.landing__sticky {\n  position: absolute;'],
  ['css: the ticked pack has the same border as the others', CSS, '.landing__pack-input:checked + .landing__pack-box {\n  border-width: 0.2rem;', '.landing__pack-input:checked + .landing__pack-box {\n  border-width: 0.1rem;'],
  ['css: no focus ring on the picker', CSS, '.landing__pack-input:focus-visible + .landing__pack-box {\n  outline: 0.3rem solid rgba(var(--color-foreground), 0.6);', '.landing__pack-input:focus-visible + .landing__pack-box {\n  outline: none;'],
  ['css: the page stays one column on a wide screen', CSS, 'grid-template-columns: 1fr 1fr;', 'grid-template-columns: 1fr;'],
  ['css: the compare at price is not struck through', CSS, '.landing__price-was {\n  font-size: 1.8rem;', '.landing__price-was {\n  text-decoration: none;\n  font-size: 1.8rem;'],
];

runMutants(path.join(__dirname, 'landing.test.cjs'), mutants).then((ok) => process.exit(ok ? 0 : 1));
