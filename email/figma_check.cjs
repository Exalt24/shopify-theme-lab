// Compares the built welcome email with the frame it follows in Figma (file "Ridge and Rail welcome email",
// frame "Welcome email 600"). The email is laid out in Chromium and every text layer's size, weight, colour, spacing
// and position, and every box's size, colour and position, is held against the frame.
//   node email/figma_check.cjs            against the values saved in email/figma/welcome.frame.json
//   node email/figma_check.cjs --pull     reads the frame again through Figma's REST API first (FIGMA_TOKEN),
//                                         saves the values and exports the frame to email/figma/welcome.frame.png
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const FILE_KEY = 'OGLDhWKRjdxZd8RiT1ajqE';
const NODE_ID = '5:2';
const DIR = path.join(__dirname, 'figma');
const SAVED = path.join(DIR, 'welcome.frame.json');
const PREVIEW = path.join(__dirname, '..', 'preview', 'email-welcome.html');
const HERO = path.join(__dirname, '..', 'preview', 'assets', 'email-hero.png');
const TOLERANCE = 2.5; // pixels

// A box in the frame and the text its element in the email is found by.
const BOXES = {
  header: 'RIDGE & RAIL',
  'step1-badge': '1',
  'step2-badge': '2',
  'step3-badge': '3',
  button: 'Find your board size',
};

const hex = (c) => '#' + ['r', 'g', 'b'].map((k) => Math.round(c[k] * 255).toString(16).padStart(2, '0')).join('');

// The REST answer for one frame, cut down to the values the check reads.
function readFrame(document) {
  const origin = document.absoluteBoundingBox;
  const layers = [];
  const walk = (node) => {
    const box = node.absoluteBoundingBox;
    const fill = (node.fills || []).find((f) => f.visible !== false);
    const layer = {
      name: node.name,
      type: node.type,
      x: box.x - origin.x,
      y: box.y - origin.y,
      width: box.width,
      height: box.height,
    };
    if (fill) layer.fill = fill.type === 'SOLID' ? hex(fill.color) : fill.type.toLowerCase();
    if (node.type === 'TEXT') {
      const s = node.style;
      Object.assign(layer, { text: node.characters, size: s.fontSize, weight: s.fontWeight, spacing: s.letterSpacing, font: s.fontFamily });
    }
    if (node !== document && node.type !== 'GROUP') layers.push(layer);
    (node.children || []).forEach(walk);
  };
  walk(document);
  return { file: FILE_KEY, node: NODE_ID, name: document.name, width: origin.width, height: origin.height, layers };
}

async function pull(token) {
  const get = async (url, headers) => {
    const r = await fetch(url, { headers });
    if (!r.ok) throw new Error(`${r.status} from ${url.split('?')[0]}`);
    return r;
  };
  const auth = { 'X-Figma-Token': token };
  const api = 'https://api.figma.com/v1';
  const nodes = await (await get(`${api}/files/${FILE_KEY}/nodes?ids=${NODE_ID}`, auth)).json();
  const frame = readFrame(nodes.nodes[NODE_ID].document);
  const images = await (await get(`${api}/images/${FILE_KEY}?ids=${NODE_ID}&format=png&scale=1`, auth)).json();
  const png = Buffer.from(await (await get(images.images[NODE_ID])).arrayBuffer());
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(SAVED, JSON.stringify(frame, null, 1) + '\n');
  fs.writeFileSync(path.join(DIR, 'welcome.frame.png'), png);
  return frame;
}

// Lays the email out 700 wide and returns, for each thing the frame asks about, what Chromium drew.
async function measure(browser, html, frame) {
  const page = await browser.newPage({ viewport: { width: 700, height: 1200 }, colorScheme: 'light' });
  await page.route('https://sale-sections-preview.pages.dev/assets/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(HERO) }));
  await page.setContent(html, { waitUntil: 'networkidle' });
  const found = await page.evaluate(({ layers, boxes }) => {
    const card = document.querySelector('table.card');
    const origin = card.getBoundingClientRect();
    const clean = (s) => s.replace(/\s+/g, ' ');
    const rel = (r) => ({ x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height });
    const hex = (css) => {
      const [r, g, b, a = 1] = css.match(/[\d.]+/g).map(Number);
      return a === 0 ? null : '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
    };
    const nodes = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode);
    // The range that covers one line of the frame's text, even when the email wraps a longer run of text.
    const find = (text) => {
      const want = clean(text).trim();
      const whole = nodes.find((n) => clean(n.data).trim() === want);
      let joined = '';
      const at = [];
      for (const n of nodes) {
        for (let i = 0; i < n.data.length; i++) {
          const c = /\s/.test(n.data[i]) ? ' ' : n.data[i];
          if (c === ' ' && joined.endsWith(' ')) continue;
          joined += c;
          at.push([n, i]);
        }
      }
      let start = joined.indexOf(want);
      if (whole) start = at.findIndex(([n, i]) => n === whole && !/\s/.test(n.data[i]));
      if (start < 0) return null;
      const range = document.createRange();
      range.setStart(at[start][0], at[start][1]);
      range.setEnd(at[start + want.length - 1][0], at[start + want.length - 1][1] + 1);
      return { range, element: at[start][0].parentElement };
    };
    const out = {};
    for (const layer of layers) {
      if (layer.type === 'TEXT') {
        const hit = find(layer.text);
        if (!hit) continue;
        const rects = [...hit.range.getClientRects()].filter((r) => r.width > 1);
        const style = getComputedStyle(hit.element);
        const box = rel(hit.range.getBoundingClientRect());
        out[layer.name] = {
          ...box,
          lines: new Set(rects.map((r) => Math.round(r.top))).size,
          size: parseFloat(style.fontSize),
          weight: Number(style.fontWeight),
          spacing: parseFloat(style.letterSpacing) || 0,
          fill: hex(style.color),
          font: style.fontFamily,
        };
      } else if (boxes[layer.name]) {
        const hit = find(boxes[layer.name]);
        let el = hit && hit.element;
        while (el && !hex(getComputedStyle(el).backgroundColor)) el = el.parentElement;
        if (el) out[layer.name] = { ...rel(el.getBoundingClientRect()), fill: hex(getComputedStyle(el).backgroundColor) };
      }
    }
    const hero = card.querySelector('img');
    out.hero = { ...rel(hero.getBoundingClientRect()), fill: 'image' };
    const ruled = [...card.querySelectorAll('td')].find((td) => getComputedStyle(td).borderTopWidth === '1px');
    if (ruled) {
      const r = rel(ruled.getBoundingClientRect());
      out['footer-rule'] = { x: r.x, y: r.y, width: r.width, height: 1, fill: hex(getComputedStyle(ruled).borderTopColor) };
    }
    out.canvas = { ...rel(origin), fill: hex(getComputedStyle(card).backgroundColor) };
    out.copy = card.innerText;
    return out;
  }, { layers: frame.layers, boxes: BOXES });
  await page.close();
  return found;
}

function compare(frame, found) {
  const problems = [];
  let values = 0;
  const near = (layer, what, want, got, tolerance) => {
    values += 1;
    if (Math.abs(want - got) > tolerance) problems.push(`${layer}: ${what} is ${Math.round(got * 10) / 10} in the email, ${Math.round(want * 10) / 10} in Figma`);
  };
  const same = (layer, what, want, got) => {
    values += 1;
    if (want !== got) problems.push(`${layer}: ${what} is ${got} in the email, ${want} in Figma`);
  };
  // The words of the whole email against the words of the whole frame, so added or changed copy is reported too.
  const words = (s) => s.split(/\s+/).filter(Boolean);
  const left = words(frame.layers.map((l) => l.text || '').join(' '));
  const extra = words(found.copy).filter((w) => {
    const i = left.indexOf(w);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
  values += 1;
  if (extra.length || left.length) problems.push(`copy: only in the email [${extra.join(' ')}], only in Figma [${left.join(' ')}]`);
  for (const layer of frame.layers) {
    const got = found[layer.name];
    if (!got) {
      problems.push(`${layer.name}: not found in the email`);
      continue;
    }
    same(layer.name, 'colour', layer.fill, got.fill);
    near(layer.name, 'left', layer.x, got.x, TOLERANCE);
    if (layer.type === 'TEXT') {
      // Figma and Chromium size a line box differently, so text is placed by the middle of its line.
      near(layer.name, 'middle of the line', layer.y + layer.height / 2, got.y + got.height / 2, TOLERANCE);
      near(layer.name, 'font size', layer.size, got.size, 0);
      same(layer.name, 'font weight', layer.weight, got.weight);
      near(layer.name, 'letter spacing', layer.spacing, got.spacing, 0.1);
      same(layer.name, 'lines', 1, got.lines);
      // Arimo is drawn to Arial's widths, so the email's Arial stack stands for it.
      same(layer.name, 'font', true, layer.font === 'Arimo' && got.font.startsWith('Arial'));
    } else {
      near(layer.name, 'top', layer.y, got.y, TOLERANCE);
      near(layer.name, 'width', layer.width, got.width, TOLERANCE);
      near(layer.name, 'height', layer.height, got.height, 2 * TOLERANCE);
    }
  }
  return { problems, values };
}

async function check(html, frame) {
  const browser = await chromium.launch();
  try {
    return compare(frame, await measure(browser, html, frame));
  } finally {
    await browser.close();
  }
}

module.exports = { check, compare, measure, readFrame, SAVED, PREVIEW };

if (require.main === module) {
  (async () => {
    let frame;
    if (process.argv.includes('--pull')) {
      if (!process.env.FIGMA_TOKEN) throw new Error('--pull needs FIGMA_TOKEN');
      frame = await pull(process.env.FIGMA_TOKEN);
    } else {
      frame = JSON.parse(fs.readFileSync(SAVED, 'utf8'));
    }
    const { problems, values } = await check(fs.readFileSync(PREVIEW, 'utf8'), frame);
    for (const p of problems) console.log(`      ${p}`);
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${frame.layers.length} layers of "${frame.name}", ${values} values compared, ${problems.length} mismatched`);
    process.exitCode = problems.length ? 1 : 0;
  })().catch((e) => {
    console.error(String(e.message || e));
    process.exitCode = 2;
  });
}
