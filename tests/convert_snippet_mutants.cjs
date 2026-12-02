// LIFESPAN: permanent
// Planted defects for scripts/convert_snippet.py: one wrong line or one missing guard at a time, and tests/convert_snippet.test.cjs must go red on each.
//   node tests/convert_snippet_mutants.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'convert_snippet.py');
const TEST = path.join(__dirname, 'convert_snippet.test.cjs');
const source = fs.readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n');

const mutants = [
  ['the live theme is no longer refused', 'if theme["role"] == "main":', 'if False:'],
  ['install adds the line after </head> instead of before it', 'layout.replace("</head>", f"{LINE}\\n</head>", 1)', 'layout.replace("</head>", f"</head>\\n{LINE}", 1)'],
  ['install adds the line even when it is already there', 'if not has_line:\n            if "</head>" not in layout:', 'if True:\n            if "</head>" not in layout:'],
  ['the old layout is not saved before the change', 'if not has_line:\n            os.makedirs', 'if False:\n            os.makedirs'],
  ['the snippet points at the wrong project file', 'cdn-4.convertexperiments.com/v1/js/{src}.js', 'cdn-4.convertexperiments.com/v1/js/{src}-x.js'],
  ['remove leaves its newline behind', 'new = layout.replace(f"{LINE}\\n", "", 1)', 'new = layout.replace(LINE, "", 1)'],
  ['remove keeps the snippet', 'if snip is not None:\n        call(a.shop, token, "DELETE"', 'if False:\n        call(a.shop, token, "DELETE"'],
  ['status writes', 'if a.command == "status":\n        return', 'if a.command == "status":\n        call(a.shop, token, "PUT", f"themes/{a.theme}/assets.json", {"asset": {"key": "layout/theme.liquid", "value": layout}})\n        return'],
  ['install without --src is allowed', 'if not a.src:\n            sys.exit("--src is required for install")', 'if not a.src:\n            a.src = "0-0"'],
];

let missed = 0;
for (const [name, from, to] of mutants) {
  const hits = source.split(from).length - 1;
  if (hits !== 1) {
    console.log(`BROKEN MUTANT  ${name}: target text found ${hits} times, expected once`);
    missed += 1;
    continue;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-snippet-mutant-'));
  const file = path.join(dir, 'convert_snippet.py');
  fs.writeFileSync(file, source.replace(from, () => to));
  const run = spawnSync(process.execPath, [TEST], { env: { ...process.env, CONVERT_SNIPPET: file }, encoding: 'utf8', timeout: 120000 });
  fs.rmSync(dir, { recursive: true, force: true });
  const caught = run.status !== 0 && run.status !== null;
  if (!caught) missed += 1;
  console.log(`${caught ? 'CAUGHT  ' : 'SURVIVED'}  ${name}${caught ? `  (${(run.stdout.match(/^FAIL .*/gm) || []).length} test(s) red)` : ''}`);
}
console.log(`\n${mutants.length - missed} of ${mutants.length} planted defects caught`);
process.exit(missed ? 1 : 0);
