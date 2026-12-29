import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: `
    export { parsePlan, planPath, DRIVE_MINUTES } from './src/lib/share-plan';
    export { LANGS, translations } from './src/lib/i18n';
    export { ROUTES, lookupPath } from './src/lib/routes';
    export { planArrivals } from './src/lib/planner';
    export { suggestDiversions } from './src/lib/diversion';
    export { generateDayCurve } from './src/lib/forecast';
    export { fmtTime } from './src/lib/swiss-time';
  `, resolveDir: process.cwd() },
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { planArrivals, suggestDiversions, generateDayCurve, fmtTime, parsePlan, planPath, DRIVE_MINUTES, LANGS, translations, ROUTES, lookupPath } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const now = new Date('2026-08-09T12:00:00Z');
const data = {
  updated: now.toISOString(),
  tunnel: { status: 'congested', north: { queueKm: 1, waitMinutes: 10 }, south: { queueKm: 6, waitMinutes: 60 } },
  pass: { status: 'open' },
};
const compare = (portal, at = now) => suggestDiversions(data, 'en', portal, at);
assert.equal(compare('north').trigger, false);
assert.equal(compare('south').trigger, true);
assert.deepEqual(compare('north').routes.map(r => r.difference), [35, 50, 110]);
assert.deepEqual(compare('south').routes.map(r => r.difference), [-15, 0, 60]);
assert.equal(compare('south', new Date(+now + 21 * 60000)).wait, null);
const unavailable = suggestDiversions(null, 'de');
assert.ok(unavailable.routes.every(r => r.difference === null && !r.recommended));
assert.equal(unavailable.routes.find(r => r.id === 'gotthard-pass').available, false);
data.tunnel.south.waitMinutes = 100;
for (const status of ['unknown', 'restricted', 'closed']) {
  data.pass.status = status;
  const pass = compare('south').routes.find(r => r.id === 'gotthard-pass');
  assert.equal(pass.difference, null);
  assert.equal(pass.recommended, false);
}
data.tunnel.south.waitMinutes = null;
assert.equal(compare('south').wait, null);
data.tunnel.south.queueKm = null;
assert.equal(compare('south').wait, 0);
data.tunnel.status = 'closed';
assert.ok(compare('north').routes.every(r => r.difference === null));

for (const side of ['north', 'south']) {
  const plan = planArrivals(now, 60, side, 'en');
  const curve = generateDayCurve(now, 'en');
  assert.deepEqual(plan.rows.map(row => fmtTime(row.arrival.time)), ['15:00', '16:00', '17:00']);
  assert.equal(plan.rows[0].arrival.typical, curve.points[90][side + 'Wait']);
  assert.ok(plan.quiet && plan.quiet.leave >= now);
  assert.equal(+plan.quiet.arrival - plan.quiet.leave, 3600000);
}
const midnight = planArrivals(new Date('2026-08-09T21:40:00Z'), 45, 'south', 'de');
assert.equal(fmtTime(midnight.rows[0].arrival.time), '00:25');
assert.equal(midnight.rows[0].arrival.typical, generateDayCurve(new Date('2026-08-10T10:00:00Z'), 'de').points[2].southWait);
for (const [start, expected] of [['2026-03-29T00:30:00Z', '03:30'], ['2026-10-25T00:30:00Z', '02:30']]) {
  assert.equal(fmtTime(planArrivals(new Date(start), 60, 'north', 'en').rows[0].arrival.time), expected);
}
const closure = { from: '2026-08-09T13:00:00Z', to: '2026-08-09T14:00:00Z' };
const blocked = planArrivals(now, 60, 'north', 'en', [closure]);
assert.ok(blocked.rows[0].arrival.closed);
assert.ok(!blocked.rows[1].arrival.closed);
assert.ok(blocked.quiet.arrival >= new Date(closure.to));
assert.equal(planArrivals(now, 60, 'north', 'en', [{ ...closure, to: null }]).quiet, null);
console.log('ok   direction, comparison, missing data, closures and Swiss arrival times');

// Shared settings are untrusted URL input. Use the same allowed values as the form.
for (const lang of LANGS) {
  assert.deepEqual(Object.keys(translations[lang]).sort(), Object.keys(translations.de).sort());
  for (const key in translations.de) {
    const tokens = text => (text.match(/\{[a-z]+\}/gi) ?? []).sort();
    assert.deepEqual(tokens(translations[lang][key]), tokens(translations.de[key]), lang + ' ' + key);
  }
  for (const [key, paths] of Object.entries(ROUTES)) {
    assert.deepEqual(lookupPath(paths[lang]), { key, lang });
  }
  for (const portal of ['north', 'south']) {
    for (const minutes of DRIVE_MINUTES) {
      const url = new URL(planPath(lang, { portal, minutes }), 'https://gotthard.jubr.app');
      assert.equal(url.pathname, ROUTES.home[lang]);
      assert.equal(url.hash, '#arrival-planner');
      assert.deepEqual(parsePlan(url.search), { portal, minutes });
    }
  }
}
for (const query of ['', '?drive=0', '?portal=south', '?portal=east&drive=60', '?portal=north&drive=-1',
  '?portal=south&drive=300', '?portal=north&drive=', '?portal=south&drive=1e2', '?portal=north&drive=60&drive=30',
  '?portal=south&portal=north&drive=15']) {
  assert.equal(parsePlan(query), null, query);
}
console.log('ok   share links, translated routes and placeholders in every language');
