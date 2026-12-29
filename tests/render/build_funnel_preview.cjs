// Builds preview/landing.html, preview/advertorial.html and preview/listicle.html from the REAL section files (LiquidJS with
// Shopify's objects stubbed, see shopify_liquid.cjs), so the three page types can be opened without a store password. The
// product is a sugar free mint gum sold in 1, 2 and 4 packs, drawn as SVG by this script. BASE_CSS stands in for the few
// Dawn classes the sections use, so no stock Dawn files are needed. Nothing is added to a cart: the pages are static.
//   node tests/render/build_funnel_preview.cjs
const fs = require('fs');
const path = require('path');
const { makeEngine, renderSection } = require('./shopify_liquid.cjs');
const { BASE_CSS } = require('./funnel_pages.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'preview');
const ASSETS = path.join(OUT, 'assets');

const tin = (x, y, s, label) => `<g transform="translate(${x} ${y}) scale(${s})">
<ellipse cx="200" cy="300" rx="170" ry="34" fill="#0b1b2b" opacity=".12"/>
<rect x="40" y="110" width="320" height="180" rx="44" fill="#1f7a5c"/>
<rect x="40" y="96" width="320" height="170" rx="44" fill="#2a9d76"/>
<rect x="68" y="120" width="264" height="122" rx="26" fill="#f6f4ec"/>
<text x="200" y="176" text-anchor="middle" font-family="Georgia,serif" font-size="46" fill="#14523d">Mint Chew</text>
<text x="200" y="214" text-anchor="middle" font-family="Arial,sans-serif" font-size="20" letter-spacing="3" fill="#14523d">${label}</text>
</g>`;
const piece = (x, y, r) => `<rect x="${x}" y="${y}" width="64" height="42" rx="16" fill="#eef6f1" stroke="#9cc9b7" stroke-width="3" transform="rotate(${r} ${x + 32} ${y + 21})"/>`;
const svg = (body, bg = '#e7f1ec') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800"><rect width="800" height="800" fill="${bg}"/>${body}</svg>\n`;

const PICTURES = {
  'tin-front.svg': svg(`${tin(100, 150, 1.5, 'SUGAR FREE GUM')}${piece(150, 640, -18)}${piece(560, 655, 24)}${piece(370, 680, 6)}`),
  'tin-pieces.svg': svg([[140, 220, -20], [320, 180, 12], [500, 250, 34], [220, 380, 8], [430, 400, -28], [180, 540, 25], [380, 560, -8], [560, 500, 16]].map(([x, y, r]) => `<g transform="translate(${x} ${y}) scale(1.6)">${piece(0, 0, r)}</g>`).join(''), '#dcebe4'),
  'tin-two.svg': svg(`${tin(20, 80, 1.1, 'SUGAR FREE GUM')}${tin(330, 330, 1.1, 'SUGAR FREE GUM')}`, '#eef0e6'),
  'tin-label.svg': svg(`<rect x="140" y="120" width="520" height="560" rx="28" fill="#f6f4ec" stroke="#14523d" stroke-width="4"/>
<text x="190" y="210" font-family="Georgia,serif" font-size="44" fill="#14523d">On the label</text>
${['30 pieces in a tin', 'Sweetened with xylitol', 'Plant based gum base', 'Natural mint oil', 'No added sugar'].map((t, i) => `<circle cx="205" cy="${296 + i * 70}" r="9" fill="#2a9d76"/><text x="235" y="${307 + i * 70}" font-family="Arial,sans-serif" font-size="32" fill="#14523d">${t}</text>`).join('')}`, '#e7f1ec'),
};

const image = (name, alt) => ({ src: `assets/${name}`, alt });
const front = image('tin-front.svg', 'A tin of Mint Chew sugar free gum with three pieces beside it');

function offer() {
  const variants = [
    { id: 8101, title: '1 tin', option1: '1 tin', price: 450, compare_at_price: null, available: true },
    { id: 8102, title: '2 tins', option1: '2 tins', price: 810, compare_at_price: 900, available: true },
    { id: 8104, title: '4 tins', option1: '4 tins', price: 1440, compare_at_price: 1800, available: true },
  ];
  return {
    title: 'Mint Chew sugar free gum',
    handle: 'mint-chew',
    url: 'landing',
    available: true,
    variants,
    images: [front, image('tin-pieces.svg', 'Gum pieces out of the tin'), image('tin-two.svg', 'Two tins'), image('tin-label.svg', 'What the label says')],
    featured_image: front,
    featured_media: { alt: front.alt, preview_image: front },
    selected_or_first_available_variant: variants[0],
  };
}

const benefit = (title, text) => ({ type: 'benefit', settings: { title, text } });
const faq = (question, answer) => ({ type: 'faq', settings: { question, answer: `<p>${answer}</p>` } });
const paragraph = (text) => ({ type: 'paragraph', settings: { text: `<p>${text}</p>` } });
const heading = (text) => ({ type: 'heading', settings: { text } });
const reason = (title, img, text) => ({ type: 'reason', settings: { title, image: img, text: `<p>${text}</p>` } });

const PAGES = {
  'landing.html': {
    title: 'Mint Chew, a product landing page',
    section: 'landing-product.liquid',
    spec: {
      settings: {
        headline: 'Sugar free mint gum in a pocket tin',
        subheadline: 'Sweetened with xylitol, 30 pieces in every tin.',
        button_label: 'Add to cart',
        guarantee_heading: 'Good to know',
        guarantee_text: 'Sugar alcohols can have a laxative effect if you eat a lot of them. Xylitol is dangerous for dogs, so keep the tin away from pets.',
        faq_heading: 'Questions',
      },
      blocks: [
        benefit('No added sugar', 'Sweetened with xylitol.'),
        benefit('Fits a pocket', 'A flat tin that closes again.'),
        benefit('Packs that save', 'Two or four tins cost less per tin.'),
        faq('How many pieces are in a tin?', 'Thirty.'),
        faq('What is the gum base made of?', 'It is plant based.'),
        faq('Is it safe around dogs?', 'No. Xylitol is dangerous for dogs.'),
      ],
      objects: { sectionId: 'lp1', product: offer() },
    },
  },
  'advertorial.html': {
    title: 'What to check before you buy sugar free gum',
    section: 'funnel-advertorial.liquid',
    spec: {
      settings: { label: 'Advertisement', headline: 'What to check before you buy sugar free gum', byline: 'From the Mint Chew shop', image: image('tin-pieces.svg', 'Gum pieces out of the tin'), product: offer(), button_label: 'Add one tin' },
      blocks: [
        paragraph('Two tins can both say sugar free and still be quite different inside. The front of the pack rarely tells you which sweetener is used, what the gum base is or how many pieces you are paying for. All of that is on the back, and it takes about a minute to read.'),
        heading('Look for the sweetener'),
        paragraph('Sugar free gum is usually sweetened with xylitol, sorbitol, maltitol or an intense sweetener such as aspartame, often more than one. Ingredients are listed by weight, so the first sweetener you see is the one there is most of.'),
        paragraph('Xylitol, sorbitol and maltitol are sugar alcohols. Eating a lot of them can have a laxative effect, which is why many packs say so. Xylitol is also dangerous for dogs, so a tin should stay out of their reach.'),
        { type: 'image', settings: { image: image('tin-label.svg', 'What the label says'), caption: 'The five things printed on the back of this tin.' } },
        heading('Count the pieces'),
        paragraph('Price per tin is easy to compare and easy to get wrong, because tins hold different numbers of pieces. Divide the price by the count and the two packs on the shelf can swap places.'),
      ],
      objects: { sectionId: 'adv1' },
    },
  },
  'listicle.html': {
    title: 'Four things to check on a tin of sugar free gum',
    section: 'funnel-listicle.liquid',
    spec: {
      settings: { label: 'Advertisement', headline: 'Four things to check on a tin of sugar free gum', intro: '<p>A short list to read with the pack in your hand.</p>', order: 'up', product: offer(), button_label: 'See Mint Chew' },
      blocks: [
        reason('Which sweetener comes first', image('tin-label.svg', 'What the label says'), 'Ingredients are listed by weight, so the first sweetener is the main one.'),
        reason('How many pieces you get', image('tin-pieces.svg', 'Gum pieces out of the tin'), 'Divide the price by the count before comparing two packs.'),
        reason('What the gum base is', front, 'Some bases are plant based and some are synthetic. The label or the maker will say which.'),
        reason('Where you will keep it', image('tin-two.svg', 'Two tins'), 'A tin that closes keeps pieces clean in a bag, and away from pets.'),
      ],
      objects: { sectionId: 'list1' },
    },
  },
};

const NOTE_CSS = `.preview-note{font:13px/1.5 Arial,sans-serif;padding:10px 16px;background:#fff8e1;color:#4a3b00;border-bottom:1px solid #e6d9a8;margin:0}.preview-note a{color:inherit}`;
const STOP = `<script>document.addEventListener('submit',function(e){e.preventDefault();e.stopImmediatePropagation()},true)</script>`;
const NOTE = `<p class="preview-note"><b>Static preview</b> of Shopify theme sections, rendered from their Liquid files. Cart buttons are switched off here. Pages: <a href="landing">product landing</a> (<a href="landing-de">German</a>),<a href="advertorial">advertorial</a>, <a href="listicle">listicle</a>, <a href="./">sale hero and bundle</a>.</p>`;

// The same landing section in German: the page copy and the theme's own strings both come from preview/copy/landing.de.json.
const de = JSON.parse(fs.readFileSync(path.join(OUT, 'copy', 'landing.de.json'), 'utf8'));
const english = PAGES['landing.html'].spec;
const deProduct = offer();
deProduct.title = de.product.title;
deProduct.variants.forEach((v, i) => Object.assign(v, { title: de.product.variants[i], option1: de.product.variants[i] }));
PAGES['landing-de.html'] = {
  title: de.title,
  section: 'landing-product.liquid',
  lang: 'de',
  locale: de.theme_strings,
  spec: {
    settings: de.settings,
    blocks: [...de.benefits.map(([t, x]) => benefit(t, x)), ...de.faq.map(([q, a]) => faq(q, a))],
    objects: { ...english.objects, product: deProduct },
  },
};

fs.mkdirSync(ASSETS, { recursive: true });
for (const [name, content] of Object.entries(PICTURES)) fs.writeFileSync(path.join(ASSETS, name), content);
for (const [file, page] of Object.entries(PAGES)) {
  const engine = makeEngine(page.locale ? { locale: page.locale } : {});
  const body = renderSection(engine, page.section, page.spec);
  for (const [, asset] of body.matchAll(/(?:href|src)="assets\/([\w.-]+\.(?:css|js))"/g)) fs.copyFileSync(path.join(ROOT, 'assets', asset), path.join(ASSETS, asset));
  if (/Translation missing|cdn\.example\.test/.test(body)) throw new Error(`${file}: a missing translation or a stand-in image address`);
  fs.writeFileSync(path.join(OUT, file), `<!doctype html>
<html lang="${page.lang || 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title}</title>
<style>${BASE_CSS}${NOTE_CSS}</style></head>
<body>
${STOP}
${NOTE}
<main>
${body}
</main></body></html>
`);
  console.log('wrote preview/' + file);
}
