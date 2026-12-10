// LIFESPAN: permanent
// Planted defects for scripts/clarity_snippet.py: one wrong line or one missing guard at a time, and tests/clarity_snippet.test.cjs must go red on each.
//   node tests/clarity_snippet_mutants.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'clarity_snippet.py');
const TEST = path.join(__dirname, 'clarity_snippet.test.cjs');
const source = fs.readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n');

const mutants = [
  ['the live theme is no longer refused', 'if theme["role"] == "main":', 'if False:'],
  ['install adds the line after </head> instead of before it', 'layout.replace("</head>", f"{LINE}\\n</head>", 1)', 'layout.replace("</head>", f"</head>\\n{LINE}", 1)'],
  ['install adds the line even when it is already there', 'if not has_line:\n            if "</head>" not in layout:', 'if True:\n            if "</head>" not in layout:'],
  ['the old layout is not saved before the change', 'if not has_line:\n            os.makedirs', 'if False:\n            os.makedirs'],
  ['the snippet loads the wrong host', 'https://www.clarity.ms/tag/', 'https://www.clarity.ms/tags/'],
  ['the snippet passes no project id', '"clarity", "script", "{project}"', '"clarity", "script", "x"'],
  ['remove leaves its newline behind', 'new = layout.replace(f"{LINE}\\n", "", 1)', 'new = layout.replace(LINE, "", 1)'],
  ['remove keeps the snippet', 'if snip is not None:\n        call(a.shop, token, "DELETE"', 'if False:\n        call(a.shop, token, "DELETE"'],
  ['status writes', 'if a.command == "status":\n        return', 'if a.command == "status":\n        call(a.shop, token, "PUT", f"themes/{a.theme}/assets.json", {"asset": {"key": "layout/theme.liquid", "value": layout}})\n        return'],
  ['install without --project is allowed', 'if a.command == "install" and not (a.project and re.fullmatch(r"[a-z0-9]{6,20}", a.project)):', 'if False:'],
  ['a project id with a quote is allowed', 're.fullmatch(r"[a-z0-9]{6,20}", a.project)', 're.match(r"[a-z0-9]{6,20}", a.project)'],
];

let missed = 0;
for (const [name, from, to] of mutants) {
  const hits = source.split(from).length - 1;
  if (hits !== 1) {
    console.log(`BROKEN MUTANT  ${name}: target text found ${hits} times, expected once`);
    missed += 1;
    continue;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-snippet-mutant-'));
  const file = path.join(dir, 'clarity_snippet.py');
  fs.writeFileSync(file, source.replace(from, () => to));
  const run = spawnSync(process.execPath, [TEST], { env: { ...process.env, CLARITY_SNIPPET: file }, encoding: 'utf8', timeout: 120000 });
  fs.rmSync(dir, { recursive: true, force: true });
  const caught = run.status !== 0 && run.status !== null;
  if (!caught) missed += 1;
  console.log(`${caught ? 'CAUGHT  ' : 'SURVIVED'}  ${name}${caught ? `  (${(run.stdout.match(/^FAIL .*/gm) || []).length} test(s) red)` : ''}`);
}
console.log(`\n${mutants.length - missed} of ${mutants.length} planted defects caught`);
process.exit(missed ? 1 : 0);
