#!/usr/bin/env node
// Condenses a phpMyAdmin CSV or SQL export of `gotthard_snapshots` (one ASTRA/DATEX
// reading every ~3 min) into compact per-day hourly queue lengths:
//
//   site/src/data/observed-days.json   — committed; consumed by src/lib/observed-model.ts
//
// The raw export (~25 MB) stays out of git (.gitignore). Re-run after each new
// export to refresh the forecast with the latest measured traffic:
//
//   node site/scripts/build-observed-days.mjs [path/to/gotthard_snapshots.csv]
//   node site/scripts/build-observed-days.mjs path/to/dump.sql
//   Append --stdout to inspect the aggregate without updating the bundle.
//
// Export settings (phpMyAdmin → table gotthard_snapshots → Export → Custom):
// CSV, "Put columns names in the first row", NULL kept as NULL, UTF-8.
//
// Cleaning applied before aggregation:
//  1. Stale reports: ASTRA often leaves a 1 km "Verkehrsüberlastung" message at
//     the Airolo portal active overnight after the afternoon jam has cleared —
//     the same 1 km reading then sits unchanged for 12–34 h. A ≤1 km reading
//     that has not changed for more than STALE_AFTER_MIN is zeroed.
//  2. Incident closures (Pannenfahrzeug, Brand, Unfall …): readings taken while
//     the bore is shut for an incident are excluded — those queues are real but
//     random, not part of the recurring pattern the forecast learns. Planned
//     roadworks ("Baustelle") are NOT treated as incidents: the collector flags
//     the whole multi-week campaign as "closed" around the clock even though the
//     bore only shuts at night, so that status is not trustworthy.
//  3. Isolated spikes: ignore one-off queues between clear readings, and
//     limit jumps of >=10 km that reverse within one polling interval.
//
// Bucketing: Europe/Zurich local time, each reading assigned to the NEAREST full
// hour (so hour h covers h−0:30 … h+0:29), which is how forecast.ts samples its
// hourly profiles (value at hh:00).

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');
const SRC = resolve(process.argv.slice(2).find((arg) => arg !== '--stdout') ?? resolve(REPO_ROOT, 'gotthard_snapshots.csv'));
const OUT = resolve(__dirname, '..', 'src', 'data', 'observed-days.json');

const STALE_AFTER_MIN = 120;
const STALE_MAX_KM = 1;
const MAX_GAP_MS = 30 * 60_000;
const NEIGHBOUR_MS = 10 * 60_000;

// ─── CSV ───────────────────────────────────────────────────────────────────────

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
      wasQuoted = true;
    } else if (ch === ',') {
      row.push(wasQuoted ? field : field === 'NULL' ? null : field);
      field = ''; wasQuoted = false;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(wasQuoted ? field : field === 'NULL' ? null : field);
      if (row.length > 1 || row[0]) rows.push(row);
      row = []; field = ''; wasQuoted = false;
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(wasQuoted ? field : field === 'NULL' ? null : field);
    rows.push(row);
  }
  return rows;
}

// Read only phpMyAdmin's column-named INSERTs, one tuple per line. Never
// execute the dump. Reject malformed or truncated batches before writing.
function parseSql(text) {
  let header;
  const rows = [];
  let inBatch = false;
  const field = /\s*('(?:[^'\\]|\\.|'')*'|NULL|-?\d+(?:\.\d+)?)\s*([,)])/iy;
  for (const line of text.split(/\r?\n/)) {
    if (!inBatch) {
      if (!/^INSERT INTO `gotthard_snapshots`/i.test(line)) continue;
      const columns = line.match(/^INSERT INTO `gotthard_snapshots` \(([^)]+)\) VALUES\s*$/i);
      if (!columns || (header && header !== columns[1])) throw new Error('Unsupported snapshot INSERT header');
      header = columns[1];
      inBatch = true;
      continue;
    }
    const row = [];
    field.lastIndex = 1;
    if (!line.startsWith('(')) throw new Error('Expected a snapshot tuple');
    while (true) {
      const match = field.exec(line);
      if (!match) throw new Error(`Invalid snapshot tuple at row ${rows.length + 1}`);
      const value = match[1];
      row.push(value.startsWith("'") ? value.slice(1, -1).replace(/''|\\'/g, "'") : value === 'NULL' ? null : value);
      if (match[2] === ')') break;
    }
    const end = line.slice(field.lastIndex).trim();
    if (end !== ',' && end !== ';') throw new Error('Expected one snapshot tuple per line');
    rows.push(row);
    inBatch = end === ',';
  }
  if (!header || inBatch) throw new Error('Missing or incomplete snapshot INSERTs');
  return [header.split(',').map((s) => s.trim().replaceAll('`', '')), ...rows];
}

const sql = /\.sql$/i.test(SRC);
const [header, ...body] = (sql ? parseSql : parseCsv)(readFileSync(SRC, 'utf8'));
const col = Object.fromEntries(header.map((h, i) => [h, i]));
for (const need of ['fetched_at', 'tunnel_status', 'closure_reason', 'north_queue_km', 'south_queue_km']) {
  if (!(need in col)) throw new Error(`Missing column "${need}" — is this a gotthard_snapshots export?`);
}
if (body.some((r) => r.length !== header.length)) throw new Error('Snapshot column count mismatch');

const num = (v) => (v == null || v === '' ? 0 : +v);
const readings = body
  .map((r) => ({
    t: Date.parse(r[col.fetched_at].replace(' ', 'T') + 'Z'), // DB stores UTC
    status: r[col.tunnel_status],
    reason: r[col.closure_reason] ?? '',
    N: num(r[col.north_queue_km]),
    S: num(r[col.south_queue_km]),
  }))
  .sort((a, b) => a.t - b.t);
if (readings.some((r) => ![r.t, r.N, r.S].every(Number.isFinite) || r.N < 0 || r.S < 0)) {
  throw new Error('Invalid snapshot time or queue length');
}

// ─── Cleaning ──────────────────────────────────────────────────────────────────

let staleZeroed = 0;
let spikes = 0;
for (const dir of ['N', 'S']) {
  const orig = readings.map((r) => r[dir]); // both filters use untouched neighbours
  let runStart = 0;
  for (let i = 0; i < readings.length; i++) {
    const r = readings[i];
    const prev = readings[i - 1], next = readings[i + 1];
    if (prev && (orig[i] !== orig[i - 1] || r.t - prev.t > MAX_GAP_MS)) runStart = i;
    if (r[dir] > 0 && r[dir] <= STALE_MAX_KM && r.t - readings[runStart].t > STALE_AFTER_MIN * 60_000) {
      r[dir] = 0;
      staleZeroed++;
    } else if (r[dir] > 0 && prev && next && r.t - prev.t <= NEIGHBOUR_MS && next.t - r.t <= NEIGHBOUR_MS) {
      const adjacent = Math.max(orig[i - 1], orig[i + 1]);
      if (adjacent === 0 || r[dir] - adjacent >= 10) {
        r[dir] = adjacent;
        spikes++;
      }
    }
  }
}

const isIncident = (r) => r.status === 'closed' && r.reason !== '' && !/baustelle/i.test(r.reason);
const incidentExcluded = readings.filter(isIncident).length;

// ─── Hourly aggregation (Swiss local, nearest hour) ───────────────────────────

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});
function swissHourKey(ms) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms + 30 * 60_000)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
}

const acc = new Map(); // day → { N: sum[24], S: sum[24], n: count[24] }
for (const r of readings) {
  if (isIncident(r)) continue;
  const { day, hour } = swissHourKey(r.t);
  let d = acc.get(day);
  if (!d) acc.set(day, (d = { N: new Array(24).fill(0), S: new Array(24).fill(0), n: new Array(24).fill(0) }));
  // Sum hundredths of a km to match PHP's half-up rounding at ties.
  d.N[hour] += Math.round(r.N * 100);
  d.S[hour] += Math.round(r.S * 100);
  d.n[hour]++;
}

// An hour needs a few readings to count (cron runs every ~3 min → ~20/hour).
const MIN_READINGS_PER_HOUR = 5;
// A day needs most of its hours, otherwise its daily level is unreliable.
const MIN_HOURS_PER_DAY = 18;

// The latest bucket is still open. At 23:30 Swiss time the last bucket
// of the day is complete and new readings belong to tomorrow.
const openDay = readings.length ? swissHourKey(readings.at(-1).t).day : null;
const days = [...acc.entries()]
  .filter(([d]) => d !== openDay)
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([d, v]) => {
    const hourly = (dir) =>
      v.n.map((cnt, h) => (cnt >= MIN_READINGS_PER_HOUR ? Math.round(v[dir][h] / cnt) / 100 : null));
    return { d, n: hourly('N'), s: hourly('S') };
  })
  .filter((day) => day.n.filter((x) => x !== null).length >= MIN_HOURS_PER_DAY);

if (!days.length) throw new Error('No days with enough readings to build the forecast');
const out = {
  meta: {
    generatedAt: new Date().toISOString(),
    source: `gotthard_snapshots (ASTRA DATEX II via opentransportdata.swiss), phpMyAdmin ${sql ? 'SQL' : 'CSV'} export`,
    firstReading: new Date(readings[0].t).toISOString(),
    lastReading: new Date(readings.at(-1).t).toISOString(),
    readings: readings.length,
    staleReadingsZeroed: staleZeroed,
    spikesCorrected: spikes,
    incidentReadingsExcluded: incidentExcluded,
    note: 'Mean queue km per Swiss-local hour (nearest-hour buckets). n = Nordportal Göschenen (southbound), s = Südportal Airolo (northbound). Estimated delay ≈ 10 min per km. null = too few readings.',
  },
  days,
};

if (process.argv.includes('--stdout')) {
  process.stdout.write(JSON.stringify(out) + '\n');
} else {
  writeFileSync(OUT, JSON.stringify(out) + '\n');
  console.log(`Read ${readings.length} readings (${out.meta.firstReading} → ${out.meta.lastReading})`);
  console.log(`Zeroed ${staleZeroed} stale readings, corrected ${spikes} spikes, excluded ${incidentExcluded} incident-closure readings`);
  console.log(`Wrote ${days.length} days to ${OUT}`);
}
