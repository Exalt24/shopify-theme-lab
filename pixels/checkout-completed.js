// Shopify custom pixel: paste into Settings > Customer events > Add custom pixel, then set the two IDs below.
// Theme code does not run on the checkout pages, so the purchase event is sent from here. checkout_completed fires once
// per checkout. The order id is sent as transaction_id (GA4) and eventID (Meta) so a repeat or a server side copy of
// the same order can be deduplicated.
const GA4_MEASUREMENT_ID = ''; // G-XXXXXXXXXX
const META_PIXEL_ID = ''; // digits only

function load(src) {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

let gtag = null;
if (/^G-[A-Z0-9]{6,14}$/.test(GA4_MEASUREMENT_ID)) {
  window.dataLayer = window.dataLayer || [];
  gtag = function () { window.dataLayer.push(arguments); };
  gtag('js', new Date());
  gtag('config', GA4_MEASUREMENT_ID, { send_page_view: false });
  load('https://www.googletagmanager.com/gtag/js?id=' + GA4_MEASUREMENT_ID);
}

let fbq = null;
if (/^\d{5,20}$/.test(META_PIXEL_ID)) {
  fbq = function () {
    if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
    else fbq.queue.push(arguments);
  };
  fbq.queue = [];
  fbq.loaded = true;
  fbq.version = '2.0';
  window.fbq = window._fbq = fbq;
  load('https://connect.facebook.net/en_US/fbevents.js');
  fbq('init', META_PIXEL_ID);
}

analytics.subscribe('checkout_completed', (event) => {
  const checkout = event.data && event.data.checkout;
  if (!checkout || !checkout.totalPrice) return;
  const orderId = String((checkout.order && checkout.order.id) || checkout.token).split('/').pop(); // the bare number, as the server send uses
  const currency = checkout.currencyCode || checkout.totalPrice.currencyCode;
  const value = Number(checkout.totalPrice.amount);
  const items = (checkout.lineItems || []).map((line) => ({
    item_id: String((line.variant && line.variant.id) || line.id),
    item_name: line.title,
    price: Number((line.variant && line.variant.price && line.variant.price.amount) || 0),
    quantity: line.quantity,
  }));
  if (gtag) gtag('event', 'purchase', { transaction_id: orderId, currency, value, items });
  if (fbq) {
    fbq('track', 'Purchase', { currency, value, content_type: 'product', content_ids: items.map((i) => i.item_id) }, { eventID: 'purchase.' + orderId });
  }
});
