// LIFESPAN: permanent
// A subset of the planted defects, run against the REAL development store: each one is served to the live page in place
// of the theme's script (BUNDLE_CART_JS, see tests/live_bundle_cart.cjs) and the live suite must go red. The full set runs
// against the stand-in storefront in tests/bundle_cart_mutants.cjs; this one shows the live suite is not blind either.
//   STORE_PASSWORD=... SHOPIFY_ADMIN_TOKEN=... [EDGE_SESSION=...] node tests/live_mutants.cjs
// Each runs only the live checks that change nothing in the store (LIVE_PART=a), about two minutes each. The defects that need an inventory
// change (a refused add not redrawn, a stale or removed refresh) are covered by the stand-in suite only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const js = fs.readFileSync(path.join(__dirname, '..', 'assets', 'bundle-add-to-cart.js'), 'utf8').replace(/\r\n/g, '\n');
const mutants = [
  ['the sections refresh is skipped after the add', "await this.refresh(outcome === 'added');", ''],
  ['the sections request asks for JSON, so the store answers with the cart and not the sections', '          signal: controller.signal,\n', "          headers: { Accept: 'application/json' },\n          signal: controller.signal,\n"],
  ['the wrong section ids are requested', "encodeURIComponent(this.sectionIds.join(','))", "encodeURIComponent(this.sectionIds.map((id) => `${id}s`).join(','))"],
  ['a second submit while the add is in flight is not ignored', 'if (this.busy) return;', ''],
];

// LIVE_MUTANT_ONLY=<index> runs one of them, so a long list can be run one command at a time.
const only = process.env.LIVE_MUTANT_ONLY === undefined ? null : Number(process.env.LIVE_MUTANT_ONLY);
const chosen = mutants.filter((m, i) => only === null || i === only);
let missed = 0;
for (const [name, from, to] of chosen) {
  if (js.split(from).length !== 2) {
    console.log(`BROKEN MUTANT  ${name}`);
    missed += 1;
    continue;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-mutant-'));
  const file = path.join(dir, 'bundle-add-to-cart.js');
  fs.writeFileSync(file, js.replace(from, to));
  const r = spawnSync(process.execPath, [path.join(__dirname, 'live_bundle_cart.cjs')], { env: { ...process.env, BUNDLE_CART_JS: file, LIVE_PART: "a" }, encoding: 'utf8', timeout: 570000 });
  fs.rmSync(dir, { recursive: true, force: true });
  if (r.status === null || r.error) {
    console.log(`BROKEN RUN  ${name}: did not finish`);
    missed += 1;
    continue;
  }
  const red = (r.stdout.match(/^FAIL .*/gm) || []).length;
  const restored = /\(restored\)/.test(r.stdout);
  console.log(`${r.status !== 0 ? 'CAUGHT  ' : 'SURVIVED'}  ${name}  (${red} live check(s) red${restored ? '' : ', INVENTORY NOT CONFIRMED RESTORED'})`);
  if (r.status === 0) missed += 1;
}
console.log(`${chosen.length - missed}/${chosen.length} live mutants caught`);
process.exit(missed ? 1 : 0);
