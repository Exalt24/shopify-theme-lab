// LIFESPAN: permanent
// Tests for scripts/clarity_snippet.py against a stand-in Admin API server (no store is touched): the install writes one snippet and one render line,
// a second install changes nothing, remove puts layout/theme.liquid back byte for byte, status writes nothing, the live (main) theme is refused and a bad project id is refused.
//   node tests/clarity_snippet.test.cjs
//   CLARITY_SNIPPET=<path> node tests/clarity_snippet.test.cjs     tests a mutated copy of the script (tests/clarity_snippet_mutants.cjs)
// Needs python (python3 on Linux, python on Windows).
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const SCRIPT = process.env.CLARITY_SNIPPET || path.join(__dirname, '..', 'scripts', 'clarity_snippet.py');
const PY = process.platform === 'win32' ? 'python' : 'python3';
const ORIGINAL = '<!doctype html>\n<html>\n  <head>\n    <title>t</title>\n    {{ content_for_header }}\n  </head>\n  <body></body>\n</html>\n';
const LINE = "{% render 'clarity-tracking' %}";
const PROJECT = 'abc123xyz9';

const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push([name, true, '']);
  } catch (e) {
    results.push([name, false, String(e.message).split('\n')[0]]);
  }
};
const ok = (cond, what) => {
  if (!cond) throw new Error(what);
};
const eq = (got, want, what) => {
  if (got !== want) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// A stand-in for the three Admin API calls the script makes. `writes` counts every PUT and DELETE.
function standIn(role) {
  const state = { role, assets: { 'layout/theme.liquid': ORIGINAL }, writes: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.headers['x-shopify-access-token'] !== 'test-token') return send(401, { errors: 'bad token' });
    const m = /^\/admin\/api\/[^/]+\/themes\/(\d+)(\.json|\/assets\.json)$/.exec(url.pathname);
    if (!m) return send(404, { errors: 'no route' });
    if (m[2] === '.json') return send(200, { theme: { id: +m[1], name: 'stand-in', role: state.role } });
    const key = url.searchParams.get('asset[key]');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.method === 'GET') return key in state.assets ? send(200, { asset: { key, value: state.assets[key] } }) : send(404, { errors: 'not found' });
      if (req.method === 'PUT') {
        const a = JSON.parse(body).asset;
        state.assets[a.key] = a.value;
        state.writes += 1;
        return send(200, { asset: { key: a.key } });
      }
      if (req.method === 'DELETE') {
        delete state.assets[key];
        state.writes += 1;
        return send(200, {});
      }
      return send(405, {});
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` })));
}

function run(base, backupDir, args) {
  return new Promise((resolve) => {
    const p = spawn(PY, [SCRIPT, '--theme', '1', '--backup-dir', backupDir, ...args], { env: { ...process.env, SHOPIFY_ADMIN_TOKEN: 'test-token', SHOPIFY_API_BASE: base }, timeout: 30000 });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });
}

(async () => {
  const count = (s, sub) => s.split(sub).length - 1;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-snippet-'));
  const backup = path.join(dir, 'theme-liquid-before-clarity-1.liquid');

  const a = await standIn('unpublished');
  await check('install writes the snippet, one render line before </head>, and saves the old layout', async () => {
    const r = await run(a.base, dir, ['--project', PROJECT, 'install']);
    eq(r.code, 0, `exit code (${r.out.slice(0, 200)})`);
    const layout = a.state.assets['layout/theme.liquid'];
    eq(count(layout, LINE), 1, 'render lines in the layout');
    ok(layout.indexOf(LINE) < layout.indexOf('</head>'), 'the line is before </head>');
    const snip = a.state.assets['snippets/clarity-tracking.liquid'];
    ok(snip && snip.includes('https://www.clarity.ms/tag/"+i') && snip.includes(`"clarity", "script", "${PROJECT}"`), 'the snippet loads Clarity for the project id');
    eq(fs.readFileSync(backup, 'utf8'), ORIGINAL, 'the backup of the old layout');
  });
  await check('a second install changes nothing in the layout and does not overwrite the backup with the new layout', async () => {
    const before = a.state.assets['layout/theme.liquid'];
    const r = await run(a.base, dir, ['--project', PROJECT, 'install']);
    eq(r.code, 0, 'exit code');
    eq(a.state.assets['layout/theme.liquid'], before, 'layout after a second install');
    eq(fs.readFileSync(backup, 'utf8'), ORIGINAL, 'the backup still holds the first layout');
  });
  await check('status writes nothing', async () => {
    const w = a.state.writes;
    const r = await run(a.base, dir, ['status']);
    eq(r.code, 0, 'exit code');
    eq(a.state.writes, w, 'writes after status');
  });
  await check('remove puts the layout back byte for byte and deletes the snippet', async () => {
    const r = await run(a.base, dir, ['remove']);
    eq(r.code, 0, 'exit code');
    eq(a.state.assets['layout/theme.liquid'], ORIGINAL, 'layout after remove');
    ok(!('snippets/clarity-tracking.liquid' in a.state.assets), 'the snippet is gone');
  });
  a.server.close();

  const b = await standIn('main');
  await check('the live theme is refused and nothing is written', async () => {
    const r = await run(b.base, dir, ['--project', PROJECT, 'install']);
    ok(r.code !== 0, 'a non zero exit code');
    ok(/live theme/.test(r.out), 'the refusal says why');
    eq(b.state.writes, 0, 'writes on the live theme');
  });
  b.server.close();

  const c = await standIn('unpublished');
  await check('install without --project is refused before any write', async () => {
    const r = await run(c.base, dir, ['install']);
    ok(r.code !== 0, 'a non zero exit code');
    eq(c.state.writes, 0, 'writes');
  });
  await check('a project id with a quote or a space is refused before any write', async () => {
    for (const bad of ['a"b"c123', 'abc 123xyz', 'ABC123XYZ9', 'abc123xyz9"x', "abc123xyz9');alert(1);//"]) {
      const r = await run(c.base, dir, ['--project', bad, 'install']);
      ok(r.code !== 0, `a non zero exit code for ${bad}`);
    }
    eq(c.state.writes, 0, 'writes');
  });
  c.server.close();

  fs.rmSync(dir, { recursive: true, force: true });
  let failed = 0;
  for (const [name, pass, why] of results) {
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : `  <- ${why}`}`);
    if (!pass) failed += 1;
  }
  console.log(`\n${results.length - failed} of ${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
