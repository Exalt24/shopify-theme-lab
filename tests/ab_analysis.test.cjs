// LIFESPAN: permanent
// Tests for scripts/ab_analysis.cjs. The reference numbers were worked out independently with Python's statistics.NormalDist
// (exact normal CDF and inverse CDF), not with this file's own approximations, so a wrong formula shows up as a wrong number.
//   node tests/ab_analysis.test.cjs
//   AB_ANALYSIS=<path> node tests/ab_analysis.test.cjs     tests a mutated copy of the script (tests/ab_analysis_mutants.cjs)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const SCRIPT = process.env.AB_ANALYSIS || path.join(__dirname, '..', 'scripts', 'ab_analysis.cjs');
const { erfc, normalCdf, normalQuantile, sampleSizePerArm, analyse, parseCsv } = require(SCRIPT);

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push([name, true, '']);
  } catch (e) {
    results.push([name, false, String(e.message).split('\n')[0]]);
  }
}
const near = (got, want, tol, what) => {
  if (!(Math.abs(got - want) <= tol)) throw new Error(`${what}: got ${got}, want ${want} within ${tol}`);
};
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
};

check('the normal CDF and its inverse agree with the exact values', () => {
  near(normalCdf(0), 0.5, 2e-7, 'cdf(0)');
  near(normalCdf(1.959963984540054), 0.975, 2e-7, 'cdf(1.96)');
  near(normalCdf(-2.3263478740408408), 0.01, 2e-7, 'cdf(-2.326)');
  near(normalQuantile(0.975), 1.959963984540054, 1e-7, 'quantile .975');
  near(normalQuantile(0.8), 0.8416212335729143, 1e-7, 'quantile .8');
  near(normalQuantile(0.001), -3.090232306167813, 1e-6, 'quantile .001');
  near(erfc(0), 1, 2e-7, 'erfc(0)');
});

check('two proportion z test: 200/10000 against 250/10000 gives z 2.384 and p 0.0171', () => {
  const r = analyse({ aVisitors: 10000, aConversions: 200, bVisitors: 10000, bConversions: 250 });
  near(r.z, 2.3839951328405053, 1e-5, 'z');
  near(r.pValue, 0.017125828872194937, 2e-6, 'p');
  near(r.interval[0], 0.0008899129980008448, 1e-6, 'interval low');
  near(r.interval[1], 0.009110087001999157, 1e-6, 'interval high');
  near(r.relativeLift, 0.25, 1e-9, 'relative lift');
});

check('two proportion z test: 40/1000 against 55/1000 gives z 1.577 and p 0.1148', () => {
  const r = analyse({ aVisitors: 1000, aConversions: 40, bVisitors: 1000, bConversions: 55 });
  near(r.z, 1.5768738975745815, 1e-5, 'z');
  near(r.pValue, 0.11482454370731787, 2e-6, 'p');
  near(r.interval[0], -0.003632547891263594, 1e-6, 'interval low');
});

check('unequal arms: the pooled rate is conversions over visitors, not the mean of the two rates (z -7.647)', () => {
  const r = analyse({ aVisitors: 1000, aConversions: 100, bVisitors: 9000, bConversions: 400, split: 90 });
  near(r.z, -7.647191129018726, 1e-4, 'z');
});

check('a mild imbalance (5060 against 4940) is not a sample ratio problem: p 0.230', () => {
  const r = analyse({ aVisitors: 5060, aConversions: 100, bVisitors: 4940, bConversions: 100 });
  near(r.sampleRatioP, 0.23013934044341666, 2e-6, 'srm p');
  ok(!r.warnings.some((w) => w.startsWith('SAMPLE RATIO')), 'no warning');
  ok(!r.verdict.startsWith('INVALID'), r.verdict);
});

check('the smaller arm decides whether the sample is big enough: 100000 against 50000 is NOT READY for 80682 per arm', () => {
  const r = analyse({ aVisitors: 100000, aConversions: 2000, bVisitors: 50000, bConversions: 1100, split: 33 });
  ok(r.verdict.startsWith('NOT READY'), r.verdict);
});

check('equal rates give z 0, p 1 and an interval centred on zero', () => {
  const r = analyse({ aVisitors: 10000, aConversions: 500, bVisitors: 10000, bConversions: 500 });
  near(r.z, 0, 1e-12, 'z');
  near(r.pValue, 1, 1e-6, 'p');
  near(r.interval[0] + r.interval[1], 0, 1e-12, 'interval centre');
});

check('the sample size per arm matches the closed form: 2% baseline, 10% relative change needs 80682', () => {
  near(sampleSizePerArm(0.02, 0.1), 80682, 1, '2% / 10%');
  near(sampleSizePerArm(0.05, 0.2), 8158, 1, '5% / 20%');
  near(sampleSizePerArm(0.1, 0.1), 14751, 1, '10% / 10%');
  ok(sampleSizePerArm(0.02, 0.2) < sampleSizePerArm(0.02, 0.1), 'a larger change needs fewer visitors');
  ok(sampleSizePerArm(0.02, 0.1, 0.05, 0.9) > sampleSizePerArm(0.02, 0.1, 0.05, 0.8), 'more power needs more visitors');
});

check('a significant p value on too few visitors is NOT READY, whatever the p value says', () => {
  const r = analyse({ aVisitors: 10000, aConversions: 200, bVisitors: 10000, bConversions: 250 });
  ok(r.pValue < 0.05, 'the p value is under 0.05 (the trap)');
  ok(r.verdict.startsWith('NOT READY'), `verdict was ${r.verdict}`);
  ok(r.warnings.some((w) => w.startsWith('NOT ENOUGH VISITORS')), 'a sample size warning');
  eq(r.neededPerArm, 80682);
});

check('with the planned sample reached, the verdict reads the p value', () => {
  const win = analyse({ aVisitors: 90000, aConversions: 1800, bVisitors: 90000, bConversions: 2000, plannedPerArm: 80682 });
  ok(win.verdict.startsWith('READY: B differs from A (higher)'), win.verdict);
  const flat = analyse({ aVisitors: 90000, aConversions: 1800, bVisitors: 90000, bConversions: 1810, plannedPerArm: 80682 });
  ok(flat.verdict.startsWith('READY: no difference found'), flat.verdict);
  const worse = analyse({ aVisitors: 90000, aConversions: 2000, bVisitors: 90000, bConversions: 1800, plannedPerArm: 80682 });
  ok(worse.verdict.startsWith('READY: B differs from A (lower)'), worse.verdict);
});

check('a plan larger than the data is NOT READY even when the data would be enough for the default design', () => {
  const r = analyse({ aVisitors: 90000, aConversions: 1800, bVisitors: 90000, bConversions: 2000, plannedPerArm: 200000 });
  ok(r.verdict.startsWith('NOT READY'), r.verdict);
});

check('sample ratio mismatch: 5200 against 4800 on a 50/50 plan is chi square 16 and p 0.00006, and the verdict is INVALID', () => {
  const r = analyse({ aVisitors: 5200, aConversions: 100, bVisitors: 4800, bConversions: 100 });
  near(r.sampleRatioP, 6.334248366623996e-05, 5e-7, 'srm p');
  ok(r.verdict.startsWith('INVALID'), r.verdict);
  ok(r.warnings[0].startsWith('SAMPLE RATIO MISMATCH'), 'first warning');
  const fine = analyse({ aVisitors: 5000, aConversions: 100, bVisitors: 5000, bConversions: 100 });
  near(fine.sampleRatioP, 1, 1e-6, 'balanced p');
  ok(!fine.warnings.some((w) => w.startsWith('SAMPLE RATIO')), 'no warning when balanced');
});

check('the sample ratio check follows the planned split: 6500 against 3500 is fine for 35% on B and wrong for 50%', () => {
  const wrong = analyse({ aVisitors: 6500, aConversions: 100, bVisitors: 3500, bConversions: 100, split: 50 });
  ok(wrong.sampleRatioP < 0.001, 'mismatch at 50');
  const right = analyse({ aVisitors: 6500, aConversions: 100, bVisitors: 3500, bConversions: 100, split: 35 });
  near(right.sampleRatioP, 1, 1e-6, 'p at 35');
});

check('fewer than 100 conversions in an arm is warned about', () => {
  const r = analyse({ aVisitors: 200000, aConversions: 90, bVisitors: 200000, bConversions: 400 });
  ok(r.warnings.some((w) => w.startsWith('Fewer than 100 conversions')), 'warning');
});

check('bad input is refused, not computed', () => {
  const bad = [
    { aVisitors: 0, aConversions: 0, bVisitors: 10, bConversions: 0 },
    { aVisitors: 10, aConversions: 11, bVisitors: 10, bConversions: 0 },
    { aVisitors: 10.5, aConversions: 1, bVisitors: 10, bConversions: 1 },
    { aVisitors: 10, aConversions: -1, bVisitors: 10, bConversions: 1 },
    { aVisitors: 10, aConversions: 1, bVisitors: 10, bConversions: 1, split: 100 },
    { aVisitors: NaN, aConversions: 1, bVisitors: 10, bConversions: 1 },
  ];
  for (const input of bad) {
    let threw = false;
    try {
      analyse(input);
    } catch (e) {
      threw = e instanceof RangeError;
    }
    ok(threw, `accepted ${JSON.stringify(input)}`);
  }
});

check('a control that converted nobody gives no sample size and a NOT READY verdict, not a crash', () => {
  const r = analyse({ aVisitors: 1000, aConversions: 0, bVisitors: 1000, bConversions: 5 });
  eq(r.neededPerArm, null);
  ok(r.verdict.startsWith('NOT READY'), r.verdict);
});

check('the csv reader takes the GA4 style export and the command line prints the same verdict', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-csv-'));
  const file = path.join(dir, 'counts.csv');
  fs.writeFileSync(file, 'variant_id,exposures,conversions\na,10000,200\nb,10000,250\n');
  eq(parseCsv(fs.readFileSync(file, 'utf8')), { aVisitors: 10000, aConversions: 200, bVisitors: 10000, bConversions: 250 });
  const run = spawnSync(process.execPath, [SCRIPT, '--csv', file], { encoding: 'utf8' });
  ok(run.status === 0, `exit ${run.status}`);
  ok(run.stdout.includes('Verdict: NOT READY'), 'verdict line');
  ok(run.stdout.includes('p = 0.0171'), 'p value printed');
  ok(run.stdout.includes('Guidance:'), 'the no peeking guidance is always printed');
  const bad = spawnSync(process.execPath, [SCRIPT, '--a-visitors', '0'], { encoding: 'utf8' });
  ok(bad.status === 2, 'a refused input exits 2');
  fs.rmSync(dir, { recursive: true, force: true });
});

function eq(got, want) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

let failed = 0;
for (const [name, passed, why] of results) {
  if (!passed) failed += 1;
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${passed ? '' : '  <- ' + why}`);
}
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
