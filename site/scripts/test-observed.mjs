// Synthetic export only. Check both builders, the PHP runtime and short-range forecasts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Start at 23:30 Zurich time. Day two is still open despite having 20 hours.
const rows = [];
for (let i = 0; i < 44 * 20; i++) {
  const h = Math.floor(i / 20);
  if (h === 4 || h === 5) continue;
  const time = new Date(Date.parse('2026-11-30T22:30Z') + i * 180_000);
  rows.push({
    fetched_at: time.toISOString().slice(0, 19).replace('T', ' '),
    tunnel_status: h === 9 || h === 10 ? 'closed' : 'open',
    closure_reason: h === 9 ? "Unfall, l'auto" : h === 10 ? 'Baustelle' : null,
    north_queue_km: i === 12 ? 2 : i === 155 ? 30 : h === 7 ? 3 : h === 10 ? 4 : null,
    south_queue_km: h <= 6 ? 1 : h === 8 ? 5 : null,
    pass_note: "Some, 'quoted' text (with parentheses);",
  });
}

const dir = mkdtempSync(join(tmpdir(), 'observed-test-'));
const run = (name, text) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return spawnSync(process.execPath, ['scripts/build-observed-days.mjs', path, '--stdout'], { encoding: 'utf8' });
};
try {
  const columns = Object.keys(rows[0]);
  const header = 'INSERT INTO `gotthard_snapshots` (`' + columns.join('`, `') + '`) VALUES\r\n';
  const sqlValue = (v) => typeof v === 'string' ? "'" + v.replaceAll("'", "\\'") + "'" : v ?? 'NULL';
  const batch = (part) => header + part.map((r) => '(' + Object.values(r).map(sqlValue).join(', ') + ')').join(',\r\n') + ';\r\n';
  const sql = batch(rows.slice(0, 13)) + batch(rows.slice(13)) + 'INSERT INTO `gotthard_weather` (`id`) VALUES\n(1);';
  const result = run('fixture.sql', sql);
  assert.equal(result.status, 0, result.stderr);
  const { days, meta } = JSON.parse(result.stdout);
  assert.equal(meta.spikesCorrected, 2);
  assert.equal(meta.incidentReadingsExcluded, 20);
  assert.deepEqual(days.map((d) => d.d), ['2026-12-01']);
  assert.deepEqual(days[0].n.slice(7, 11), [3, 0, null, 4]);
  assert.equal(days[0].n[0], 0);
  assert.deepEqual(days[0].s.slice(3, 9), [0, null, null, 1, 0, 5]);
  const csv = rows.map((r) => Object.values(r).map((v) => v === null ? 'NULL' : JSON.stringify(v)).join(','));
  assert.deepEqual(JSON.parse(run('fixture.csv', [columns.join(','), ...csv].join('\n')).stdout).days, days);
  assert.notEqual(run('partial.sql', batch(rows) + header).status, 0);

  const lib = fileURLToPath(new URL('../../server/lib/ObservedDays.php', import.meta.url));
  const php = spawnSync('php', ['-r', `
    require ${JSON.stringify(lib)};
    $rows = json_decode(stream_get_contents(STDIN), true);
    echo json_encode(ObservedDays::build(new ArrayIterator($rows)));
  `], { input: JSON.stringify(rows), encoding: 'utf8' });
  if (php.error?.code === 'ENOENT') console.log('Skipping PHP parity (PHP unavailable)');
  else {
    assert.equal(php.status, 0, php.stderr);
    const server = JSON.parse(php.stdout);
    assert.deepEqual(server.days, days);
    for (const key of ['readings', 'staleReadingsZeroed', 'spikesCorrected', 'incidentReadingsExcluded']) {
      assert.equal(server.meta[key], meta[key]);
    }
  }
} finally {
  rmSync(dir, { recursive: true });
}

const bundle = await build({
  entryPoints: ['src/lib/observed-model.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
});
const { fitObservedModel, observedDayProfiles } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const level = { n: 1, s: 1 };
const training = Array.from({ length: 28 }, (_, i) => ({
  d: new Date(Date.UTC(2026, 9, 5 + i)).toISOString().slice(0, 10),
  n: Array(24).fill(0), s: Array(24).fill(0),
}));
// A recurring Monday queue on the north side and a single unusual Monday on the south.
training[14].n[12] = training[21].n[12] = training[21].s[12] = 8;
training[21].n[11] = null;
const model = fitObservedModel(training, () => level);
const forecast = (m, date = '2026-11-02') => observedDayProfiles(m, date, level);
const next = forecast(model);
assert.ok(next.n[12] > next.s[12] && next.s[12] > 0);
assert.equal(next.n[11], forecast({ ...model, persistWeight: 0 }).n[11]);
for (const key of ['n', 's']) {
  assert.ok(next[key].every((v, h) => Number.isFinite(v) && v >= 0 && next[key + 'High'][h] >= v));
}
const missing = fitObservedModel(training.filter((_, i) => i !== 21), () => level);
assert.deepEqual(forecast(missing), forecast({ ...missing, persistWeight: 0 }));
assert.deepEqual(forecast(model, '2028-11-06'), forecast({ ...model, persistWeight: 0 }, '2028-11-06'));
console.log('Observed days and forecast tests passed');
