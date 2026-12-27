// Score genuine build forecasts from the PHP collector. No model is refitted
// here. See docs/forecast-monitoring.md for denominators and archive format.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const swiss = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' });
const dayMs = 86_400_000;
const iso = day => new Date(day * dayMs).toISOString().slice(0, 10);
function dayNumber(date) {
  const day = Date.parse(date) / dayMs;
  if (!Number.isInteger(day) || iso(day) !== date) throw new Error('Invalid Swiss date');
  return day;
}

function actualPeak(km) {
  if (!Array.isArray(km) || km.length !== 24 || km.some(k => k !== null && (!Number.isFinite(k) || k < 0))) {
    throw new Error('Invalid observed hourly values');
  }
  const valid = km.filter(k => k !== null);
  if (valid.length < 18) return null;
  const max = Math.max(...valid);
  return { min: max * 10, hour: km.indexOf(max) };
}

function errors(prediction, actual) {
  const { peakMin, peakHour, busyMin } = prediction;
  if (!Number.isInteger(peakMin) || peakMin < 0 || !Number.isInteger(busyMin) || busyMin < peakMin
    || (peakHour !== null && (!Number.isInteger(peakHour) || peakHour < 0 || peakHour > 23))) {
    throw new Error('Invalid archived peak');
  }
  return {
    error: peakMin - actual.min,
    timing: actual.min >= 30 && peakMin > 0 && peakHour !== null ? Math.abs(peakHour - actual.hour) : null,
    predictedJam: peakMin >= 35, actualJam: actual.min >= 35, aboveBusy: actual.min > busyMin,
  };
}

const ratio = (n, d) => d ? Number((n / d).toFixed(3)) : null;
function stats(samples, direction) {
  const rows = samples.map(s => s[direction]);
  const sum = f => rows.reduce((total, r) => total + f(r), 0);
  const timingCount = sum(r => r.timing !== null);
  const hits = sum(r => r.predictedJam && r.actualJam);
  const predictedJams = sum(r => r.predictedJam);
  const actualJams = sum(r => r.actualJam);
  return {
    count: rows.length,
    peakMaeMin: ratio(sum(r => Math.abs(r.error)), rows.length),
    peakBiasMin: ratio(sum(r => r.error), rows.length),
    timingCount, timingMaeHours: ratio(sum(r => r.timing ?? 0), timingCount),
    predictedJams, actualJams, jamHits: hits,
    jamPrecision: ratio(hits, predictedJams), jamRecall: ratio(hits, actualJams),
    aboveBusyRate: ratio(sum(r => r.aboveBusy), rows.length),
  };
}

const directions = rows => ({ southbound: stats(rows, 'southbound'), northbound: stats(rows, 'northbound') });
function grouped(rows, key) {
  return Object.fromEntries(Object.entries(Object.groupBy(rows, key)).map(([label, group]) => [label, directions(group)]));
}

function drift(rows, end, direction) {
  const window = until => stats(rows.filter(r => r.day >= until - 28 && r.day < until), direction);
  const prior = window(end - 28);
  const recent = window(end);
  const enough = Math.min(prior.count, recent.count) >= 21;
  const worse = recent.peakMaeMin >= prior.peakMaeMin + 5 && recent.peakMaeMin >= 1.25 * prior.peakMaeMin;
  return { prior, recent, status: !enough ? 'insufficient-data' : worse ? 'review' : 'ok' };
}

function leadBucket({ lead }) {
  if (lead === 1) return '1';
  if (lead <= 3) return '2-3';
  if (lead <= 7) return '4-7';
  if (lead <= 14) return '8-14';
  if (lead <= 30) return '15-30';
  return lead <= 60 ? '31-60' : '61+';
}

export function scoreForecastHistory(history, supplementalDays = []) {
  const observations = new Map();
  const captures = new Map();
  const unique = new Map();
  const dayBefore = new Map();
  let latest = null;
  function observe({ d, n, s }) {
    const north = actualPeak(n);
    const south = actualPeak(s);
    if (north && south) observations.set(dayNumber(d), { north, south });
  }
  for (const day of supplementalDays) observe(day);
  for (const snapshot of history) {
    const captured = Date.parse(snapshot.capturedAt);
    const generated = Date.parse(snapshot.generated);
    if (snapshot.schema !== 1 || !Number.isFinite(generated) || !Number.isFinite(captured) || generated > captured) {
      throw new Error('Invalid archive version or timestamps');
    }
    const capture = dayNumber(swiss.format(captured));
    const build = dayNumber(swiss.format(generated));
    if (captures.has(capture)) throw new Error('Duplicate daily archive');
    captures.set(capture, generated);
    latest = latest === null ? capture : Math.max(latest, capture);
    if (snapshot.observed) {
      if (dayNumber(snapshot.observed.d) !== capture - 1) throw new Error('Expected yesterday’s observation');
      observe(snapshot.observed);
    }
    for (const row of snapshot.days) {
      const day = dayNumber(row.date);
      if (day <= capture) throw new Error('Archive contains a same-day or past target');
      const key = generated + '/' + row.date;
      if (!unique.has(key)) unique.set(key, { day, lead: day - build, model: snapshot.modelVersion, row });
      // A stale build is still the table available to visitors that morning.
      // Preserve its true lead while counting it just once per travel day here.
      if (day === capture + 1) dayBefore.set(day, key);
    }
  }
  if (latest === null) throw new Error('No daily forecast archives yet');
  const issued = [];
  const available = [];
  let pending = 0;
  let missing = 0;
  for (const [key, { day, lead, model, row }] of unique) {
    if (day >= latest) { pending++; continue; }
    const actual = observations.get(day);
    if (!actual) { missing++; continue; }
    const result = {
      day, lead, model, row,
      southbound: errors(row.north, actual.north),
      northbound: errors(row.south, actual.south),
    };
    issued.push(result);
    if (dayBefore.get(day) === key) available.push(result);
  }

  return {
    coverage: {
      lastCapture: iso(latest), captures: captures.size, builds: new Set(captures.values()).size,
      uniqueBuildTargets: unique.size, scored: issued.length, pending, missing,
    },
    byGeneratedLeadDays: grouped(issued, leadBucket),
    dayBefore: {
      overall: directions(available),
      byModel: grouped(available, r => r.model),
      // Combined labels have the public holiday first, then the school phase.
      // Keep all Easter travel together as the school phase changes.
      byHoliday: grouped(available, r => r.row.holiday?.split(' · ')[0] ?? 'No holiday label'),
      bySchoolHoliday: grouped(available, r => r.row.schoolHoliday ?? 'unknown'),
      byConfidence: grouped(available, r => r.row.confidence ?? 'unknown'),
      byWeekStarting: grouped(available, r => iso(r.day - (r.day + 3) % 7)),
      byMonth: grouped(available, r => r.row.date.slice(0, 7)),
      drift: { southbound: drift(available, latest, 'southbound'), northbound: drift(available, latest, 'northbound') },
    },
  };
}

function* readArchive(dir) {
  for (const name of readdirSync(dir).sort()) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
    const snapshot = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    if (swiss.format(new Date(snapshot.capturedAt)) !== name.slice(0, 10)) throw new Error('Archive filename mismatch');
    yield snapshot;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values, positionals } = parseArgs({
    allowPositionals: true, options: { observed: { type: 'string' }, 'fail-on-drift': { type: 'boolean' } },
  });
  const dir = positionals[0] ?? fileURLToPath(new URL('../../server/data/forecast-history/', import.meta.url));
  const days = values.observed ? JSON.parse(readFileSync(values.observed, 'utf8')).days : [];
  const report = scoreForecastHistory(readArchive(dir), days);
  console.log(JSON.stringify(report, null, 2));
  if (values['fail-on-drift'] && Object.values(report.dayBefore.drift).some(d => d.status === 'review')) {
    process.exitCode = 2;
  }
}
