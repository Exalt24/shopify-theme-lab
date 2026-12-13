/*
  <bundle-add-to-cart>: adds a bundle to the cart without leaving the page.

  1. AJAX Cart API: POST <cart>/add.js with a JSON body { items: [...] }. The items come from the data-items attribute
     the section prints (JSON, HTML-escaped), so the section decides what is sold and this file only sends it. A 422
     (sold out, or all of the stock already in the cart) is shown next to the button. A 422 can also mean a partial
     add (several lines, or a quantity above the stock), so the cart views are redrawn after a 422 as well.
  2. Section Rendering API: after an add, GET <cart>?sections=cart-icon-bubble,cart-drawer returns the
     re-rendered sections as HTML strings. Only the target node of each (the header count, the drawer's inner panel) is
     replaced, and only when its markup changed, so nothing else on the page is touched and nothing reloads.

  A custom element like <sale-countdown>, so the theme editor's section re-render (which swaps the DOM without running
  page-load JavaScript again) calls connectedCallback on the new node and disconnectedCallback on the old one. The old
  node removes its listener and aborts its request, so a re-rendered section never adds twice.

  The button is locked only while the cart write is in flight (a second submit during it is ignored). The refresh that
  follows is separate and abortable: a newer refresh aborts the one before it, so a slow older response can never paint
  over a newer cart.

  With no JavaScript, or with items it cannot read, the form posts to /cart/add as the theme's own form does.

  Two additions for the funnel sections (quiz result, upsell, advertorial bar), which reuse this element:
  - a successful add dispatches a bubbling "cart:added" CustomEvent from the element ({ detail: { items } }), so a page
    can count an add as a conversion (the A/B test element listens for it) without knowing which section added;
  - an element with the data-once attribute keeps its button disabled after a successful add, so an upsell is taken once.
*/
if (!customElements.get('bundle-add-to-cart')) {
  // Where each section's HTML goes. LEGACY THEME COPY of assets/bundle-add-to-cart.js: the only change against the Dawn
  // overlay's script is this table (the two sections of legacy-theme/sections, not Dawn's cart-icon-bubble and
  // cart-drawer). tests/legacy_bundle_cart.test.cjs fails if any other line drifts from the original.
  const TARGETS = {
    'header-cart': { selector: '#HeaderCartLink', source: '#HeaderCartLink' },
    'cart-summary': { selector: '#CartSummary', source: '#CartSummary' },
  };

  class BundleAddToCart extends HTMLElement {
    constructor() {
      super();
      this.busy = false;
      this.done = false;
      this.refreshing = null;
      this.onSubmit = (event) => {
        // The section may have changed data-items since the page loaded (the landing page's pack picker does), so read it again.
        this.items = this.readItems();
        // Items it cannot read: leave the event alone and let the form post the normal way.
        if (!this.items) return;
        event.preventDefault();
        this.add();
      };
    }

    connectedCallback() {
      this.form = this.querySelector('form');
      this.button = this.querySelector('[type="submit"]');
      this.message = this.querySelector('[data-message]');
      this.items = this.readItems();
      this.addUrl = this.dataset.addUrl || '/cart/add.js';
      this.sectionsUrl = this.dataset.sectionsUrl || '/cart';
      this.sectionIds = (this.dataset.sections || '').split(',').map((id) => id.trim()).filter(Boolean);
      if (this.form) this.form.addEventListener('submit', this.onSubmit);
    }

    disconnectedCallback() {
      if (this.form) this.form.removeEventListener('submit', this.onSubmit);
      if (this.refreshing) this.refreshing.abort();
      this.refreshing = null;
    }

    readItems() {
      try {
        const items = JSON.parse(this.dataset.items || '');
        const valid =
          Array.isArray(items) &&
          items.length > 0 &&
          items.every((item) => item && /^\d+$/.test(String(item.id)) && Number.isInteger(item.quantity) && item.quantity > 0);
        return valid ? items : null;
      } catch (error) {
        return null;
      }
    }

    async add() {
      if (this.busy) return;
      this.busy = true;
      this.setBusy(true);
      this.showMessage('');
      let outcome = 'failed';
      try {
        const response = await fetch(this.addUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ items: this.items }),
        });
        // A 422 carries { status, message, description }. Anything else (a rate limit page, a 500) is not JSON.
        const body = await response.json().catch(() => null);
        if (response.ok) {
          outcome = 'added';
          if (this.hasAttribute('data-once')) this.done = true;
          this.dispatchEvent(new CustomEvent('cart:added', { bubbles: true, detail: { items: this.items } }));
        } else {
          this.showMessage((body && (body.description || body.message)) || this.dataset.errorText, 'error');
          if (response.status === 422) outcome = 'refused';
        }
      } catch (error) {
        this.showMessage(this.dataset.errorText, 'error');
      } finally {
        this.busy = false;
        this.setBusy(false);
      }
      if (!this.isConnected || outcome === 'failed') return;
      // A 422 can still have changed the cart: with several lines, or a quantity above the stock, Shopify adds what it
      // can and reports the rest (measured on the development store). So a refused add redraws the cart from the server
      // too, quietly: the error stays on screen and the drawer is not opened.
      await this.refresh(outcome === 'added');
    }

    async refresh(announce = true) {
      if (this.refreshing) this.refreshing.abort();
      const controller = new AbortController();
      this.refreshing = controller;
      try {
        // No Accept header on purpose: asked for application/json, /cart answers with the cart's own JSON and not the
        // sections (found by the run against the development store, 2026-12-01).
        const response = await fetch(`${this.sectionsUrl}?sections=${encodeURIComponent(this.sectionIds.join(','))}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`sections ${response.status}`);
        const sections = await response.json();
        // A newer refresh (or removal from the page) aborted this one while the body was still arriving.
        if (controller.signal.aborted) return;
        // A reply with none of the requested sections in it (the wrong endpoint, a theme without them) is a failure,
        // not a success with nothing painted.
        if (this.paint(sections) === 0) throw new Error('no section in the reply');
        if (!announce) return;
        this.showMessage(this.dataset.addedText, 'success');
        const drawer = document.querySelector('cart-drawer');
        if (drawer && typeof drawer.open === 'function') drawer.open();
      } catch (error) {
        if (error.name === 'AbortError') return;
        if (announce) this.showMessage(this.dataset.refreshErrorText, 'error');
      } finally {
        if (this.refreshing === controller) this.refreshing = null;
      }
    }

    paint(sections) {
      let found = 0;
      for (const id of this.sectionIds) {
        const html = sections && sections[id];
        const where = TARGETS[id];
        if (typeof html !== 'string' || !where) continue;
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        const source = parsed.querySelector(where.source);
        const target = document.querySelector(where.selector);
        if (!source || !target) continue;
        found += 1;
        if (target.innerHTML.trim() !== source.innerHTML.trim()) target.innerHTML = source.innerHTML;
        if (id === 'cart-drawer') {
          // The empty and the filled drawer differ by a class on the <cart-drawer> element itself.
          const fresh = parsed.querySelector('cart-drawer');
          const drawer = target.closest('cart-drawer');
          if (fresh && drawer) drawer.classList.toggle('is-empty', fresh.classList.contains('is-empty'));
        }
      }
      return found;
    }

    setBusy(on) {
      if (!this.button) return;
      this.button.disabled = on || this.done;
      if (on) this.button.setAttribute('aria-busy', 'true');
      else this.button.removeAttribute('aria-busy');
    }

    showMessage(text, state) {
      if (!this.message) return;
      // textContent, never HTML: the text of an error comes from a response.
      this.message.textContent = text || '';
      this.message.hidden = !text;
      this.message.setAttribute('role', state === 'error' ? 'alert' : 'status');
      if (state) this.message.dataset.state = state;
      else delete this.message.dataset.state;
    }
  }

  customElements.define('bundle-add-to-cart', BundleAddToCart);
}
