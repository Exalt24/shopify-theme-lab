// LIFESPAN: permanent
// Offline analysis of one A/B test with a conversion rate as the metric: the counts the theme's dataLayer events produce
// (experiment_exposure and experiment_conversion, counted per variant), in, and a plain verdict out. No network, no dependency.
//
//   node scripts/ab_analysis.cjs --a-visitors 10000 --a-conversions 200 --b-visitors 10000 --b-conversions 250
//   node scripts/ab_analysis.cjs --csv counts.csv --split 50 --mde 0.1 --planned-per-arm 81000
//   (counts.csv has the header variant_id,exposures,conversions and one row for a and one for b)
//
// What it computes:
//   - each rate, the absolute and relative difference, and a 95 percent interval for the difference (unpooled, normal approximation)
//   - a two proportion z test with the pooled standard error, two sided
//   - the sample size per arm the test needed to see --mde (the smallest RELATIVE change you care about, default 0.10) on the control's
//     rate at --alpha (default 0.05) and --power (default 0.8), and whether each arm got there
//   - a sample ratio check: a chi square test of the two arm sizes against --split (the share that was meant to see B, default 50)
// What it refuses to do: call a result before the planned sample size is reached. A p value read early is not the p value the test
// was designed for (looking until it dips under 0.05 turns a 5 percent false positive rate into a much larger one), so while the arms
// are short the verdict is NOT READY whatever the p value says.
// Accuracy: the normal distribution functions are accurate to about 1e-7, which is far inside what a conversion count can resolve.

function erfc(x) {
  // Numerical Recipes' Chebyshev fit, fractional error below 1.2e-7 everywhere.
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
    );
  return x >= 0 ? r : 2 - r;
}

const normalCdf = (z) => 0.5 * erfc(-z / Math.SQRT2);

// Acklam's rational approximation of the inverse normal CDF, relative error about 1e-9.
function normalQuantile(p) {
  if (!(p > 0 && p < 1)) throw new RangeError('probability must be strictly between 0 and 1');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - low) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// Visitors needed in EACH arm to detect a relative change of mde on a control rate of p1.
function sampleSizePerArm(p1, mde, alpha = 0.05, power = 0.8) {
  const p2 = p1 * (1 + mde);
  const pbar = (p1 + p2) / 2;
  const za = normalQuantile(1 - alpha / 2);
  const zb = normalQuantile(power);
  const top = za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((top * top) / ((p2 - p1) * (p2 - p1)));
}

function analyse({ aVisitors, aConversions, bVisitors, bConversions, split = 50, mde = 0.1, alpha = 0.05, power = 0.8, plannedPerArm = null }) {
  const counts = [aVisitors, aConversions, bVisitors, bConversions];
  if (!counts.every((n) => Number.isInteger(n) && n >= 0)) throw new RangeError('counts must be whole numbers from zero up');
  if (aVisitors === 0 || bVisitors === 0) throw new RangeError('each arm needs at least one visitor');
  if (aConversions > aVisitors || bConversions > bVisitors) throw new RangeError('an arm cannot have more conversions than visitors');
  if (!(split > 0 && split < 100)) throw new RangeError('split is the percentage that sees B, strictly between 0 and 100');

  const pa = aConversions / aVisitors;
  const pb = bConversions / bVisitors;
  const pooled = (aConversions + bConversions) / (aVisitors + bVisitors);
  const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / aVisitors + 1 / bVisitors));
  const z = sePooled === 0 ? 0 : (pb - pa) / sePooled;
  const pValue = sePooled === 0 ? 1 : 2 * (1 - normalCdf(Math.abs(z)));
  const seDiff = Math.sqrt((pa * (1 - pa)) / aVisitors + (pb * (1 - pb)) / bVisitors);
  const zCrit = normalQuantile(1 - alpha / 2);
  const diff = pb - pa;

  const total = aVisitors + bVisitors;
  const expectedB = (total * split) / 100;
  const expectedA = total - expectedB;
  const chi2 = (aVisitors - expectedA) ** 2 / expectedA + (bVisitors - expectedB) ** 2 / expectedB;
  const srmP = erfc(Math.sqrt(chi2 / 2));

  const needed = pa > 0 && pa * (1 + mde) < 1 ? sampleSizePerArm(pa, mde, alpha, power) : null;
  const target = plannedPerArm || needed;
  const warnings = [];
  if (srmP < 0.001) warnings.push(`SAMPLE RATIO MISMATCH: ${aVisitors} vs ${bVisitors} visitors when ${100 - split}/${split} was meant (chi square p = ${srmP.toExponential(1)}). The split or the exposure logging is broken; do not read the result.`);
  if (needed === null) warnings.push('The control converted nobody (or the change asked for is impossible), so the sample size cannot be worked out.');
  const short = target !== null && Math.min(aVisitors, bVisitors) < target;
  if (short) warnings.push(`NOT ENOUGH VISITORS: the smaller arm has ${Math.min(aVisitors, bVisitors)} and ${plannedPerArm ? 'the plan said' : `seeing a ${Math.round(mde * 100)}% relative change at ${Math.round((1 - alpha) * 100)}% confidence and ${Math.round(power * 100)}% power needs`} ${target} per arm. A p value read now is not the one the test was designed for.`);
  if (Math.min(aConversions, bConversions) < 100) warnings.push(`Fewer than 100 conversions in an arm (${aConversions} and ${bConversions}): the rates are noisy, a rule of thumb that is easy to ignore and costly to.`);

  let verdict;
  if (srmP < 0.001) verdict = 'INVALID: fix the split first';
  else if (short || target === null) verdict = 'NOT READY: keep collecting until the planned sample is reached, then read this once';
  else if (pValue < alpha) verdict = `READY: B differs from A (${diff > 0 ? 'higher' : 'lower'}) at the ${Math.round((1 - alpha) * 100)}% level`;
  else verdict = `READY: no difference found at the ${Math.round((1 - alpha) * 100)}% level (not the same as no difference: see the interval)`;

  return {
    rateA: pa, rateB: pb, difference: diff, relativeLift: pa === 0 ? null : diff / pa,
    interval: [diff - zCrit * seDiff, diff + zCrit * seDiff],
    z, pValue, sampleRatioP: srmP, neededPerArm: needed, targetPerArm: target, warnings, verdict,
  };
}

function format(r, input) {
  const pct = (x) => `${(x * 100).toFixed(2)}%`;
  const lines = [
    `A: ${input.aConversions} of ${input.aVisitors} (${pct(r.rateA)})`,
    `B: ${input.bConversions} of ${input.bVisitors} (${pct(r.rateB)})`,
    `Difference B - A: ${pct(r.difference)} points, 95% interval ${pct(r.interval[0])} to ${pct(r.interval[1])}${r.relativeLift === null ? '' : `, relative ${(r.relativeLift * 100).toFixed(1)}%`}`,
    `Two proportion z test: z = ${r.z.toFixed(3)}, p = ${r.pValue.toFixed(4)}`,
    `Sample ratio check: p = ${r.sampleRatioP < 0.0001 ? r.sampleRatioP.toExponential(1) : r.sampleRatioP.toFixed(4)}`,
    `Visitors needed per arm: ${r.neededPerArm === null ? 'unknown' : r.neededPerArm}${input.plannedPerArm ? ` (planned: ${input.plannedPerArm})` : ''}`,
    ...r.warnings.map((w) => `WARNING: ${w}`),
    `Verdict: ${r.verdict}`,
    'Guidance: fix the sample size, the metric and the smallest change you care about before the test starts, and read the result once, when each arm has reached it. Stopping the moment p dips under 0.05 is how a test finds a winner that is not there.',
  ];
  return lines.join('\n');
}

function parseCsv(text) {
  const rows = text.trim().split(/\r?\n/).map((l) => l.split(',').map((c) => c.trim()));
  const header = rows.shift().map((h) => h.toLowerCase());
  const col = (name) => header.indexOf(name);
  const byVariant = {};
  for (const row of rows) byVariant[row[col('variant_id')]] = { visitors: Number(row[col('exposures')]), conversions: Number(row[col('conversions')]) };
  if (!byVariant.a || !byVariant.b) throw new Error('the csv needs a row for variant a and a row for variant b (columns variant_id,exposures,conversions)');
  return { aVisitors: byVariant.a.visitors, aConversions: byVariant.a.conversions, bVisitors: byVariant.b.visitors, bConversions: byVariant.b.conversions };
}

module.exports = { erfc, normalCdf, normalQuantile, sampleSizePerArm, analyse, format, parseCsv };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const get = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  try {
    let counts;
    if (get('--csv')) counts = parseCsv(require('fs').readFileSync(get('--csv'), 'utf8'));
    else counts = { aVisitors: Number(get('--a-visitors')), aConversions: Number(get('--a-conversions')), bVisitors: Number(get('--b-visitors')), bConversions: Number(get('--b-conversions')) };
    const input = {
      ...counts,
      split: get('--split') === undefined ? 50 : Number(get('--split')),
      mde: get('--mde') === undefined ? 0.1 : Number(get('--mde')),
      alpha: get('--alpha') === undefined ? 0.05 : Number(get('--alpha')),
      power: get('--power') === undefined ? 0.8 : Number(get('--power')),
      plannedPerArm: get('--planned-per-arm') === undefined ? null : Number(get('--planned-per-arm')),
    };
    const result = analyse(input);
    console.log(argv.includes('--json') ? JSON.stringify(result, null, 2) : format(result, input));
  } catch (e) {
    console.error(`ab_analysis: ${e.message}`);
    console.error('usage: node scripts/ab_analysis.cjs --a-visitors N --a-conversions N --b-visitors N --b-conversions N [--split 50] [--mde 0.1] [--alpha 0.05] [--power 0.8] [--planned-per-arm N] [--json]');
    process.exit(2);
  }
}
