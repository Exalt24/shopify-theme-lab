// LIFESPAN: permanent
// Planted defects for scripts/set_shipping.py: one wrong line or one missing guard at a time, and tests/set_shipping.test.cjs must go red on each.
//   node tests/set_shipping_mutants.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'set_shipping.py');
const TEST = path.join(__dirname, 'set_shipping.test.cjs');
const source = fs.readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n');

const mutants = [
  ['--shop is no longer required', 'if not a.shop:', 'if False:'],
  ['a domain that is not myshopify.com is accepted', 'if not re.fullmatch(r"[a-z0-9][a-z0-9-]*\\.myshopify\\.com", a.shop):', 'if False:'],
  ['a domain with a suffix after myshopify.com is accepted', 'if not re.fullmatch(r"[a-z0-9][a-z0-9-]*\\.myshopify\\.com", a.shop):', 'if not re.match(r"[a-z0-9][a-z0-9-]*\\.myshopify\\.com", a.shop):'],
  ['a negative price is accepted', 'if value < 0 or value != value.quantize(CENT):', 'if value != value.quantize(CENT):'],
  ['a price with three decimals is accepted', 'if value < 0 or value != value.quantize(CENT):', 'if value < 0:'],
  ['the flat rate is set one cent too high', 'FLAT_NAME: (flat, [', 'FLAT_NAME: (flat + CENT, ['],
  ['the flat rate covers the same orders as the free one', 'LESS_THAN_OR_EQUAL_TO", free_over - CENT)', 'LESS_THAN_OR_EQUAL_TO", free_over)'],
  ['free shipping starts one cent late', 'GREATER_THAN_OR_EQUAL_TO", free_over)]),', 'GREATER_THAN_OR_EQUAL_TO", free_over + CENT)]),'],
  ['the free rate is not free', 'Decimal("0.00"), [("TOTAL_PRICE", "GREATER_THAN_OR_EQUAL_TO"', 'Decimal("1.00"), [("TOTAL_PRICE", "GREATER_THAN_OR_EQUAL_TO"'],
  ['the free rate has no threshold', 'd["priceConditionsToCreate"] = [', 'd["priceConditionsToCreate"] = [] and ['],
  ['a rate that already matches is created again', 'if ok[name]:\n            continue', 'if False:\n            continue'],
  ['a second run still sends a mutation', 'if all(ok.values()) and not stale:', 'if False:'],
  ['--check writes', 'if a.check:\n        sys.exit("check failed: the rates are not as asked")', 'if False:\n        sys.exit("check failed: the rates are not as asked")'],
  ['an old rate with the wrong price is kept next to the new one', 'delete += [r["id"] for r in rates.get(name, [])]  #', 'delete += []  #'],
  ['the delete names the id with the source suffix', '"id": m["id"].split("?")[0]', '"id": m["id"]'],
  ['the implicit lower bound is read as a condition', 'and not (c["operator"] == "GREATER_THAN_OR_EQUAL_TO" and money(c["conditionCriteria"]["amount"]) == 0)', ''],
  ['a stale free rate from another threshold is kept', 'if name not in want and OWN_FREE.fullmatch(name):', 'if False:'],
  ['the read back is not compared', 'if bad:\n        sys.exit(f"READ BACK DIFFERS', 'if False:\n        sys.exit(f"READ BACK DIFFERS'],
  ['a refused mutation is ignored', 'if result["userErrors"]:', 'if False:'],
  ['the wrong zone is updated', '"zonesToUpdate": [{"id": zone_id,', '"zonesToUpdate": [{"id": "gid://shopify/DeliveryZone/11",'],
  ['the first profile is used instead of the general one', 'profile = next((p for p in nodes if p["default"]), None)', 'profile = nodes[0]'],
  ['an unknown zone falls back to the first zone', 'raise SystemExit(f"no zone named', 'return profile["id"], zones[0][0], zones[0][1]["zone"]["id"], {}  # raise SystemExit(f"no zone named'],
  ['the token is not sent', '"X-Shopify-Access-Token": token', '"X-Shopify-Access-Token": "x"'],
];

let missed = 0;
for (const [name, from, to] of mutants) {
  const hits = source.split(from).length - 1;
  if (hits !== 1) {
    console.log(`BROKEN MUTANT  ${name}: target text found ${hits} times, expected once`);
    missed += 1;
    continue;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'set-shipping-mutant-'));
  const file = path.join(dir, 'set_shipping.py');
  fs.writeFileSync(file, source.replace(from, () => to));
  const run = spawnSync(process.execPath, [TEST], { env: { ...process.env, SET_SHIPPING: file }, encoding: 'utf8', timeout: 120000 });
  fs.rmSync(dir, { recursive: true, force: true });
  const caught = run.status !== 0 && run.status !== null;
  if (!caught) missed += 1;
  console.log(`${caught ? 'CAUGHT  ' : 'SURVIVED'}  ${name}${caught ? `  (${(run.stdout.match(/^FAIL .*/gm) || []).length} test(s) red)` : ''}`);
}
console.log(`\n${mutants.length - missed} of ${mutants.length} planted defects caught`);
process.exit(missed ? 1 : 0);
