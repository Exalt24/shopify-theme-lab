/*
  <landing-product>: the pack picker and the sticky bar of sections/landing-product.liquid.

  The server prints everything the page needs (each pack is a radio with its own price, compare at price and title in data
  attributes, already formatted by Shopify's money filter), so this file formats nothing and decides no price.

  1. Choosing a pack redraws the price (and the struck compare at price when there is one), the sticky bar's pack and price, and
     points both add to cart elements at that variant: their data-items (read again by <bundle-add-to-cart> at every submit) and
     the sticky form's hidden id. The address gets ?variant=<id> through history.replaceState, so a reload or a shared link keeps
     the pack. The radios are real form inputs named id, so with no JavaScript the main form still posts the chosen pack.
  2. The sticky bar is shown while the main add to cart button is off screen (an IntersectionObserver, no scroll listener) and hidden
     while it is on screen. Without IntersectionObserver or without JavaScript it stays hidden and the main button is the only one.

  A custom element, so the theme editor's section re-render calls connectedCallback on the new node and disconnectedCallback on
  the old one, which removes its listener and its observer.
*/
if (!customElements.get('landing-product')) {
  class LandingProduct extends HTMLElement {
    constructor() {
      super();
      this.onChange = (event) => {
        const input = event.target;
        if (input && input.matches && input.matches('[data-pack]')) this.choose(input);
      };
    }

    connectedCallback() {
      this.sticky = this.querySelector('[data-sticky]');
      this.addEventListener('change', this.onChange);
      // A browser can restore a ticked radio that is not the one the page was printed with (a reload, the Back button).
      const ticked = this.querySelector('[data-pack]:checked');
      if (ticked) this.paint(ticked);
      // The button, not the whole buy box: on a phone the box is taller than what is left of the page, so it never left the screen.
      const button = this.querySelector('[data-buy-button]');
      if (this.sticky && button && 'IntersectionObserver' in window) {
        this.observer = new IntersectionObserver((entries) => {
          const entry = entries[entries.length - 1];
          this.sticky.hidden = entry.isIntersecting;
        });
        this.observer.observe(button);
      }
    }

    disconnectedCallback() {
      this.removeEventListener('change', this.onChange);
      if (this.observer) this.observer.disconnect();
      this.observer = null;
    }

    choose(input) {
      this.paint(input);
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('variant', input.value);
        window.history.replaceState(window.history.state, '', url);
      } catch (error) {
        // A page opened from an address the browser will not rewrite keeps its address.
      }
    }

    paint(input) {
      const price = this.querySelector('[data-price]');
      const compare = this.querySelector('[data-compare]');
      if (price) price.textContent = input.dataset.packPrice || '';
      if (compare) {
        compare.textContent = input.dataset.packCompare || '';
        compare.hidden = !input.dataset.packCompare;
      }
      const stickyPack = this.querySelector('[data-sticky-pack]');
      const stickyPrice = this.querySelector('[data-sticky-price]');
      const stickyId = this.querySelector('[data-sticky-id]');
      if (stickyPack) stickyPack.textContent = input.dataset.packTitle || '';
      if (stickyPrice) stickyPrice.textContent = input.dataset.packPrice || '';
      if (stickyId) stickyId.value = input.value;
      for (const adder of this.querySelectorAll('bundle-add-to-cart')) {
        try {
          const items = JSON.parse(adder.dataset.items || '[]');
          adder.dataset.items = JSON.stringify(items.map((item) => ({ ...item, id: Number(input.value) })));
        } catch (error) {
          // Items it cannot read leave the form to post the normal way, which carries the chosen radio.
        }
      }
    }
  }

  customElements.define('landing-product', LandingProduct);
}
