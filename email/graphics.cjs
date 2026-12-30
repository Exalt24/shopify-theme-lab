// Draws the three pictures the email uses (plain SVG, rendered to PNG at twice the display size) into preview/assets.
//   node email/graphics.cjs
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const assets = path.join(__dirname, '..', 'preview', 'assets');
const board = (x, y, angle, scale) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})">
  <rect x="-34" y="-150" width="68" height="300" rx="34" fill="#14202b"/>
  <rect x="-34" y="-24" width="68" height="22" fill="#c2410c"/><rect x="-34" y="6" width="68" height="8" fill="#f59e0b"/>
  <circle cx="0" cy="-74" r="5" fill="#8a97a5"/><circle cx="0" cy="-58" r="5" fill="#8a97a5"/><circle cx="0" cy="58" r="5" fill="#8a97a5"/><circle cx="0" cy="74" r="5" fill="#8a97a5"/></g>`;

const PICTURES = {
  'email-hero.png': { w: 600, h: 300, svg: `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f6fa8"/><stop offset="1" stop-color="#bcdcf0"/></linearGradient></defs>
    <rect width="600" height="300" fill="url(#sky)"/><circle cx="484" cy="70" r="30" fill="#fff4cf"/>
    <path d="M0 210 L120 104 L190 168 L286 76 L408 190 L478 140 L600 228 L600 300 L0 300 Z" fill="#dbe8f2"/>
    <path d="M286 76 L250 111 L277 104 L292 124 L312 108 L331 118 Z" fill="#ffffff"/>
    <path d="M0 252 C 150 214, 300 282, 600 232 L600 300 L0 300 Z" fill="#ffffff"/>${board(150, 168, 16, 0.72)}` },
  'email-wax.png': { w: 256, h: 256, svg: `<rect width="256" height="256" fill="#eef1f4"/>
    <ellipse cx="128" cy="188" rx="84" ry="24" fill="#9aa7b4"/><rect x="44" y="92" width="168" height="96" fill="#14202b"/>
    <ellipse cx="128" cy="188" rx="84" ry="24" fill="#14202b"/><ellipse cx="128" cy="92" rx="84" ry="24" fill="#3a4a59"/><ellipse cx="128" cy="92" rx="66" ry="17" fill="#f7e7a1"/>
    <rect x="44" y="124" width="168" height="34" fill="#c2410c"/><text x="128" y="147" text-anchor="middle" font-family="Arial" font-weight="bold" font-size="18" fill="#ffffff">ALL TEMP WAX</text>` },
  'email-board.png': { w: 256, h: 256, svg: `<rect width="256" height="256" fill="#eef1f4"/>${board(128, 128, 35, 0.82)}` },
};

(async () => {
  fs.mkdirSync(assets, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  for (const [name, p] of Object.entries(PICTURES)) {
    await page.setViewportSize({ width: p.w, height: p.h });
    await page.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="${p.w}" height="${p.h}" viewBox="0 0 ${p.w} ${p.h}" style="display:block">${p.svg}</svg>`);
    await page.screenshot({ path: path.join(assets, name) });
    console.log(name, fs.statSync(path.join(assets, name)).size, 'bytes');
  }
  await browser.close();
})();
