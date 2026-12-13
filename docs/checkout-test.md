# Checkout test, store policies and a product graphic

*What was run on the development store `dac-dev-store.myshopify.com` on 2026-12-13 to cover the parts of a store handover the theme does not: policies, shipping at checkout, a payment and a declined payment. The overview is in the [README](../README.md).*

The test went through Shopify's hosted checkout with the store's test payment gateway. No real money moved and no real customer was involved.

## What was run

1. **Store policies.** In Settings, Policies, the refund, terms of service and shipping policies were switched to Shopify's automated templates and saved. The privacy policy was already on its template. The text of each was read in the editor before saving.
2. **A product graphic.** One 1080 by 1080 image made in Canva on the free plan and exported as a PNG.
3. **A full checkout.** The landing page for `board-wax-pack`, the 2 packs option, the cart drawer, the hosted checkout with a United States address, the flat shipping rate, one declined card and then one approved card, the thank you page and the order in the admin.

## Store policies

All four were read back through the Admin API (`shop { shopPolicies { type title body } }`, scope `read_legal_policies`):

| Type | Title | First words of the body | Length |
|---|---|---|---|
| `PRIVACY_POLICY` | Privacy policy | Last updated: December 12, 2026. dac-dev-store operates this store and website... | 16,985 characters |
| `REFUND_POLICY` | Refund policy | Last updated: December 12, 2026. Returns. Return eligibility depends on the items in your order... | 2,529 characters |
| `SHIPPING_POLICY` | Shipping | Last updated: December 12, 2026. Thank you for shopping with dac-dev-store... | 2,908 characters |
| `TERMS_OF_SERVICE` | Terms of service | Overview. Welcome to dac-dev-store! The terms "we", "us" and "our" refer to dac-dev-store... | 27,421 characters |

![The Policies settings page with the refund, privacy, terms and shipping policies all published](screenshots/policies-published.png)

*The four written policies show Automated and Published in Settings, Policies.*

The templates carry the store name and the owner email. The shipping template says "We currently ship to Canada and United States", which is Shopify's wording from the store's shipping settings at that moment and was not edited. The theme was not changed for footer links: the policies appear in the footer and in checkout by default, and the unpublished demo theme was left as it was.

## The product graphic

![A 1080 by 1080 graphic reading Free shipping over 50 dollars, Board Wax Pack, 1, 2 or 4 packs](screenshots/free-shipping-badge.png)

*`screenshots/free-shipping-badge.png`, exported from Canva (free plan). It is not used in the theme.*

The number on it matches the free shipping rate in [shipping-rates.md](shipping-rates.md).

## The checkout, step by step

Setup before the run, all read back through the Admin API:

- The test gateway (Settings, Payments, Test payment gateway) was already active, so no payment setting was changed. It accepts card number 1 as approved, 2 as declined and 3 as a gateway failure, with any future expiry and any three digit security code.
- Shipping: the general profile's Domestic zone had `Flat rate` at 4.99 USD up to a 49.99 subtotal and `Free shipping over 50` at 0.00 from 50.00, set by `scripts/set_shipping.py`, next to the store's own Standard (8.00) and Express (15.00).
- Stock: the 2 packs variant tracks inventory and held 0, which would have blocked the add to cart. Its available quantity was set to 5 for the run and set back to 0 afterwards.

| Step | What was done | Result |
|---|---|---|
| 1 | Opened the landing page in the unpublished theme `landing-product-demo` and chose 2 packs | The 2 packs card ticked with "Save 10%" and "$22.50 each", price $45.00 and the compare at price $50.00. The 4 packs card showed Sold out |
| 2 | Pressed Add to cart | The drawer opened with Board Wax Pack, Pack: 2 packs, subtotal $45.00 |
| 3 | Pressed Check out and entered a made up buyer with an address in New York | The hosted checkout listed three shipping methods: Flat rate 4.99, Standard 8.00, Express 15.00 |
| 4 | Chose Flat rate | Total 49.99 USD (45.00 plus 4.99) |
| 5 | Typed card number 2 and pressed Pay now | Declined, see below |
| 6 | Typed card number 1 and pressed Pay now | The thank you page, confirmation number shape `HACZMTZK0` |
| 7 | Read the order in the admin and through the API | Order `#1100`, Paid, Unfulfilled, `test: true` |

![The 2 packs option chosen on the landing page](screenshots/checkout-1-landing-2-pack.png)

*The 2 packs choice and its saving, worked out from the variant prices by the section.*

![The cart drawer with the 2 packs line and a 45.00 subtotal](screenshots/checkout-2-cart-drawer.png)

*The drawer after the add.*

![Hosted checkout with the Flat rate shipping method chosen and the card fields filled](screenshots/checkout-3-shipping-and-payment.png)

*Shipping chosen and the card typed on the second attempt. The red banner above the card fields is the message left over from the declined first attempt.*

### The declined card

![The checkout after card number 2, with a red message and empty card fields](screenshots/checkout-4-payment-declined.png)

*After Pay now with card number 2.*

The buyer sees a red banner above the card fields: "There was an issue processing your payment. Try again or use a different payment method." The page stays on checkout, the address, shipping choice and total are kept, and the card number, expiry, security code and name fields come back empty. No order was created for that attempt. The failed attempt appears later as a failed authorization on the order that the second attempt created.

### The approved card

![The thank you page with the confirmation number, shipping method Flat rate and 49.99 USD paid](screenshots/checkout-5-thank-you.png)

*The thank you page. The name and address are made up for the test.*

![The order in the admin showing the Test order banner, Paid, Flat rate shipping and the payment timeline](screenshots/checkout-6-admin-order.png)

*The order in the admin. The yellow banner reads "Test order: This order was created in test mode. No payment was processed." The timeline shows the failed authorization on the card ending in 2, then the authorization and capture on the card ending in 1.*

Read back with the Admin API (`orders`):

| Field | Value |
|---|---|
| name | `#1100` |
| displayFinancialStatus | `PAID` |
| displayFulfillmentStatus | `UNFULFILLED` |
| test | `true` |
| subtotal, shipping, total | 45.00, 4.99, 49.99 USD |
| shipping line | Flat rate, 4.99 |
| line item | Board Wax Pack, 2 packs, quantity 1 |
| transactions | gateway `bogus`: authorization FAILURE, authorization SUCCESS, capture SUCCESS, all `test: true` |

## What was changed on the store, and what was put back

| Change | Old value | Now |
|---|---|---|
| Refund, terms and shipping policies | No policy set | Automated template, published (left on) |
| The 2 packs variant's available stock | 0 | Set to 5 for the run, set back to 0 |
| Test payment gateway | Already active | Not changed |
| Test order `#1100` | None | Left in place as the record of the run, unfulfilled |

## Limits

- This is a development store. The order is a test order, and the gateway is Shopify's test gateway, so no card was charged and no money was captured.
- Only the card path was run. Apple Pay, Google Pay, PayPal and Shop Pay were not connected or tested.
- On a live store, payments need the store owner's verified account and a payment provider such as Shopify Payments set up and approved. None of that was done here.
- Only a United States address was tried, and only the flat rate. The free over 50 rate and the Standard and Express rates were read from the delivery profile and shown at checkout, but not taken through a payment. The 4 packs option, which would qualify for free shipping, was sold out, so that path was not run.
- The confirmation email went to a made up address. Taxes were not part of the total on the pages shown.
- The checkout was driven in headless Chromium, once. It is a record of one run, not a repeatable test suite.
