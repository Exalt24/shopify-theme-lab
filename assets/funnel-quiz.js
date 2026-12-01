/*
  <funnel-quiz>: a multi step product quiz that recommends one product from a table the merchant keeps in metafields.

  The section prints the questions as radio groups (one fieldset per question, every option's value is a tag) and the
  candidate products as JSON in data-products: { id, handle, title, url, price, image, available, tags }, where tags is the
  product's custom.quiz_tags metafield. This file shows one question at a time, collects one tag per question, and on the
  last answer picks the product whose tags match the most answers.

  The pick (recommend): only products that are available are considered; a product's score is the number of answers whose
  tag it carries (tags are compared trimmed and lower case); the highest score wins and a tie goes to the product that comes
  first in the collection, so the merchant orders the table by priority; a best score of zero is no match at all, and the page
  says so instead of recommending something arbitrary.

  The result adds to the cart through <bundle-add-to-cart> (assets/bundle-add-to-cart.js), the same element the bundle block
  uses, so the add is a POST to /cart/add.js and the header count and the cart drawer are redrawn with the Section Rendering API.

  On finishing it pushes { event: 'quiz_complete', quiz_result: <handle or 'none'>, matched_answers, total_answers } to
  window.dataLayer and dispatches a bubbling "quiz:complete" event, which <ab-test> can count as a conversion.
  Without JavaScript the quiz is not shown (the section prints a link to the collection instead).
*/
(function (root) {
  'use strict';

  const norm = (value) => String(value == null ? '' : value).trim().toLowerCase();

  function recommend(products, answers) {
    const wanted = answers.map(norm).filter(Boolean);
    let best = null;
    (products || []).forEach((product, index) => {
      if (!product || !product.available) return;
      const tags = new Set((Array.isArray(product.tags) ? product.tags : []).map(norm));
      const score = wanted.filter((tag) => tags.has(tag)).length;
      if (!best || score > best.score) best = { product, score, index };
    });
    if (!best || best.score === 0) return null;
    return { product: best.product, score: best.score, total: wanted.length };
  }

  if (typeof customElements !== 'undefined' && !customElements.get('funnel-quiz')) {
    class FunnelQuiz extends HTMLElement {
      connectedCallback() {
        this.form = this.querySelector('[data-quiz-form]');
        if (!this.form) return;
        this.steps = Array.from(this.querySelectorAll('[data-quiz-step]'));
        this.progress = this.querySelector('[data-quiz-progress]');
        this.bar = this.querySelector('[data-quiz-bar]');
        this.back = this.querySelector('[data-quiz-back]');
        this.next = this.querySelector('[data-quiz-next]');
        this.result = this.querySelector('[data-quiz-result]');
        this.resultBody = this.querySelector('[data-quiz-result-body]');
        this.products = this.readProducts();
        this.index = 0;
        this.onSubmit = (event) => {
          event.preventDefault();
          this.advance();
        };
        this.onChange = () => this.sync();
        this.onBack = () => this.go(this.index - 1);
        this.onRestart = (event) => {
          if (event.target.closest && event.target.closest('[data-quiz-restart]')) this.restart();
        };
        this.form.addEventListener('submit', this.onSubmit);
        this.form.addEventListener('change', this.onChange);
        if (this.back) this.back.addEventListener('click', this.onBack);
        if (this.result) this.result.addEventListener('click', this.onRestart);
        this.go(0, false);
      }

      disconnectedCallback() {
        if (!this.form) return;
        this.form.removeEventListener('submit', this.onSubmit);
        this.form.removeEventListener('change', this.onChange);
        if (this.back) this.back.removeEventListener('click', this.onBack);
        if (this.result) this.result.removeEventListener('click', this.onRestart);
      }

      readProducts() {
        try {
          const list = JSON.parse(this.dataset.products || '[]');
          return Array.isArray(list) ? list : [];
        } catch (error) {
          return [];
        }
      }

      answerOf(step) {
        const picked = step.querySelector('input[type="radio"]:checked');
        return picked ? picked.value : '';
      }

      sync() {
        const answered = this.answerOf(this.steps[this.index]) !== '';
        this.next.disabled = !answered;
      }

      go(index, focus = true) {
        this.index = Math.max(0, Math.min(this.steps.length - 1, index));
        this.steps.forEach((step, i) => {
          step.hidden = i !== this.index;
        });
        const last = this.index === this.steps.length - 1;
        this.next.textContent = last ? this.dataset.finishLabel : this.dataset.nextLabel;
        if (this.back) this.back.hidden = this.index === 0;
        if (this.progress) {
          this.progress.textContent = (this.dataset.progressText || '')
            .replace('{current}', String(this.index + 1))
            .replace('{total}', String(this.steps.length));
        }
        if (this.bar) this.bar.style.setProperty('--quiz-progress', `${((this.index + 1) / this.steps.length) * 100}%`);
        this.sync();
        if (focus) {
          const legend = this.steps[this.index].querySelector('legend');
          if (legend) legend.focus();
        }
      }

      advance() {
        if (this.answerOf(this.steps[this.index]) === '') return;
        if (this.index < this.steps.length - 1) this.go(this.index + 1);
        else this.finish();
      }

      finish() {
        const answers = this.steps.map((step) => this.answerOf(step));
        const match = recommend(this.products, answers);
        this.form.hidden = true;
        if (this.progress) this.progress.hidden = true;
        if (this.bar && this.bar.parentElement) this.bar.parentElement.hidden = true;
        this.showResult(match, answers.length);
        root.dataLayer = root.dataLayer || [];
        root.dataLayer.push({
          event: 'quiz_complete',
          quiz_result: match ? match.product.handle : 'none',
          matched_answers: match ? match.score : 0,
          total_answers: answers.length,
        });
        this.dispatchEvent(new CustomEvent('quiz:complete', { bubbles: true, detail: { handle: match ? match.product.handle : null } }));
      }

      showResult(match, total) {
        this.resultBody.replaceChildren();
        const el = (tag, className, text) => {
          const node = document.createElement(tag);
          if (className) node.className = className;
          if (text != null) node.textContent = text;
          return node;
        };
        if (!match) {
          this.resultBody.append(el('p', 'quiz__none', this.dataset.noMatchText));
          if (this.dataset.collectionUrl) {
            const link = el('a', 'button', this.dataset.collectionLabel);
            link.href = this.dataset.collectionUrl;
            this.resultBody.append(link);
          }
        } else {
          const product = match.product;
          const card = el('div', 'quiz__card');
          if (product.image) {
            const media = el('div', 'quiz__media');
            const img = document.createElement('img');
            img.src = product.image;
            img.alt = '';
            img.loading = 'lazy';
            media.append(img);
            card.append(media);
          }
          const text = el('div', 'quiz__card-text');
          const title = el('h3', 'quiz__product');
          const link = el('a', '', product.title);
          link.href = product.url;
          title.append(link);
          text.append(title, el('p', 'quiz__price', product.price));
          text.append(
            el('p', 'quiz__why', (this.dataset.matchText || '').replace('{matched}', String(match.score)).replace('{total}', String(total)))
          );
          text.append(this.addButton(product));
          card.append(text);
          this.resultBody.append(card);
        }
        const again = el('button', 'quiz__restart link', this.dataset.restartLabel);
        again.type = 'button';
        again.setAttribute('data-quiz-restart', '');
        this.resultBody.append(again);
        this.result.hidden = false;
        this.result.focus();
      }

      // The same element the bundle block uses, built with the data its constructor reads when it is connected.
      addButton(product) {
        const add = document.createElement('bundle-add-to-cart');
        add.className = 'funnel-add';
        add.setAttribute('data-once', '');
        add.dataset.addUrl = this.dataset.addUrl || '/cart/add.js';
        add.dataset.sectionsUrl = this.dataset.sectionsUrl || '/cart';
        add.dataset.sections = this.dataset.sections || 'cart-icon-bubble,cart-drawer';
        add.dataset.items = JSON.stringify([{ id: product.id, quantity: 1, properties: { _funnel: 'quiz' } }]);
        add.dataset.addedText = this.dataset.addedText || '';
        add.dataset.errorText = this.dataset.errorText || '';
        add.dataset.refreshErrorText = this.dataset.refreshErrorText || '';
        const form = document.createElement('form');
        form.method = 'post';
        form.action = this.dataset.addFormUrl || '/cart/add';
        for (const [name, value] of [['id', product.id], ['properties[_funnel]', 'quiz']]) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = String(value);
          form.append(input);
        }
        const button = document.createElement('button');
        button.type = 'submit';
        button.name = 'add';
        button.className = 'button funnel-add__button';
        button.textContent = this.dataset.addLabel;
        form.append(button);
        const message = document.createElement('p');
        message.className = 'funnel-add__message';
        message.setAttribute('data-message', '');
        message.setAttribute('role', 'status');
        message.hidden = true;
        add.append(form, message);
        return add;
      }

      restart() {
        this.result.hidden = true;
        this.resultBody.replaceChildren();
        this.form.reset();
        this.form.hidden = false;
        if (this.progress) this.progress.hidden = false;
        if (this.bar && this.bar.parentElement) this.bar.parentElement.hidden = false;
        this.go(0);
      }
    }
    customElements.define('funnel-quiz', FunnelQuiz);
  }

  const api = { recommend, norm };
  root.ThemeLabQuiz = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
