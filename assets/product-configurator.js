// The configurator section (sections/product-configurator.liquid): one variant for the chosen options, a total with the ticked
// add-ons, and one /cart/add.js request holding the variant and each add-on.
(function () {
  'use strict';
  if (window.customElements.get('product-configurator')) return;

  function formatMoney(cents, format) {
    var amount = (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    var whole = Math.round(cents / 100).toLocaleString('en-US');
    return (format || '${{amount}}').replace(/\{\{\s*(\w+)\s*\}\}/, function (all, key) {
      return key.indexOf('no_decimals') > -1 ? whole : amount;
    });
  }

  class ProductConfigurator extends HTMLElement {
    connectedCallback() {
      this.data = JSON.parse(this.querySelector('[data-configurator]').textContent);
      this.button = this.querySelector('[data-add]');
      this.status = this.querySelector('[data-status]');
      this.addEventListener('change', () => { this.status.textContent = ''; this.update(); });
      this.button.addEventListener('click', () => this.add());
      this.update();
    }

    variant() {
      var chosen = Array.from(this.querySelectorAll('[data-option]'), function (set) {
        var input = set.querySelector('input:checked');
        return input ? input.value : null;
      });
      return this.data.variants.find(function (v) {
        return v.options.every(function (value, i) { return value === chosen[i]; });
      });
    }

    addOns() {
      return Array.from(this.querySelectorAll('.configurator__addons input:checked'), function (input) {
        return { id: Number(input.value), cents: Number(input.dataset.cents) };
      });
    }

    update() {
      var variant = this.variant();
      var ok = Boolean(variant && variant.available);
      this.button.disabled = !ok;
      this.button.textContent = ok ? this.button.dataset.label : this.button.dataset.unavailable;
      var total = this.querySelector('[data-total]');
      total.textContent = ok ? formatMoney(this.addOns().reduce(function (sum, a) { return sum + a.cents; }, variant.cents), this.data.moneyFormat) : '';
    }

    async add() {
      var variant = this.variant();
      if (!variant || !variant.available || this.busy) return;
      this.busy = true;
      this.button.disabled = true;
      var label = this.data.title + ' (' + variant.options.join(', ') + ')';
      var items = [{ id: variant.id, quantity: 1 }].concat(this.addOns().map(function (a) {
        return { id: a.id, quantity: 1, properties: { For: label } };
      }));
      try {
        var response = await fetch(this.dataset.cartAddUrl + '.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ items: items }),
        });
        var body = await response.json();
        if (!response.ok) throw new Error(body.description || body.message || 'Could not add to the cart.');
        this.dispatchEvent(new CustomEvent('cart:added', { bubbles: true, detail: { items: items } }));
        this.status.textContent = 'Added. ';
        var link = document.createElement('a');
        link.href = this.dataset.cartUrl;
        link.textContent = 'View cart';
        this.status.appendChild(link);
      } catch (error) {
        this.status.textContent = error.message;
      } finally {
        this.busy = false;
        this.update();
      }
    }
  }

  window.customElements.define('product-configurator', ProductConfigurator);
})();
