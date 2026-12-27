#!/usr/bin/env node
// Derives per-day, per-direction congestion timeseries from the TCS Gotthard
// traffic-report history (tcs_gotthard_tweets.json) for the holiday model and its year-held-out tests.
//
// Output: site/src/data/historic-days.json — consumed by
// site/src/lib/holiday-model.ts.
//
// Usage: node site/scripts/build-historic-days.mjs <path/to/tcs_gotthard_tweets.json>

import { writeFileSync } from 'node:fs';
import { readReports, parseReport } from './tcs-reports.mjs';

const OUT = new URL('../src/data/historic-days.json', import.meta.url);

const tweets = readReports();

// days[iso][dir] = [[minuteOfDay, idx], ...] sorted by minute
const days = {};
let used = 0;
let firstIso = '9999';
let lastIso = '0000';

for (const t of tweets) {
  const report = parseReport(t);
  if (!report) continue;
  const { iso, minute: minuteOfDay, value: idx } = report;
  const dir = report.dir;
  ((days[iso] ??= {})[dir] ??= []).push([minuteOfDay, idx]);
  used++;
  if (iso < firstIso) firstIso = iso;
  if (iso > lastIso) lastIso = iso;
}

for (const iso of Object.keys(days)) {
  for (const dir of ['n', 's']) {
    if (days[iso][dir]) days[iso][dir].sort((a, b) => a[0] - b[0]);
  }
}

const data = {
  meta: {
    generatedAt: new Date().toISOString(),
    source: 'tcs_gotthard_tweets.json',
    usedReports: used,
    dateStart: firstIso,
    dateEnd: lastIso,
    note: 'Per Swiss-local day: sparse [minuteOfDay, km] congestion reports per direction (n = Nordportal/southbound, s = Südportal/northbound). Not a continuous curve — only sent while a jam is building/clearing.',
  },
  days,
};

writeFileSync(OUT, JSON.stringify(data) + '\n');

const dayCount = Object.keys(days).length;
console.log(`Read ${tweets.length} tweets, used ${used} congestion reports across ${dayCount} days`);
console.log(`Window: ${firstIso} → ${lastIso}`);
console.log(`Wrote ${OUT}`);
