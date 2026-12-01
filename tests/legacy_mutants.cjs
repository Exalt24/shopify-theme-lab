// LIFESPAN: permanent
// Mutation check for the legacy theme: copy legacy-theme/, plant ONE real defect in the copy (in the script, a section, the
// template, the layout, the settings files or the locale) and require tests/legacy_bundle_cart.test.cjs, pointed at the copy
// with LEGACY_DIR, to go red. A mutant that survives means a test is missing. A target text that is not found exactly once
// fails loudly, so a refactor cannot make this check pass by testing nothing, and a run that does not finish is not a catch.
//   node tests/legacy_mutants.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const THEME = path.join(ROOT, 'legacy-theme');
const TEST = path.join(__dirname, 'legacy_bundle_cart.test.cjs');

// [name, file inside legacy-theme, text that must occur exactly once, replacement]
const edits = [
  // the script
  ['the header cart target points at an element that is not there', 'assets/bundle-add-to-cart.js', "'header-cart': { selector: '#HeaderCartLink'", "'header-cart': { selector: '#HeaderCart'"],
  ['the cart summary target reads a source element the section does not print', 'assets/bundle-add-to-cart.js', "'cart-summary': { selector: '#CartSummary', source: '#CartSummary' }", "'cart-summary': { selector: '#CartSummary', source: '#CartSummaryX' }"],
  ["the script was not ported: its table still names Dawn's section ids", 'assets/bundle-add-to-cart.js', "'header-cart': {", "'cart-icon-bubble': {"],
  ['the legacy script drifts from the overlay script outside its target table', 'assets/bundle-add-to-cart.js', 'item.quantity > 0', 'item.quantity >= 0'],
  ['the sections refresh is skipped after the add', 'assets/bundle-add-to-cart.js', "await this.refresh(outcome === 'added');", ''],
  ['the 422 is ignored and treated as success', 'assets/bundle-add-to-cart.js', "if (response.ok) {\n          outcome = 'added';", "if (true) {\n          outcome = 'added';"],
  ['a refused add does not redraw the cart', 'assets/bundle-add-to-cart.js', "await this.refresh(outcome === 'added');", "if (outcome === 'added') await this.refresh(true);"],
  ['removal leaves the submit listener behind', 'assets/bundle-add-to-cart.js', "if (this.form) this.form.removeEventListener('submit', this.onSubmit);", ''],
  ['a slow older response can overwrite a newer one (no abort)', 'assets/bundle-add-to-cart.js', 'if (this.refreshing) this.refreshing.abort();\n      const controller', 'const controller'],
  ['removal does not abort the refresh in flight', 'assets/bundle-add-to-cart.js', 'if (this.refreshing) this.refreshing.abort();\n      this.refreshing = null;', 'this.refreshing = null;'],
  ['a second submit while the add is in flight is not ignored', 'assets/bundle-add-to-cart.js', 'if (this.busy) return;', ''],
  ['an error message is written as HTML', 'assets/bundle-add-to-cart.js', "this.message.textContent = text || '';", "this.message.innerHTML = text || '';"],
  ['an unchanged node is rewritten anyway', 'assets/bundle-add-to-cart.js', 'if (target.innerHTML.trim() !== source.innerHTML.trim()) target.innerHTML = source.innerHTML;', 'target.innerHTML = source.innerHTML;'],
  ['the sections request asks for JSON, so the store would answer with the cart', 'assets/bundle-add-to-cart.js', '          signal: controller.signal,\n', "          headers: { Accept: 'application/json' },\n          signal: controller.signal,\n"],
  ['a reply with none of the sections is reported as a success', 'assets/bundle-add-to-cart.js', "if (this.paint(sections) === 0) throw new Error('no section in the reply');", 'this.paint(sections);'],
  ['items it cannot read still block the normal form post', 'assets/bundle-add-to-cart.js', 'if (!this.items) return;', ''],
  // the section
  ['the section asks for a section id that does not exist', 'sections/bundle-contents.liquid', 'data-sections="header-cart,cart-summary"', 'data-sections="header-cart,cart-sum"'],
  ['the add endpoint loses its .js', 'sections/bundle-contents.liquid', 'data-add-url="{{ routes.cart_add_url }}.js"', 'data-add-url="{{ routes.cart_add_url }}"'],
  ['the line quantity is zero', 'sections/bundle-contents.liquid', '"quantity": 1', '"quantity": 0'],
  ['the line forgets what the bundle includes', 'sections/bundle-contents.liquid', '{{ includes_name | json }}: {{ includes_text | json }}', '{{ includes_name | json }}: ""'],
  ['the items attribute is not escaped', 'sections/bundle-contents.liquid', 'data-items="{{ items_json | strip | escape }}"', 'data-items="{{ items_json | strip }}"'],
  ['the colour ignores the theme setting', 'sections/bundle-contents.liquid', "{{ settings.color_bundle_bg | default: '#f2f2f2' }}", '#abcdef'],
  ['a preset is added to a static section', 'sections/cart-summary.liquid', '"name": "Cart summary"', '"name": "Cart summary", "presets": [{ "name": "Cart summary" }]'],
  // the cart sections
  ['the header cart loses the count id the stock ajax cart looks for', 'sections/header-cart.liquid', '<span id="CartCount">', '<span id="CartCnt">'],
  ['the header cart loses the id of its link', 'sections/header-cart.liquid', 'id="HeaderCartLink"', 'id="HeaderCartLnk"'],
  ['the cart summary drops the line properties', 'sections/cart-summary.liquid', '{%- if property_size > 0 -%}', '{%- if false -%}'],
  ['the cart summary reads item.properties.size, which the real store answered false for', 'sections/cart-summary.liquid', '{%- assign property_size = item.properties | size -%}', '{%- assign property_size = item.properties.size -%}'],
  // the template and the layout
  ['the template no longer places the bundle section', 'templates/page.sale-landing.liquid', "{% section 'bundle-contents' %}", ''],
  ['the template no longer places the cart summary', 'templates/page.sale-landing.liquid', "{% section 'cart-summary' %}", ''],
  ['the template places a section that does not exist', 'templates/page.sale-landing.liquid', "{% section 'bundle-contents' %}", "{% section 'bundle-content' %}"],
  ['the layout hard-codes the cart count again instead of placing the section', 'layout/theme.liquid', "{% section 'header-cart' %}", '<span id="CartCount">0</span>'],
  // the settings and the locale
  ['settings_data.json names a product that does not exist', 'config/settings_data.json', '"bundle_product": "rider-starter-bundle"', '"bundle_product": "no-such-bundle"'],
  ['settings_data.json goes back to the preset-name form of current', 'config/settings_data.json', '"current": {', '"current": "Default", "x": {'],
  ['settings_data.json stores a setting the section does not declare', 'config/settings_data.json', '"show_savings"', '"show_saving"'],
  ['the theme colour setting is not defined in settings_schema.json', 'config/settings_schema.json', '"id": "color_bundle_bg"', '"id": "color_bundle_background"'],
  ['the saving text is lost from the locale', 'locales/en.default.json', '"you_save": "You save {{ amount }} ({{ percent }}%)"', '"you_save": "Save {{ amount }}"'],
];
// [name, file to add, content]
const additions = [['an Online Store 2.0 JSON template is added to the legacy theme', 'templates/page.sale-landing.json', '{ "sections": {}, "order": [] }\n']];

const jobs = [];
let broken = 0;

function makeCopy(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `legacy-mutant-${label}-`));
  fs.cpSync(THEME, dir, { recursive: true });
  return dir;
}

for (const [name, file, from, to] of edits) {
  const source = fs.readFileSync(path.join(THEME, file), 'utf8').replace(/\r\n/g, '\n');
  const found = source.split(from).length - 1;
  if (found !== 1) {
    broken += 1;
    console.log(`BROKEN MUTANT  ${name}: target text found ${found} times in ${file}, expected once`);
    continue;
  }
  const dir = makeCopy('m');
  const target = path.join(dir, file);
  fs.writeFileSync(target, source.replace(from, to));
  // A mutant that does not parse would turn every test red for the wrong reason, so it is refused here.
  if (file.endsWith('.js') && spawnSync(process.execPath, ['--check', target]).status !== 0) {
    fs.rmSync(dir, { recursive: true, force: true });
    broken += 1;
    console.log(`BROKEN MUTANT  ${name}: the mutated script is not valid JavaScript`);
    continue;
  }
  jobs.push({ name, dir });
}
for (const [name, file, content] of additions) {
  const dir = makeCopy('a');
  fs.writeFileSync(path.join(dir, file), content);
  jobs.push({ name, dir });
}

// A run that timed out or could not start is not a caught defect: only a test run that finished and reported red is.
function runOne(job) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TEST], { env: { ...process.env, LEGACY_DIR: job.dir }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 240000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      fs.rmSync(job.dir, { recursive: true, force: true });
      if (code === null) return resolve({ line: `BROKEN RUN  ${job.name}: the test run did not finish (${signal})`, bad: true });
      const caught = code !== 0;
      const red = (out.match(/^FAIL .*/gm) || []).length;
      resolve({ line: `${caught ? 'CAUGHT  ' : 'SURVIVED'}  ${job.name}${caught ? `  (${red} test(s) red)` : ''}`, bad: !caught });
    });
  });
}

(async () => {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await runOne(jobs[i]);
    }
  }));
  let survived = broken;
  for (const r of results) {
    if (r.bad) survived += 1;
    console.log(r.line);
  }
  const total = jobs.length + broken;
  console.log(`${total - survived}/${total} mutants caught`);
  process.exit(survived ? 1 : 0);
})();
