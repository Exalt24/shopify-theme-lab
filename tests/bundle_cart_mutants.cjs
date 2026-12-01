// LIFESPAN: permanent
// Mutation check for the bundle button: plant one real defect at a time, in the script or in the section's Liquid, and
// require tests/bundle_cart.test.cjs to go red. A mutant that survives means a test is missing; a target that is not
// found exactly once fails loudly, so a refactor cannot make this check pass by testing nothing.
//   node tests/bundle_cart_mutants.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TEST = path.join(__dirname, 'bundle_cart.test.cjs');
const JS = path.join(ROOT, 'assets', 'bundle-add-to-cart.js');
const LIQUID = path.join(ROOT, 'sections', 'bundle-contents.liquid');
const js = fs.readFileSync(JS, 'utf8').replace(/\r\n/g, '\n');
const liquid = fs.readFileSync(LIQUID, 'utf8').replace(/\r\n/g, '\n');

const scriptMutants = [
  ['the sections refresh is skipped after the add', 'await this.refresh(outcome === \'added\');', ''],
  ['the 422 is ignored and treated as success', 'if (response.ok) {\n          outcome = \'added\';', 'if (true) {\n          outcome = \'added\';'],
  ['a refused add does not redraw the cart (a partial add stays invisible)', 'await this.refresh(outcome === \'added\');', 'if (outcome === \'added\') await this.refresh(true);'],
  ['a refused add redraws loudly: success text and the drawer opens', 'await this.refresh(outcome === \'added\');', 'await this.refresh(true);'],
  ['removal leaves the submit listener behind', "if (this.form) this.form.removeEventListener('submit', this.onSubmit);", ''],
  ['a slow older response can overwrite a newer one (no abort)', 'if (this.refreshing) this.refreshing.abort();\n      const controller', 'const controller'],
  ['removal does not abort the refresh in flight', 'if (this.refreshing) this.refreshing.abort();\n      this.refreshing = null;', 'this.refreshing = null;'],
  ['the wrong section ids are requested', "encodeURIComponent(this.sectionIds.join(','))", "encodeURIComponent(this.sectionIds.map((id) => `${id}s`).join(','))"],
  ['a second submit while the add is in flight is not ignored', 'if (this.busy) return;', ''],
  ['the lock is never released', '        this.busy = false;\n', ''],
  ['an error message is written as HTML', "this.message.textContent = text || '';", "this.message.innerHTML = text || '';"],
  ['an unchanged node is rewritten anyway', 'if (target.innerHTML.trim() !== source.innerHTML.trim()) target.innerHTML = source.innerHTML;', 'target.innerHTML = source.innerHTML;'],
  ['the body is a bare array instead of { items }', 'body: JSON.stringify({ items: this.items }),', 'body: JSON.stringify(this.items),'],
  ['the drawer is not opened after the add', "if (drawer && typeof drawer.open === 'function') drawer.open();", ''],
  ['the drawer keeps its empty class', "drawer.classList.toggle('is-empty', fresh.classList.contains('is-empty'));", 'void 0;'],
  ['items it cannot read still block the normal form post', 'if (!this.items) return;', ''],
  ['the sections request asks for JSON, so the store answers with the cart and not the sections', '          signal: controller.signal,\n', "          headers: { Accept: 'application/json' },\n          signal: controller.signal,\n"],
  ['a reply with none of the sections is reported as a success', "if (this.paint(sections) === 0) throw new Error('no section in the reply');", 'this.paint(sections);'],
  ['an aborted refresh is reported as an error', "if (error.name === 'AbortError') return;", 'void 0;'],
];

const liquidMutants = [
  ['the section prints the wrong section id', 'data-sections="cart-icon-bubble,cart-drawer"', 'data-sections="cart-icon,cart-drawer"'],
  ['the sections request goes to the add endpoint', 'data-sections-url="{{ routes.cart_url }}"', 'data-sections-url="{{ routes.cart_add_url }}"'],
  ['the line quantity is zero', '"quantity": 1', '"quantity": 0'],
  ['the line forgets what the bundle includes', '{{ includes_name | json }}: {{ includes_text | json }}', '{{ includes_name | json }}: ""'],
  ['the add endpoint loses its .js', 'data-add-url="{{ routes.cart_add_url }}.js"', 'data-add-url="{{ routes.cart_add_url }}"'],
  ['the items attribute is not escaped', 'data-items="{{ items_json | strip | escape }}"', 'data-items="{{ items_json | strip }}"'],
];

let survived = 0;
let total = 0;
const jobs = [];

// A run that timed out or could not start is not a caught defect: only a test run that finished and reported red is.
function runOne(job) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TEST], { env: { ...process.env, ...job.env }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 240000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      fs.rmSync(job.dir, { recursive: true, force: true });
      if (code === null) return resolve({ job, line: `BROKEN RUN  ${job.name}: the test run did not finish (${signal})`, bad: true });
      const caught = code !== 0;
      const failing = (out.match(/^FAIL .*/gm) || []).length;
      resolve({ job, line: `${caught ? 'CAUGHT  ' : 'SURVIVED'}  ${job.name}${caught ? `  (${failing} test(s) red)` : ''}`, bad: !caught });
    });
  });
}
function broken(name, source, from) {
  total += 1;
  survived += 1;
  console.log(`BROKEN MUTANT  ${name}: target text found ${source.split(from).length - 1} times, expected once`);
}

for (const [name, from, to] of scriptMutants) {
  if (js.split(from).length !== 2) { broken(name, js, from); continue; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-js-mutant-'));
  const file = path.join(dir, 'bundle-add-to-cart.js');
  fs.writeFileSync(file, js.replace(from, to));
  // A mutant that does not parse would turn every test red for the wrong reason, so it is refused here.
  if (spawnSync(process.execPath, ['--check', file]).status !== 0) { fs.rmSync(dir, { recursive: true, force: true }); total += 1; survived += 1; console.log(`BROKEN MUTANT  ${name}: the mutated script is not valid JavaScript`); continue; }
  jobs.push({ name, env: { BUNDLE_CART_JS: file }, dir });
}
for (const [name, from, to] of liquidMutants) {
  if (liquid.split(from).length !== 2) { broken(name, liquid, from); continue; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-liquid-mutant-'));
  fs.mkdirSync(path.join(dir, 'sections'));
  fs.writeFileSync(path.join(dir, 'sections', 'bundle-contents.liquid'), liquid.replace(from, to));
  jobs.push({ name, env: { LIQUID_DIR: dir }, dir });
}

(async () => {
  // Three browsers at a time keeps the whole run to a couple of minutes.
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await runOne(jobs[i]);
    }
  }));
  for (const r of results) {
    total += 1;
    if (r.bad) survived += 1;
    console.log(r.line);
  }
  console.log(`${total - survived}/${total} mutants caught`);
  process.exit(survived ? 1 : 0);
})();
