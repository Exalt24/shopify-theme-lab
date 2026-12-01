// LIFESPAN: permanent
// Runs `shopify theme check --output json` on a theme directory and prints the whole-theme count, the count by check,
// and the offenses in the files this repo wrote itself (the ones listed in OWN below, or a regex given with --own).
//   node scripts/theme_check_summary.cjs legacy-theme
//   node scripts/theme_check_summary.cjs . --own "^(sections/(bundle-contents|sale-event-hero))"
// The CLI prints a plugin hint line in front of the JSON in some versions, so lines that do not belong to the JSON are dropped.
const { spawnSync } = require('child_process');
const path = require('path');

const dir = path.resolve(process.argv[2] || '.');
const ownArg = process.argv.indexOf('--own');
const OWN = new RegExp(
  ownArg > 0
    ? process.argv[ownArg + 1]
    : '^(sections/(bundle-contents|cart-summary|header-cart)\\.liquid|templates/page\\.sale-landing\\.liquid|assets/(section-bundle-contents\\.css|bundle-add-to-cart\\.js))$'
);

const run = spawnSync('shopify', ['theme', 'check', '--path', dir, '--output', 'json'], { encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
const text = (run.stdout || '').split('\n').filter((l) => !l.startsWith('<claude-code-hint')).join('\n');
let files;
try {
  files = JSON.parse(text.slice(text.indexOf('[')));
} catch (e) {
  console.error('could not read the theme check output:', String(run.stderr || text).slice(0, 400));
  process.exit(2);
}

const by = {};
const own = [];
let total = 0;
for (const f of files) {
  const rel = path.relative(dir, f.path).replace(/\\/g, '/');
  for (const o of f.offenses) {
    total += 1;
    by[o.check] = (by[o.check] || 0) + 1;
    // The locale file is one of ours only for the keys this repo added.
    const localeKey = rel === 'locales/en.default.json' && /sections\.(bundle_contents|cart_summary)/.test(o.message);
    if (OWN.test(rel) || localeKey) own.push(`${rel}:${o.start_row} ${o.check} ${o.message.slice(0, 100)}`);
  }
}
console.log(`whole theme: ${total} offenses in ${files.filter((f) => f.offenses.length).length} files`);
console.log('by check:', JSON.stringify(Object.fromEntries(Object.entries(by).sort((a, b) => b[1] - a[1]))));
console.log(`own files: ${own.length} offenses`);
for (const line of own) console.log(`  ${line}`);
process.exit(own.length ? 1 : 0);
