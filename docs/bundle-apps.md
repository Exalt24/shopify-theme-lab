# Kaching Bundles, AfterSell and Intelligems on the development store

Three apps that sit around a theme, each installed on the development store and run end to end with scripted visits and the test payment gateway (December 2026).

## Kaching Bundles: a quantity break

A quantity break deal on the enamel mug product (1, 2 or 3 units at 0, 17 and 25 percent off), shown by the Kaching app embed in the live theme. Adding the two unit tier gives the lower price in the cart and at checkout.

![Cart with the two unit price applied](screenshots/apps/kaching-cart.png)

## AfterSell: a post-purchase offer

One funnel for every order: a 15 percent upsell right after payment, a second upsell if accepted and a downsell if declined. AfterSell is selected as the post-purchase page app in the checkout settings. A test order showed the offer after payment, and accepting it added the item to the same order as a second charge.

![Offer shown after payment](screenshots/apps/aftersell-offer.png)

![Order with the accepted offer added](screenshots/apps/aftersell-thankyou.png)

## Intelligems: a split test

A 50/50 test through the Intelligems app embed. The variant group gets a different Add to cart button from injected CSS; the control group sees the theme as it is. Fresh browser visits landed in both groups.

![Variant group on the product page](screenshots/apps/intelligems-variant.png)
