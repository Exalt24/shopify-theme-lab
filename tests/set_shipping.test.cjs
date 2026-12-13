// LIFESPAN: permanent
// Tests for scripts/set_shipping.py against a stand-in Admin GraphQL server (no store is touched): the first run creates a flat rate and a free shipping rate in
// the Domestic zone and leaves the other rates alone, a second run changes nothing and says so, a changed price or threshold replaces only this script's own
// rates, --check writes nothing, a mutation the store silently ignores or refuses fails loudly, and a missing or malformed --shop or amount is refused before any request.
//   node tests/set_shipping.test.cjs
//   SET_SHIPPING=<path> node tests/set_shipping.test.cjs     tests a mutated copy of the script (tests/set_shipping_mutants.cjs)
// Needs python (python3 on Linux, python on Windows).
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const SCRIPT = process.env.SET_SHIPPING || path.join(__dirname, '..', 'scripts', 'set_shipping.py');
const PY = process.platform === 'win32' ? 'python' : 'python3';
const SHOP = 'test-store.myshopify.com';
const PROFILE = 'gid://shopify/DeliveryProfile/1';
const GROUP = 'gid://shopify/DeliveryLocationGroup/2';
const ZONE_DOMESTIC = 'gid://shopify/DeliveryZone/10';
const ZONE_INTL = 'gid://shopify/DeliveryZone/11';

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
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// A stand-in for the store's general delivery profile. Like the real store it reports a rate that has only an upper bound with an implicit lower bound of 0.0,
// and it gives a rate with a condition a second row whose id carries "?source=" (both found against the dev store).
// mode: 'normal' | 'ignore' (accepts the mutation and changes nothing) | 'refuse' (answers userErrors).
function standIn(mode = 'normal') {
  let next = 100;
  const rate = (zone, name, price, conditions = []) => ({ zone, id: `gid://shopify/DeliveryMethodDefinition/${next++}`, name, active: true, price, conditions });
  const state = {
    mode,
    requests: 0,
    mutations: [],
    rates: [
      rate(ZONE_DOMESTIC, 'Standard', '8.0'),
      rate(ZONE_DOMESTIC, 'Standard', '0.0', [['TOTAL_PRICE', 'GREATER_THAN_OR_EQUAL_TO', '70.0']]),
      rate(ZONE_DOMESTIC, 'Express', '15.0'),
      rate(ZONE_INTL, 'International Shipping', '30.0'),
    ],
  };
  const row = (r) => {
    const conditions = r.conditions.map(([field, operator, amount]) => ({ field, operator, conditionCriteria: { __typename: 'MoneyV2', amount, currencyCode: 'USD' } }));
    const onlyUpper = r.conditions.length > 0 && r.conditions.every((c) => c[1] === 'LESS_THAN_OR_EQUAL_TO');
    if (onlyUpper) conditions.push({ field: 'TOTAL_PRICE', operator: 'GREATER_THAN_OR_EQUAL_TO', conditionCriteria: { __typename: 'MoneyV2', amount: '0.0', currencyCode: 'USD' } });
    const id = r.conditions.length ? `${r.id}?source=RateRangeCondition&source_id=9` : r.id;
    return { id, name: r.name, active: r.active, rateProvider: { __typename: 'DeliveryRateDefinition', price: { amount: r.price, currencyCode: 'USD' } }, methodConditions: conditions };
  };
  const zoneNode = (id, name) => ({ zone: { id, name }, methodDefinitions: { nodes: state.rates.filter((r) => r.zone === id).map(row) } });
  const server = http.createServer((req, res) => {
    state.requests += 1;
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.headers['x-shopify-access-token'] !== 'test-token') return send(401, { errors: 'bad token' });
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { query, variables } = JSON.parse(body);
      if (!/\/admin\/api\/[^/]+\/graphql\.json$/.test(req.url)) return send(404, {});
      if (query.includes('deliveryProfiles')) {
        return send(200, {
          data: {
            deliveryProfiles: {
              nodes: [
                { id: 'gid://shopify/DeliveryProfile/9', name: 'A custom profile', default: false, profileLocationGroups: [] },
                {
                  id: PROFILE,
                  name: 'General profile',
                  default: true,
                  profileLocationGroups: [{ locationGroup: { id: GROUP }, locationGroupZones: { nodes: [zoneNode(ZONE_DOMESTIC, 'Domestic'), zoneNode(ZONE_INTL, 'International')] } }],
                },
              ],
            },
          },
        });
      }
      if (query.includes('deliveryProfileUpdate')) {
        state.mutations.push(variables);
        if (state.mode === 'refuse') return send(200, { data: { deliveryProfileUpdate: { profile: null, userErrors: [{ field: ['profile'], message: 'Rate name is invalid' }] } } });
        if (state.mode === 'normal') {
          const p = variables.p;
          const gone = new Set(p.methodDefinitionsToDelete || []);
          state.rates = state.rates.filter((r) => !gone.has(r.id));
          for (const g of p.locationGroupsToUpdate || [])
            for (const z of g.zonesToUpdate || [])
              for (const d of z.methodDefinitionsToCreate || [])
                state.rates.push(rate(z.id, d.name, d.rateDefinition.price.amount, (d.priceConditionsToCreate || []).map((c) => ['TOTAL_PRICE', c.operator, c.criteria.amount])));
        }
        return send(200, { data: { deliveryProfileUpdate: { profile: { id: PROFILE }, userErrors: [] } } });
      }
      return send(400, { errors: 'unknown query' });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` })));
}

function run(base, args, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(PY, [SCRIPT, ...args], { env: { ...process.env, SHOPIFY_ADMIN_TOKEN: 'test-token', SHOPIFY_API_BASE: base, ...env }, timeout: 30000 });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
  });
}

const named = (s, name) => s.state.rates.filter((r) => r.name === name);
const others = (s) => s.state.rates.filter((r) => !['Flat rate', 'Free shipping over 50', 'Free shipping over 60'].includes(r.name)).map((r) => `${r.name}|${r.zone}|${r.price}|${JSON.stringify(r.conditions)}`);

(async () => {
  const a = await standIn();
  const before = others(a);
  await check('the first run creates a flat rate and a free shipping rate with the asked prices and thresholds', async () => {
    const r = await run(a.base, ['--shop', SHOP]);
    eq(r.code, 0, `exit code (${r.out.slice(0, 300)})`);
    const flat = named(a, 'Flat rate');
    const free = named(a, 'Free shipping over 50');
    eq(flat.length, 1, 'flat rates');
    eq(free.length, 1, 'free rates');
    eq([flat[0].price, flat[0].zone, flat[0].conditions], ['4.99', ZONE_DOMESTIC, [['TOTAL_PRICE', 'LESS_THAN_OR_EQUAL_TO', '49.99']]], 'the flat rate');
    eq([free[0].price, free[0].zone, free[0].conditions], ['0.00', ZONE_DOMESTIC, [['TOTAL_PRICE', 'GREATER_THAN_OR_EQUAL_TO', '50.00']]], 'the free rate');
    ok(/read back matches/.test(r.out), 'the output says the read back matches');
    ok(/Flat rate: 4\.99 USD/.test(r.out) && /Free shipping over 50: 0\.00 USD, subtotal >= 50\.00/.test(r.out), 'the output prints the rates it read back');
  });
  await check('the other rates, in both zones, are left exactly as they were', async () => {
    eq(others(a), before, 'the other rates');
  });
  await check('the mutation is sent for the right profile, group and zone', async () => {
    const m = a.state.mutations[0];
    eq(m.id, PROFILE, 'profile id');
    eq(m.p.locationGroupsToUpdate[0].id, GROUP, 'location group id');
    eq(m.p.locationGroupsToUpdate[0].zonesToUpdate[0].id, ZONE_DOMESTIC, 'zone id');
    ok(!m.p.methodDefinitionsToDelete, 'nothing is deleted on a first run');
  });
  await check('a second run changes nothing and says so', async () => {
    const mutations = a.state.mutations.length;
    const snapshot = JSON.stringify(a.state.rates);
    const r = await run(a.base, ['--shop', SHOP]);
    eq(r.code, 0, 'exit code');
    eq(a.state.mutations.length, mutations, 'mutations after a second run');
    eq(JSON.stringify(a.state.rates), snapshot, 'rates after a second run');
    ok(/no change/.test(r.out), 'the output says no change');
  });
  await check('--check sends no mutation and exits 0 when the rates match', async () => {
    const mutations = a.state.mutations.length;
    const r = await run(a.base, ['--shop', SHOP, '--check']);
    eq(r.code, 0, 'exit code');
    eq(a.state.mutations.length, mutations, 'mutations');
  });
  await check('a new price and threshold replace only this script\'s own rates, with no duplicate left', async () => {
    const r = await run(a.base, ['--shop', SHOP, '--flat', '5.99', '--free-over', '60']);
    eq(r.code, 0, `exit code (${r.out.slice(0, 300)})`);
    eq(named(a, 'Flat rate').length, 1, 'flat rates');
    eq(named(a, 'Flat rate')[0].price, '5.99', 'flat price');
    eq(named(a, 'Flat rate')[0].conditions[0][2], '59.99', 'flat upper bound');
    eq(named(a, 'Free shipping over 50').length, 0, 'the old free rate');
    eq(named(a, 'Free shipping over 60').length, 1, 'the new free rate');
    eq(others(a), before, 'the other rates');
    ok(/read back matches/.test(r.out), 'read back matches');
  });
  a.server.close();

  const b = await standIn();
  await check('--check on a store without the rates writes nothing and exits 1', async () => {
    const r = await run(b.base, ['--shop', SHOP, '--check']);
    ok(r.code !== 0, 'a non zero exit code');
    eq(b.state.mutations.length, 0, 'mutations');
  });
  await check('a duplicate flat rate is repaired to one', async () => {
    const dup = { ...b.state.rates[2], id: 'gid://shopify/DeliveryMethodDefinition/900', name: 'Flat rate', price: '4.99', conditions: [['TOTAL_PRICE', 'LESS_THAN_OR_EQUAL_TO', '49.99']] };
    b.state.rates.push(dup, { ...dup, id: 'gid://shopify/DeliveryMethodDefinition/901' });
    const r = await run(b.base, ['--shop', SHOP]);
    eq(r.code, 0, `exit code (${r.out.slice(0, 300)})`);
    eq(named(b, 'Flat rate').length, 1, 'flat rates');
    const sent = b.state.mutations[0].p.methodDefinitionsToDelete;
    ok(sent.includes('gid://shopify/DeliveryMethodDefinition/900') && sent.every((id) => !id.includes('?')), 'deletes name the plain ids');
  });
  await check('when only one rate is wrong, the other one is left alone (same id, not sent again)', async () => {
    const flatId = named(b, 'Flat rate')[0].id;
    named(b, 'Free shipping over 50')[0].price = '2.00';
    const r = await run(b.base, ['--shop', SHOP]);
    eq(r.code, 0, `exit code (${r.out.slice(0, 300)})`);
    eq(named(b, 'Flat rate').map((x) => x.id), [flatId], 'the flat rate');
    eq(named(b, 'Free shipping over 50').map((x) => x.price), ['0.00'], 'the free rate price');
    const last = b.state.mutations[b.state.mutations.length - 1].p;
    eq(last.locationGroupsToUpdate[0].zonesToUpdate[0].methodDefinitionsToCreate.map((d) => d.name), ['Free shipping over 50'], 'the rates created');
  });
  b.server.close();

  const c = await standIn('ignore');
  await check('a mutation the store accepts but does not apply fails loudly', async () => {
    const r = await run(c.base, ['--shop', SHOP]);
    ok(r.code !== 0, 'a non zero exit code');
    ok(/READ BACK DIFFERS/.test(r.out), 'the output says the read back differs');
  });
  c.server.close();

  const d = await standIn('refuse');
  await check('a refused mutation (userErrors) exits non zero with the message', async () => {
    const r = await run(d.base, ['--shop', SHOP]);
    ok(r.code !== 0, 'a non zero exit code');
    ok(/Rate name is invalid/.test(r.out), 'the output quotes the error');
  });
  d.server.close();

  const e = await standIn();
  await check('no --shop is refused before any request', async () => {
    const r = await run(e.base, []);
    ok(r.code !== 0, 'a non zero exit code');
    ok(/--shop is required/.test(r.out), 'the refusal says why');
    eq(e.state.requests, 0, 'requests');
  });
  await check('a domain that is not myshopify.com is refused before any request', async () => {
    for (const bad of ['example.com', 'test-store.myshopify.com.evil.io', 'https://test-store.myshopify.com', 'Test Store.myshopify.com']) {
      const r = await run(e.base, ['--shop', bad]);
      ok(r.code !== 0, `a non zero exit code for ${bad}`);
    }
    eq(e.state.requests, 0, 'requests');
  });
  await check('a malformed amount is refused before any request', async () => {
    for (const args of [['--flat', 'abc'], ['--flat', '-1'], ['--flat', '4.999'], ['--free-over', 'x'], ['--free-over', '0']]) {
      const r = await run(e.base, ['--shop', SHOP, ...args]);
      ok(r.code !== 0, `a non zero exit code for ${args.join(' ')}`);
    }
    eq(e.state.requests, 0, 'requests');
  });
  await check('a missing token is refused before any request', async () => {
    const r = await run(e.base, ['--shop', SHOP], { SHOPIFY_ADMIN_TOKEN: '' });
    ok(r.code !== 0, 'a non zero exit code');
    eq(e.state.requests, 0, 'requests');
  });
  await check('an unknown zone is refused and nothing is written', async () => {
    const r = await run(e.base, ['--shop', SHOP, '--zone', 'Mars']);
    ok(r.code !== 0, 'a non zero exit code');
    ok(/Domestic/.test(r.out), 'the refusal lists the zones');
    eq(e.state.mutations.length, 0, 'mutations');
  });
  await check('a wrong token fails with the HTTP status and writes nothing', async () => {
    const r = await run(e.base, ['--shop', SHOP], { SHOPIFY_ADMIN_TOKEN: 'wrong' });
    ok(r.code !== 0 && /401/.test(r.out), 'a non zero exit code naming 401');
    eq(e.state.mutations.length, 0, 'mutations');
  });
  e.server.close();

  let failed = 0;
  for (const [name, pass, why] of results) {
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : `  <- ${why}`}`);
    if (!pass) failed += 1;
  }
  console.log(`\n${results.length - failed} of ${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
