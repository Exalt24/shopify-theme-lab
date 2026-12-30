// Store events for Google Tag Manager (GA4 ecommerce shape) and the Meta Pixel, read from #store-events-config
// (snippets/tracking-tags.liquid). view_item fires on a product page. add_to_cart fires on the theme's "cart:added"
// event (the bundle, upsell and landing buttons send it) and on a native /cart/add form submit anywhere else, so one
// add is counted once. Every event carries an event_id, the key a server side copy would deduplicate on.
(function () {
  'use strict';
  if (window.storeEventsStarted) return;
  window.storeEventsStarted = true;

  var node = document.getElementById('store-events-config');
  if (!node) return;
  var config;
  try {
    config = JSON.parse(node.textContent);
  } catch (e) {
    return;
  }

  var gtmId = /^GTM-[A-Z0-9]{4,12}$/.test(config.gtmId || '') ? config.gtmId : '';
  var pixelId = /^\d{5,20}$/.test(config.metaPixelId || '') ? config.metaPixelId : '';
  var currency = config.currency || 'USD';
  var product = config.product;
  var dataLayer = (window.dataLayer = window.dataLayer || []);

  function loadScript(src) {
    var s = document.createElement('script');
    s.async = true;
    s.src = src;
    document.head.appendChild(s);
  }

  if (gtmId) {
    dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    loadScript('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(gtmId));
  }

  if (pixelId) {
    if (!window.fbq) {
      var fbq = function () {
        if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
        else fbq.queue.push(arguments);
      };
      fbq.queue = [];
      fbq.loaded = true;
      fbq.version = '2.0';
      window.fbq = window._fbq = fbq;
      loadScript('https://connect.facebook.net/en_US/fbevents.js');
    }
    window.fbq('init', pixelId);
    window.fbq('track', 'PageView');
  }

  function eventId(name) {
    return name + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 10);
  }

  function variantFor(id) {
    if (!product) return null;
    for (var i = 0; i < product.variants.length; i += 1) {
      if (String(product.variants[i].id) === String(id)) return product.variants[i];
    }
    return null;
  }

  function send(gaName, metaName, items) {
    var value = 0;
    var priced = true;
    var gaItems = items.map(function (item) {
      var out = { item_id: String(item.id), quantity: item.quantity };
      var variant = variantFor(item.id);
      if (variant) {
        out.item_name = product.title;
        out.item_variant = variant.title;
        out.price = variant.cents / 100;
        value += (variant.cents * item.quantity) / 100;
      } else {
        priced = false;
      }
      return out;
    });
    // A value that leaves out an item with no known price would be a wrong number, so it is sent only when every item is priced.
    var id = eventId(gaName);
    var ecommerce = { currency: currency, items: gaItems };
    var meta = { content_type: 'product', content_ids: gaItems.map(function (i) { return i.item_id; }), currency: currency };
    if (priced) {
      ecommerce.value = Math.round(value * 100) / 100;
      meta.value = ecommerce.value;
    }
    dataLayer.push({ ecommerce: null });
    dataLayer.push({ event: gaName, event_id: id, ecommerce: ecommerce });
    if (pixelId) window.fbq('track', metaName, meta, { eventID: id });
  }

  if (product) send('view_item', 'ViewContent', [{ id: product.selectedVariantId, quantity: 1 }]);

  document.addEventListener('cart:added', function (event) {
    var items = (event.detail && event.detail.items) || [];
    if (items.length) {
      send('add_to_cart', 'AddToCart', items.map(function (i) { return { id: i.id, quantity: Number(i.quantity) || 1 }; }));
    }
  });

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form || !/\/cart\/add(\b|$)/.test(form.getAttribute('action') || '')) return;
    // These forms report themselves through cart:added once the store accepts the add.
    if (form.closest && form.closest('bundle-add-to-cart')) return;
    var id = form.querySelector('[name="id"]');
    if (!id || !id.value) return;
    var quantity = form.querySelector('[name="quantity"]');
    send('add_to_cart', 'AddToCart', [{ id: id.value, quantity: (quantity && Number(quantity.value)) || 1 }]);
  }, true);
})();
