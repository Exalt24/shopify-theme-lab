// LIFESPAN: permanent
// Planted defects for scripts/ab_analysis.cjs: one wrong formula or one missing guard at a time, and tests/ab_analysis.test.cjs must
// go red on each. No browser, so the whole run takes seconds.
//   node tests/ab_analysis_mutants.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'ab_analysis.cjs');
const TEST = path.join(__dirname, 'ab_analysis.test.cjs');
const source = fs.readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n');

const mutants = [
  ['the z test uses the unpooled standard error', 'const z = sePooled === 0 ? 0 : (pb - pa) / sePooled;', 'const z = (pb - pa) / Math.sqrt((pa * (1 - pa)) / aVisitors + (pb * (1 - pb)) / bVisitors);'],
  ['the p value is one sided', 'const pValue = sePooled === 0 ? 1 : 2 * (1 - normalCdf(Math.abs(z)));', 'const pValue = sePooled === 0 ? 1 : 1 - normalCdf(Math.abs(z));'],
  ['the pooled rate is the mean of the two rates', 'const pooled = (aConversions + bConversions) / (aVisitors + bVisitors);', 'const pooled = (aConversions / aVisitors + bConversions / bVisitors) / 2;'],
  ['the interval is a 90 percent one', 'const zCrit = normalQuantile(1 - alpha / 2);', 'const zCrit = normalQuantile(1 - alpha);'],
  ['the sample size ignores power', 'const zb = normalQuantile(power);', 'const zb = 0;'],
  ['the sample size is per both arms together', 'return Math.ceil((top * top) / ((p2 - p1) * (p2 - p1)));', 'return Math.ceil((2 * top * top) / ((p2 - p1) * (p2 - p1)));'],
  ['the sample size takes an absolute change as the relative one', 'const p2 = p1 * (1 + mde);\n  const pbar', 'const p2 = p1 + mde;\n  const pbar'],
  ['the sample ratio check compares against 50/50 whatever the split', 'const expectedB = (total * split) / 100;', 'const expectedB = total / 2;'],
  ['the sample ratio mismatch no longer makes the verdict invalid', "if (srmP < 0.001) verdict = 'INVALID: fix the split first';\n  else if", 'if (false) verdict = "";\n  else if'],
  ['the sample ratio threshold is far too loose', 'if (srmP < 0.001) warnings.push', 'if (srmP < 0.5) warnings.push'],
  ['a short sample no longer blocks the verdict (the peeking trap)', 'const short = target !== null && Math.min(aVisitors, bVisitors) < target;', 'const short = false;'],
  ['the planned sample is ignored in favour of the default design', 'const target = plannedPerArm || needed;', 'const target = needed;'],
  ['the smaller arm is not the one compared with the target', 'Math.min(aVisitors, bVisitors) < target', 'Math.max(aVisitors, bVisitors) < target'],
  ['the few conversions warning is gone', 'if (Math.min(aConversions, bConversions) < 100) warnings.push', 'if (false) warnings.push'],
  ['more conversions than visitors is accepted', "if (aConversions > aVisitors || bConversions > bVisitors) throw new RangeError('an arm cannot have more conversions than visitors');", ''],
  ['a split of 100 is accepted', 'if (!(split > 0 && split < 100))', 'if (!(split > 0 && split <= 100))'],
  ['the no peeking guidance is not printed', "    'Guidance: fix the sample size", "    '' && 'Guidance: fix the sample size"],
  ['the normal CDF is shifted', 'const normalCdf = (z) => 0.5 * erfc(-z / Math.SQRT2);', 'const normalCdf = (z) => 0.5 * erfc(-z / Math.SQRT2) + 0.001;'],
];

let missed = 0;
for (const [name, from, to] of mutants) {
  const hits = source.split(from).length - 1;
  if (hits !== 1) {
    console.log(`BROKEN MUTANT  ${name}: target text found ${hits} times, expected once`);
    missed += 1;
    continue;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-analysis-mutant-'));
  const file = path.join(dir, 'ab_analysis.cjs');
  fs.writeFileSync(file, source.replace(from, () => to));
  const run = spawnSync(process.execPath, [TEST], { env: { ...process.env, AB_ANALYSIS: file }, encoding: 'utf8', timeout: 60000 });
  fs.rmSync(dir, { recursive: true, force: true });
  const caught = run.status !== 0 && run.status !== null;
  if (!caught) missed += 1;
  console.log(`${caught ? 'CAUGHT  ' : 'SURVIVED'}  ${name}${caught ? `  (${(run.stdout.match(/^FAIL .*/gm) || []).length} test(s) red)` : ''}`);
}
console.log(`${mutants.length - missed}/${mutants.length} mutants caught`);
process.exit(missed ? 1 : 0);
