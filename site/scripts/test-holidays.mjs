import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { build } from 'esbuild';
import { parseReport } from './tcs-reports.mjs';

const load = async (previous = false) => {
  const result = await build({
    stdin: {
      contents: [
        "export * from './src/lib/forecast';",
        "export * from './src/lib/forecast-days';",
        "export * from './src/lib/calendar-date';",
        "export * from './src/lib/travel-calendar';",
        "export * from './scripts/holiday-fit';",
        "export * from './scripts/astra-demand';",
        "export * from './scripts/shadow-forecast';",
      ].join('\n'),
      resolveDir: process.cwd(), loader: 'ts',
    },
    define: { 'import.meta.env': JSON.stringify({ PUBLIC_FORECAST_POLICY: previous ? 'previous' : '' }) },
    bundle: true, platform: 'node', format: 'esm', write: false,
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
};
const { generateDayCurve, generateForecast, forecastDaySummary, travelDay, travelLevel, shiftIso, issue,
  swissDayAtOffset, swissDayInfo, easterSundayIso, seasonAt, mergeReports, fitTemplates, sources, hourlyPath, astraDemand,
} = await load();
const date = iso => new Date(iso + 'T12:00:00Z');
const summary = iso => forecastDaySummary(date(iso));
assert.equal(easterSundayIso(2027), '2027-03-28');
assert.equal(easterSundayIso(2028), '2028-04-16');
assert.equal(travelDay('2027-03-24').easter, -4);
assert.ok(travelDay('2027-04-05').isEaster);
assert.ok(!travelDay('2027-04-06').isEaster);
assert.ok(Math.abs(seasonAt('2027-03-31') - seasonAt('2027-04-01')) < .01);
assert.equal(swissDayInfo(new Date('2027-03-28T00:59Z')).minuteOfDay, 119);
assert.equal(swissDayInfo(new Date('2027-03-28T01:00Z')).minuteOfDay, 180);
assert.equal(swissDayInfo(new Date('2027-10-31T00:59Z')).minuteOfDay, 179);
assert.equal(swissDayInfo(new Date('2027-10-31T01:00Z')).minuteOfDay, 120);
for (const instant of ['2027-03-27T22:50Z', '2027-10-30T22:10Z', '2026-12-30T23:10Z']) {
  const now = new Date(instant), d = swissDayInfo(now).isoDate;
  for (const [i, day] of generateForecast(now, 'en', 5).entries()) {
    assert.equal(day.isoDate, shiftIso(d, i));
    const selected = swissDayAtOffset(now, i);
    assert.equal(swissDayInfo(selected).isoDate, day.isoDate);
    const curve = generateDayCurve(selected, 'en');
    assert.equal(day.context, curve.context);
    assert.equal(day.confidence, curve.confidence);
    for (const pt of curve.points) {
      assert.ok(pt.northWaitHigh >= pt.northWait && pt.southWaitHigh >= pt.southWait);
      assert.ok(pt.northWait >= 0 && pt.southWait >= 0);
    }
  }
}

const friday = summary('2027-03-26'), monday = summary('2027-03-29');
assert.ok(friday.north.peakMin > friday.south.peakMin);
assert.ok(friday.north.peakMin > summary('2027-04-02').north.peakMin);
assert.ok(monday.south.peakMin > monday.north.peakMin);
assert.ok(monday.south.peakMin > summary('2027-04-03').south.peakMin);
assert.ok(friday.holiday.de.includes('Oster') && monday.holiday.en.includes('Easter'));
assert.equal(friday.confidence, 'low');
const thursday = generateDayCurve(date('2027-03-25'), 'de');
assert.equal(thursday.points.at(-1).northWait, thursday.points.at(-7).northWait);

const sat = travelDay('2027-05-01');
assert.ok(sat.isMay && sat.schoolHoliday && !sat.mayDeparture && !sat.mayReturn);
assert.equal(travelLevel(sat, false).n, travelLevel(sat, false).s);
assert.ok(!travelDay('2027-05-03').isMay);
assert.ok(travelDay('2026-04-30').mayDeparture);
assert.ok(travelDay('2026-05-03').mayReturn);
assert.ok(travelDay('2028-04-28').mayDeparture && travelDay('2028-05-01').mayReturn);
assert.ok(travelDay('2027-05-06').ascension && travelDay('2027-05-16').pentecost);
assert.ok(travelDay('2008-05-01').context('en').includes('Ascension'));
assert.equal(summary('2027-05-01').confidence, 'low');
assert.ok(travelDay('2026-07-25').active > .5);
assert.ok(travelDay('2026-12-18').start > .15);
assert.ok(travelDay('2026-08-09').end > .15);
assert.ok(!travelDay('2026-11-16').schoolHoliday);
const distant = travelDay('2100-10-10');
assert.equal(distant.cover, 0);
assert.deepEqual(travelLevel(distant), travelLevel(distant, false));
assert.equal(summary(distant.iso).confidence, 'low');

const raw = { created_at: '2019-07-15T22:00Z', text: 'Luzern -&gt; Gotthard 2,5 km Stau' };
assert.deepEqual(parseReport(raw), { dir: 'n', iso: '2019-07-16', minute: 0, value: 2.5 });
for (const text of ['90 km Stau', 'stockend', '0 km Stau']) {
  assert.equal(parseReport({ ...raw, text: 'Luzern -> Gotthard ' + text }), null);
}
const row = { d: '2026-04-03', n: 9, s: null };
const merged = mergeReports([row], [{ ...row, n: 10 }], [row]);
assert.deepEqual(merged, [{ ...row, n: 10 }]);
assert.deepEqual(fitTemplates(merged), {});
const { reports, hourly, archive } = sources();
const prior = mergeReports(reports, archive, hourly).filter(r => r.d < '2026-01-01');
const fit = fitTemplates(prior);
assert.ok(fit['n-2'].years >= 3 && fit['s1'].years >= 3);
assert.ok(!fit['s-2']); // no implicit zero observations for missing portal
if (existsSync(hourlyPath)) {
  const actual = JSON.parse(readFileSync('src/data/holiday-profiles.json', 'utf8'));
  assert.deepEqual(fitTemplates(mergeReports(reports, archive, hourly)), actual, 'Regenerate with npm run build:holidays');
}
const fallback = await load(true);
assert.equal(fallback.MODEL_VERSION, 'observed-v1');
assert.ok(fallback.forecastDaySummary(date('2027-03-26')).north.peakMin < friday.north.peakMin);
// The archived bulletins have mixed formats and only a subset of dates.
const bulletins = JSON.parse(readFileSync('scripts/astra-counts.json', 'utf8'));
const byMonth = period => bulletins.find(r => r.period === period);
assert.equal(byMonth('2002-05').special['2002-05-09'], 19395);
assert.deepEqual(byMonth('2010-05').peakHour[1], ['2010-05-01', 1708, 11]);
assert.deepEqual(byMonth('2021-05').peakHour[1], ['2021-05-01', 1693, 11]);
assert.equal(byMonth('2021-05').special['2021-05-01'], undefined);
assert.equal(byMonth('2026-04').special['2026-04-03'], 27814);
assert.ok(byMonth('2020-06').unavailable);
const counts = astraDemand(bulletins);
const asOf = '2026-12-26';
const may = travelDay('2027-05-01');
const result = counts(may, asOf);
assert.equal(result.annualYears, 23); // 2007 appears twice, 2018 missing
assert.equal(result.monthYears, 25);
assert.equal(result.eventYears, 0); // no Saturday full-day series on 1 May
assert.equal(result.dated, result.monthly);
assert.equal(counts(travelDay('2027-08-01'), asOf).monthYears, 23);
assert.equal(counts(travelDay('2027-06-01'), asOf).monthYears, 25);
const goodFriday = travelDay('2027-03-26');
const easter = counts(goodFriday, asOf);
assert.equal(easter.eventYears, 25);
assert.ok(easter.dated !== easter.monthly && easter.dated >= .85 && easter.dated <= 1.15);
assert.equal(counts(goodFriday, '2026-08-10').eventYears, 24);
assert.equal(counts(travelDay('2026-04-03'), asOf).eventYears, 24); // no target year
assert.deepEqual(counts(may, '2002-01-01'),
  { monthly: 1, dated: 1, monthYears: 0, annualYears: 0, eventYears: 0 });
assert.equal(astraDemand([byMonth('2026-04')])(goodFriday, asOf).dated, 1);
assert.ok(counts(travelDay('2026-08-09'), '2026-08-08').eventYears >= 3);
const training = JSON.parse(readFileSync('src/data/observed-days.json', 'utf8')).days;
const last = training.at(-1);
const origin = shiftIso(last.d, 1);
const instant = date(origin);
const pair = issue(training, instant);
assert.equal(pair.baseline, 'holiday-v2');
assert.equal(pair.trainingThrough, last.d);
assert.deepEqual(pair.forecasts.map(f => f.lead), [1, 3, 7, 14, 30]);
assert.deepEqual(issue([...training, { ...last, d: origin }], instant), pair, 'Never fit a partial day');
assert.throws(() => issue(training, date(shiftIso(origin, 2))), /Stale/);
assert.throws(() => issue([...training, last], instant), /Invalid/);
assert.throws(() => issue([...training, { ...last, d: shiftIso(origin, 1) }], instant), /Invalid/);
assert.throws(() => fallback.issue(training, instant), /holiday-v2/);
for (const f of pair.forecasts) {
  assert.equal(f.date, shiftIso(origin, f.lead));
  const points = generateDayCurve(date(f.date), 'en', 60).points.slice(0, 24);
  assert.deepEqual(f.v2.n, points.map(p => p.northWait));
  assert.deepEqual(f.v2.s, points.map(p => p.southWait));
  assert.equal(f.factor, counts(travelDay(f.date), origin).dated);
  for (const dir of ['n', 's']) assert.deepEqual(f.v3[dir], f.v2[dir].map(v => Math.round(v * f.factor)));
}
console.log('Holiday calendars, ASTRA history, rollback and prospective V2/V3 pairs passed');
