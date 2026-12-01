// LIFESPAN: permanent
// Planted defects for the A/B harness: one real defect at a time in assets/ab-test.js, the section's CSS or its Liquid, and
// tests/ab_harness.test.cjs must go red on each. The defects are the ones that quietly ruin an experiment: a bucket that re-rolls,
// an exposure counted twice, a split that drifts, a flash of the control.
//   node tests/ab_mutants.cjs
const path = require('path');
const { runMutants } = require('./render/mutant_runner.cjs');

const JS = 'assets/ab-test.js';
const CSS = 'assets/section-ab-cta-split.css';
const LIQUID = 'sections/ab-cta-split.liquid';

const mutants = [
  ['a sticky bucket that re-rolls: the stored visitor id is ignored and a new one is made on every visit', JS, '    if (/^[0-9a-f]{32}$/.test(have)) return have;', '    if (false) return have;'],
  ['a visitor id that is not 32 hex characters is accepted as it is', JS, '    if (/^[0-9a-f]{32}$/.test(have)) return have;', '    if (have) return have;'],
  ['the stored placement is ignored, so a changed split moves visitors who were already placed', JS, 'const variant = stored || pick(visitor, name, split);\n    if (!stored) writeAssignment(name, variant);', 'const variant = pick(visitor, name, split);\n    writeAssignment(name, variant);'],
  ['an exposure sent twice: the once per page guard is gone', JS, 'if (!seen.exposed[this.name]) {', 'if (true) {'],
  ['a conversion counted every time it happens, not once', JS, 'if (!seen.exposed[this.name] || seen.converted[key]) return;', 'if (!seen.exposed[this.name]) return;'],
  ['a split that drifts: five points more of the traffic land in B than were asked for', JS, "clampSplit(split) * (BUCKETS / 100) ? 'b' : 'a'", "clampSplit(split) * (BUCKETS / 100) + 500 ? 'b' : 'a'"],
  ['the experiment name is left out of the hash, so every experiment places a visitor the same way', JS, 'return hash32(`${experiment}:${visitor}`) % BUCKETS;', 'return hash32(visitor) % BUCKETS;'],
  ['the bucket count is one short, so the buckets are not even', JS, ') % BUCKETS;', ') % (BUCKETS - 1);'],
  ['a split that is not a number is treated as 50', JS, 'if (!Number.isFinite(n)) return 0;', 'if (!Number.isFinite(n)) return 50;'],
  ['a browser that keeps no cookie is still counted, with an id it will not have next page', JS, "return readCookie(VISITOR_COOKIE) === fresh ? fresh : '';", 'return fresh;'],
  ['the visitor cookie lasts only the session', JS, '; max-age=${ONE_YEAR}', ''],
  ['the cookie is not marked Secure on https', JS, "const secure = location.protocol === 'https:' ? '; Secure' : '';", "const secure = '';"],
  ['a paused experiment is still counted', JS, "if (mode === 'control_only') return { variant: 'a', counted: false };", "if (mode === 'control_only') return { variant: 'a', counted: true };"],
  ['a shipped winner is still counted', JS, "if (mode === 'variant_only') return { variant: 'b', counted: false };", "if (mode === 'variant_only') return { variant: 'b', counted: true };"],
  ['the conversion always says variant a', JS, 'variant_id: this.dataset.variant, conversion_name', "variant_id: 'a', conversion_name"],
  ['the conversion event named in the section is ignored', JS, "this.eventName = this.dataset.conversionEvent || 'cart:added';", "this.eventName = 'cart:added';"],
  ['any click on the element counts as a conversion', JS, "if (event.target.closest && event.target.closest('[data-ab-convert]')) this.convert('click');", "this.convert('click');"],
  ['the theme editor preview counts like a visitor', JS, "const result = this.hasAttribute('data-preview')", 'const result = false'],
  ['a flash of the control: the script is deferred, so the page paints before it chooses', LIQUID, `<script src="{{ 'ab-test.js' | asset_url }}"></script>`, `<script src="{{ 'ab-test.js' | asset_url }}" defer></script>`],
  ['a flash of the control: nothing hides the variants until one is chosen', CSS, ".ab-cta [data-ab-variant] {\n  display: none;\n}", ''],
  ['the control is not shown when the script never loads', CSS, ".ab-cta ab-test:not(:defined) [data-ab-variant='a'],\n", ''],
  ['the experiment name is not cleaned', LIQUID, "| handleize | default: 'cta-copy'", "| default: 'cta-copy'"],
  ['the section prints a fixed split of 50', LIQUID, 'data-split="{{ split }}"', 'data-split="50"'],
  ['the section prints a fixed mode', LIQUID, 'data-mode="{{ mode | escape }}"', 'data-mode="running"'],
  ['the theme editor preview is not marked, so it shows one variant and counts', LIQUID, '{% if request.design_mode %}\n        data-preview\n      {% endif %}', ''],
];

runMutants(path.join(__dirname, 'ab_harness.test.cjs'), mutants).then((ok) => process.exit(ok ? 0 : 1));
