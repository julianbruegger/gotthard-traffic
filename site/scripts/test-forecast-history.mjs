import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreForecastHistory } from './score-forecast-history.mjs';

const hours = (km, hour) => Array.from({ length: 24 }, (_, h) => h === hour ? km : 0);
const forecast = date => ({
  date, holiday: 'Easter holidays', schoolHoliday: true, confidence: 'low',
  north: { peakMin: 60, peakHour: 11, busyMin: 70 },
  south: { peakMin: 0, peakHour: null, busyMin: 15 },
});
const archive = (date, days, observed = null) => ({
  schema: 1, modelVersion: 'fixture', capturedAt: date + 'T13:00:00Z', generated: date + 'T12:00:00Z',
  days, observed,
});

// Exercise the PHP writer's real schema when PHP is installed.
const php = spawnSync('php', [
  fileURLToPath(new URL('../../server/cron/tests/test-forecast-history.php', import.meta.url)), '--fixture',
], { encoding: 'utf8' });
if (php.error?.code !== 'ENOENT') assert.equal(php.status, 0, php.stderr);
const captured = php.status === 0 ? JSON.parse(php.stdout) : {
  ...archive('2026-03-30', [forecast('2026-03-31')]),
  generated: '2026-03-28T18:45:01.204Z', capturedAt: '2026-03-29T22:01:00.000+00:00',
};
const prior = { ...captured, capturedAt: '2026-03-29T08:00:00Z', observed: null };
const obs = { d: '2026-03-31', n: hours(4, 13), s: hours(3.5, 15) };
const after = archive('2026-04-01', [forecast('2026-04-02')], obs);
const { coverage, byGeneratedLeadDays, dayBefore } = scoreForecastHistory([after, prior, captured]);
assert.deepEqual(coverage, {
  lastCapture: '2026-04-01', captures: 3, builds: 2, uniqueBuildTargets: 2, scored: 1, pending: 1, missing: 0,
});
assert.deepEqual(Object.keys(byGeneratedLeadDays), ['2-3']); // Build generated 3 Swiss days ahead, sampled again 1 day ahead.
assert.equal(dayBefore.overall.southbound.peakBiasMin, 20);
assert.equal(dayBefore.overall.southbound.timingMaeHours, 2);
assert.equal(dayBefore.overall.southbound.jamPrecision, 1);
assert.equal(dayBefore.overall.northbound.peakBiasMin, -35);
assert.equal(dayBefore.overall.northbound.aboveBusyRate, 1);
assert.equal(dayBefore.overall.northbound.jamRecall, 0);
assert.equal(dayBefore.overall.northbound.jamPrecision, null);
assert.equal(dayBefore.overall.northbound.timingMaeHours, null);
assert.equal(dayBefore.byWeekStarting['2026-03-30'].southbound.count, 1);
assert.equal(dayBefore.byMonth['2026-03'].southbound.count, 1);
assert.equal(dayBefore.byHoliday['Easter holidays'].southbound.count, 1);
assert.equal(dayBefore.bySchoolHoliday.true.southbound.count, 1);
assert.equal(dayBefore.byConfidence.low.southbound.count, 1);
assert.equal(dayBefore.byModel.fixture.southbound.count, 1);
assert.equal(dayBefore.drift.southbound.status, 'insufficient-data');
const may = archive('2026-04-30', [{ ...forecast('2026-05-01'), holiday: 'Labour Day (1 May) · School break begins' }]);
const afterMay = archive('2026-05-02', [forecast('2026-05-03')], { ...obs, d: '2026-05-01' });
const grouped = scoreForecastHistory([may, afterMay]).dayBefore;
assert.equal(grouped.byHoliday['Labour Day (1 May)'].northbound.count, 1);
assert.equal(grouped.bySchoolHoliday.true.northbound.count, 1);
assert.equal(scoreForecastHistory([captured], [obs]).coverage.pending, 1); // Future supplemental data cannot unlock a target.
const sparse = { ...after, observed: { ...obs, n: [...Array(17).fill(0), ...Array(7).fill(null)] } };
assert.equal(scoreForecastHistory([captured, sparse]).coverage.missing, 1);
assert.equal(scoreForecastHistory([captured, sparse], [obs]).coverage.scored, 1);
assert.throws(() => scoreForecastHistory([prior, prior]), /Duplicate/);
assert.throws(() => scoreForecastHistory([{ ...captured, generated: after.generated }]), /timestamps/);
assert.throws(() => scoreForecastHistory([archive('2026-05-01', [forecast('2026-05-01')])]), /same-day/);
assert.throws(() => scoreForecastHistory([archive('2026-04-02', [], obs)]), /observation/);

// Two disjoint 28-day windows, a southbound increase only, across New Year.
const date = offset => new Date(Date.UTC(2026, 11, 1 + offset)).toISOString().slice(0, 10);
const dir = mkdtempSync(join(tmpdir(), 'forecast-score-'));
const files = [];
try {
  for (let i = 0; i <= 57; i++) {
    const record = archive(date(i), [forecast(date(i + 1))], {
      d: date(i - 1), n: hours(i >= 30 ? 4 : 6, 11), s: hours(0, 12),
    });
    const file = join(dir, date(i) + '.json');
    writeFileSync(file, JSON.stringify(record));
    files.push(file);
  }
  const cli = fileURLToPath(new URL('./score-forecast-history.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [cli, dir, '--fail-on-drift'], { encoding: 'utf8' });
  assert.equal(run.status, 2, run.stderr);
  const { drift, byWeekStarting } = JSON.parse(run.stdout).dayBefore;
  assert.equal(drift.southbound.prior.count, 28);
  assert.equal(drift.southbound.recent.peakMaeMin, 20);
  assert.equal(drift.southbound.status, 'review');
  assert.equal(drift.northbound.status, 'ok');
  assert.equal(byWeekStarting['2026-12-28'].northbound.count, 7);
} finally {
  for (const file of files) unlinkSync(file);
  rmdirSync(dir);
}
console.log('Forecast archive scoring passed.');
