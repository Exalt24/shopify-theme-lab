// Checks a built email for the things that break it in a real inbox. Returns a list of problems; empty means it passed.
//   node email/check.cjs email/dist/*.html
const fs = require('fs');

const GMAIL_CLIP_BYTES = 102 * 1024; // Gmail cuts a longer message off behind "View entire message"
const PAIRS = [
  ['klaviyo/hubspot if', /\{%\s*if\b/g, /\{%\s*endif\b/g],
  ['mailchimp if', /\*\|IF:/g, /\*\|END:IF\|\*/g],
  ['conditional comment', /<!--\[if/g, /<!\[endif\]/g],
  ['table', /<table\b/g, /<\/table>/g],
  ['td', /<td\b/g, /<\/td>/g],
  ['a', /<a\b/g, /<\/a>/g],
];
const UNSUBSCRIBE = /\{%\s*unsubscribe(_link)?\s*%\}|\*\|UNSUB\|\*|\{\{\s*unsubscribe_link(_all)?\s*\}\}|>Unsubscribe</;

function problems(html) {
  const found = [];
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes >= GMAIL_CLIP_BYTES) found.push(`${bytes} bytes: Gmail clips at ${GMAIL_CLIP_BYTES}`);
  if (/\[\[\w+\]\]/.test(html)) found.push('an unfilled [[placeholder]]');
  for (const [name, open, close] of PAIRS) {
    const a = (html.match(open) || []).length;
    const b = (html.match(close) || []).length;
    if (a !== b) found.push(`unbalanced ${name}: ${a} opened, ${b} closed`);
  }
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
    if (!/\salt="/.test(tag)) found.push(`img without alt: ${tag.slice(0, 80)}`);
    if (!/\swidth="\d+"/.test(tag)) found.push(`img without a width attribute (Outlook draws it full size): ${tag.slice(0, 80)}`);
  }
  for (const [tag] of html.matchAll(/<table\b[^>]*>/g)) if (!/role="presentation"/.test(tag)) found.push(`layout table without role="presentation": ${tag.slice(0, 80)}`);
  for (const [, url] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    if (!/^(https:\/\/|mailto:|\{%|\{\{|\*\|)/.test(url)) found.push(`link or image that is not absolute https or a merge tag: "${url.slice(0, 80)}"`);
  }
  if (/display\s*:\s*(flex|grid)|position\s*:\s*(absolute|fixed)|<script\b|<link\b/i.test(html)) found.push('flex, grid, positioning, script or an external stylesheet');
  if (!UNSUBSCRIBE.test(html)) found.push('no unsubscribe link');
  if (!/<html[^>]*\slang="/.test(html)) found.push('no lang on <html>');
  if (!/<title>[^<]+<\/title>/.test(html)) found.push('no title');
  const body = html.slice(html.indexOf('<body'));
  if (!/^<body[^>]*>\s*<div style="display:none;[^"]*">[^<&]{20,}/.test(body)) found.push('no hidden preheader text first in the body');
  return found;
}

module.exports = { problems, GMAIL_CLIP_BYTES };

if (require.main === module) {
  let bad = 0;
  for (const file of process.argv.slice(2)) {
    const found = problems(fs.readFileSync(file, 'utf8'));
    bad += found.length;
    console.log(`${found.length ? 'FAIL' : 'PASS'}  ${file}`);
    for (const p of found) console.log(`      ${p}`);
  }
  process.exit(bad ? 1 : 0);
}
