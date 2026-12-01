// LIFESPAN: permanent
// `shopify theme check` over the repo root also walks legacy-theme/, a second theme with its own locales and config, and then
// reads that theme's locale files as if they belonged to the root theme (the report filled with translation keys "missing" from
// a file that has them). So this copies only the root theme's folders into a scratch directory and runs the check there.
//   node scripts/theme_check_root.cjs                       whole-theme count, count by check, offenses in the funnel files
//   node scripts/theme_check_root.cjs --own "<regex>"       the regex picks which files count as written here
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FUNNEL =
  '^(sections/(ab-cta-split|funnel-[a-z]+)\\.liquid|snippets/funnel-add-to-cart\\.liquid|templates/(page\\.(advertorial|listicle|quiz)|product\\.upsell)\\.json|assets/(ab-test\\.js|funnel-quiz\\.js|bundle-add-to-cart\\.js|section-(ab-cta-split|funnel-[a-z]+)\\.css))$';
const ownArg = process.argv.indexOf('--own');
const own = ownArg > 0 ? process.argv[ownArg + 1] : FUNNEL;

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-check-root-'));
for (const dir of ['assets', 'config', 'layout', 'locales', 'sections', 'snippets', 'templates']) {
  if (fs.existsSync(path.join(ROOT, dir))) fs.cpSync(path.join(ROOT, dir), path.join(scratch, dir), { recursive: true });
}
// The locale keys the funnel sections add are only counted for the funnel files' own keys.
const summary = spawnSync(process.execPath, [path.join(__dirname, 'theme_check_summary.cjs'), scratch, '--own', own], { encoding: 'utf8', maxBuffer: 1 << 28 });
process.stdout.write(summary.stdout || '');
process.stderr.write(summary.stderr || '');
fs.rmSync(scratch, { recursive: true, force: true });
process.exit(summary.status || 0);
