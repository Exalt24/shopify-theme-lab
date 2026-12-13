// LIFESPAN: permanent
// Shared by tests/ab_mutants.cjs and tests/funnel_mutants.cjs. Plants ONE defect at a time in a copy of a theme file, runs a test file
// against that copy and requires it to go red. A mutant that survives means a test is missing; a target that is not found exactly
// once fails loudly, so a refactor cannot make the check pass by testing nothing; a run that did not finish is not a caught defect.
//
// A mutant is [name, file, from, to] with file relative to the repo root:
//   assets/*.js, assets/*.css   served through FUNNEL_ASSET_DIR (assets/bundle-add-to-cart.js through BUNDLE_CART_JS, the way the
//                               older bundle suite does it)
//   sections/*.liquid, snippets/*.liquid   rendered through LIQUID_DIR, a scratch theme folder holding every section and snippet
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');

function prepare([name, file, from, to]) {
  const original = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
  const hits = original.split(from).length - 1;
  if (hits !== 1) return { name, broken: `target text found ${hits} times in ${file}, expected once` };
  const mutated = original.replace(from, () => to);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'funnel-mutant-'));
  const env = {};
  if (file.startsWith('assets/')) {
    const target = path.join(dir, path.basename(file));
    fs.writeFileSync(target, mutated);
    if (file.endsWith('.js') && spawnSync(process.execPath, ['--check', target]).status !== 0) {
      fs.rmSync(dir, { recursive: true, force: true });
      return { name, broken: `the mutated ${file} is not valid JavaScript` };
    }
    if (file === 'assets/bundle-add-to-cart.js') env.BUNDLE_CART_JS = target;
    else env.FUNNEL_ASSET_DIR = dir;
  } else {
    for (const folder of ['sections', 'snippets']) {
      fs.mkdirSync(path.join(dir, folder));
      for (const f of fs.readdirSync(path.join(ROOT, folder))) {
        if (f.endsWith('.liquid') && (folder === 'snippets' ? f.startsWith('funnel-') : /^(ab-|funnel-|bundle-|landing-)/.test(f))) fs.copyFileSync(path.join(ROOT, folder, f), path.join(dir, folder, f));
      }
    }
    fs.writeFileSync(path.join(dir, file), mutated);
    env.LIQUID_DIR = dir;
  }
  return { name, dir, env };
}

function runOne(testFile, job) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [testFile], { env: { ...process.env, ...job.env }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 240000);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      fs.rmSync(job.dir, { recursive: true, force: true });
      if (code === null) return resolve({ line: `BROKEN RUN  ${job.name}: the test run did not finish (${signal})`, bad: true });
      const caught = code !== 0;
      const failing = (out.match(/^FAIL .*/gm) || []).length;
      resolve({ line: `${caught ? 'CAUGHT  ' : 'SURVIVED'}  ${job.name}${caught ? `  (${failing} test(s) red)` : ''}`, bad: !caught });
    });
  });
}

async function runMutants(testFile, allMutants, { concurrency = 3 } = {}) {
  let mutants = allMutants;
  const jobs = [];
  const lines = [];
  let bad = 0;
  // MUTANT_MATCH=<text> runs only the mutants whose name contains it, so one defect can be tried again without the whole list.
  if (process.env.MUTANT_MATCH) mutants = mutants.filter((m) => m[0].includes(process.env.MUTANT_MATCH));
  for (const m of mutants) {
    const p = prepare(m);
    if (p.broken) {
      bad += 1;
      lines.push(`BROKEN MUTANT  ${p.name}: ${p.broken}`);
    } else jobs.push(p);
  }
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < jobs.length) {
        const i = next++;
        results[i] = await runOne(testFile, jobs[i]);
      }
    })
  );
  for (const r of results) {
    if (r.bad) bad += 1;
    lines.push(r.line);
  }
  for (const l of lines) console.log(l);
  console.log(`${mutants.length - bad}/${mutants.length} mutants caught`);
  return bad === 0;
}

module.exports = { runMutants };
