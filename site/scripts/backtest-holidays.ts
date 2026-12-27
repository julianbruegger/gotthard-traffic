// Paired comparisons in three non-interchangeable units: ASTRA hourly waits,
// historical chart kilometres, and sparse reported peaks. No zero imputation
// for a missing measurement in any score.
import { writeFileSync } from 'node:fs';
import { calendarLevelOf, generateDayCurve, previousLevel } from '../src/lib/forecast';
import { travelDay, travelLevel, SEASON, type Policy } from '../src/lib/travel-calendar';
import { applyHolidayProfiles, type Curves } from '../src/lib/holiday-model';
import { fitObservedModel, observedDays, type Dir } from '../src/lib/observed-model';
import { shiftIso } from '../src/lib/calendar-date';
import { fitTemplates, dirs, hoursOf, known, mean, mergeReports, sources, type Report } from './holiday-fit';
import { astraDemand } from './astra-demand';

type Variant = Policy | 'monthly' | 'dated';
const demand = process.argv.includes('--astra') ? astraDemand() : null;
const basePolicies: Policy[] = demand ? ['school'] : ['previous', 'events', 'school'];
const policies: Variant[] = demand ? ['school', 'monthly', 'dated'] : basePolicies;
function scenario(variant: Variant, d: string, cutoff: string): { policy: Policy; factor: number } {
  return variant === 'monthly' || variant === 'dated'
    ? { policy: 'school', factor: demand!(travelDay(d), cutoff)[variant] }
    : { policy: variant, factor: 1 };
}
const stats = new Map<string, ReturnType<typeof empty>>();
function empty() {
  return { hours: 0, abs: 0, bias: 0, peak: 0, days: 0, timing: 0, timed: 0,
    hits: 0, predicted: 0, actual: 0, inside: 0, peakInside: 0, years: new Set<string>() };
}
function score(group: string, policy: Variant, d: string, trueHours: (number | null)[],
               curve: number[], high: number[], jam: number, pointPeak?: number) {
  const key = group + ' ' + policy;
  if (!stats.has(key)) stats.set(key, empty());
  const a = stats.get(key)!;
  a.years.add(d.slice(0, 4));
  const indices = trueHours.flatMap((x, h) => x == null ? [] : [h]);
  if (!indices.length && pointPeak == null) throw new Error('Empty target ' + d);
  for (const h of indices) {
    const v = trueHours[h]!;
    a.hours++;
    a.abs += Math.abs(v - curve[h]);
    a.bias += curve[h] - v;
    if (v <= high[h]) a.inside++;
  }
  const actual = pointPeak ?? Math.max(...trueHours.filter(known));
  const forecastHours = pointPeak == null ? indices.map(h => curve[h]) : curve;
  const pk = Math.max(...forecastHours);
  a.peak += Math.abs(pk - actual);
  a.days++;
  if (actual >= jam) a.actual++;
  if (pk >= jam) a.predicted++;
  if (pk >= jam && actual >= jam) a.hits++;
  if (actual <= Math.max(...(pointPeak == null ? indices.map(h => high[h]) : high))) a.peakInside++;
  if (pointPeak == null && actual >= jam && pk > 0) {
    a.timing += Math.abs(trueHours.indexOf(actual) - indices[forecastHours.indexOf(pk)]);
    a.timed++;
  }
}

function observedTest() {
  for (const [i, last] of observedDays.entries()) {
    if (i < 27) continue;
    const train = observedDays.slice(0, i + 1);
    for (const policy of basePolicies) {
      const model = fitObservedModel(train, d => calendarLevelOf(d, policy));
      if (!model) throw new Error('Insufficient training');
      for (const horizon of [1, 3, 7, 14, 30]) {
        const d = shiftIso(last.d, horizon);
        const target = observedDays.find(x => x.d === d);
        if (!target) continue;
        const info = travelDay(d);
        const groups = ['ASTRA +' + horizon];
        if (horizon > 1 && info.schoolHoliday) groups.push('school +' + horizon);
        if (horizon === 1) {
          groups.push(info.schoolHoliday ? 'school' : 'outside school');
          if (!info.context('en')) groups.push('ordinary');
          if (info.christmas) groups.push('Christmas');
          if (+d.slice(5, 7) <= 8) groups.push('summer');
          if (info.start > .15 || info.end > .15) groups.push('transition');
        }
        const curve = generateDayCurve(new Date(d + 'T12:00:00Z'), 'en', 60, model, policy).points.slice(0, 24);
        for (const dir of dirs) {
          const y = target[dir].map(v => v == null ? null : v * 10);
          if (!y.some(known)) continue;
          const pred = curve.map(p => dir === 'n' ? p.northWait : p.southWait);
          const high = curve.map(p => dir === 'n' ? p.northWaitHigh : p.southWaitHigh);
          for (const variant of demand ? policies : [policy]) {
            const { factor } = scenario(variant, d, last.d);
            const adjust = (v: number) => Math.round(v * factor);
            const typical = pred.map(adjust), upper = high.map(adjust);
            for (const group of [...groups, groups[0] + ' ' + dir, ...(horizon === 1 && info.schoolHoliday ? ['school ' + dir] : [])]) {
              score(group, variant, d, y, typical, upper, 35);
            }
          }
        }
      }
    }
  }
}

// Refit the pre-ASTRA fallback on each training split. Reconstruct the
// weekday shapes, average seasonal denominator and holiday ratios from
// training reports only. The legacy estimator treated a missing direction
// as zero on a reported date. This convention never enters the targets.
function reportBaseline(training: Report[]) {
  const isEaster = (r: Report) => travelDay(r.d).isEaster;
  const isMay = (r: Report) => ['05-01', '05-02', '05-03'].includes(r.d.slice(5));
  const regular = training.filter(r => !isEaster(r) && !isMay(r));
  const scale = mean(regular.map(r => SEASON[+r.d.slice(5, 7) - 1]));
  function fit(dir: Dir) {
    const rows = Array.from({ length: 7 }, (_, dow) => regular.filter(r => travelDay(r.d).dow === dow));
    const avgPeak = (g: Report[]) => g.length ? mean(g.map(r => r[dir] ?? 0)) : 0;
    const base = mean(rows.map(avgPeak)) || 1;
    const ratio = (test: (r: Report) => boolean) => Math.max(1, avgPeak(training.filter(test)) / base);
    const easter = ratio(isEaster), may = ratio(isMay);
    const byDow = rows.map(g => {
      const peaks = g.map(r => r[dir] ?? 0).sort((a, b) => a - b);
      const smooth = (arr: number[]) => arr.map((v, h) => (2 * v + arr[(h + 23) % 24] + arr[(h + 1) % 24]) / 4);
      const shape = smooth(smooth(Array.from({ length: 24 }, (_, h) =>
        g.reduce((sum, r) => sum + (hoursOf(r, dir)?.[h] ?? 0), 0))));
      const norm = (avgPeak(g) || 0) / (Math.max(...shape) || 1) / scale;
      const band = Math.min(3, Math.max(1.15, (peaks[Math.floor(.9 * peaks.length)] ?? 0) / (avgPeak(g) || 1)));
      return { profile: shape.map(v => v * norm), band };
    });
    return (d: string, policy: Policy) => {
      const day = travelDay(d);
      const season = SEASON[+d.slice(5, 7) - 1];
      const old = day.easter >= -5 && day.easter < 12 ? season * easter
        : day.may >= 0 && day.may <= 2 ? season * may : previousLevel(d)[dir];
      const level = policy === 'previous' ? old : travelLevel(day, policy === 'school')[dir];
      const { profile, band } = byDow[day.dow];
      return { typical: profile.map(v => v * level), high: profile.map(v => v * level * band) };
    };
  }
  const n = fit('n'), s = fit('s');
  return (d: string, policy: Policy): Curves => {
    const a = n(d, policy), b = s(d, policy);
    return { n: a.typical, s: b.typical, nHigh: a.high, sHigh: b.high };
  };
}

function reportTest() {
  const { reports, hourly, archive } = sources();
  const all = mergeReports(reports, archive, hourly);
  const sparse = mergeReports(reports, archive);
  if (!hourly.length) console.warn('No private chart file. Omitting hourly chart scores and chart training.');
  console.log('TCS report dates', reports.length, 'additional archive dates', archive.length,
    'chart dates', hourly.length, 'distinct dates', all.length);
  const years = [...new Set(all.map(r => r.d.slice(0, 4)))];
  for (const year of years) for (const mode of ['holdout', 'forward']) {
    const train = (r: Report) => mode === 'holdout' ? !r.d.startsWith(year) : r.d.slice(0, 4) < year;
    const store = reports.filter(train);
    if (new Set(store.map(r => r.d.slice(0, 4))).size < 3) continue;
    const baseline = reportBaseline(store);
    const templates = fitTemplates(all.filter(train));
    for (const [input, chart] of [[hourly, true], [sparse, false]] as const) for (const row of input) {
      const d = row.d;
      if (!d.startsWith(year)) continue;
      const info = travelDay(d);
      const groups: string[] = [];
      if (chart) {
        groups.push('chart');
        if (info.isEaster) groups.push('chart offset ' + info.easter);
      }
      else {
        if (info.isEaster) groups.push('Easter');
        if (info.may >= -1 && info.may <= 2) {
          groups.push('Apr30-May3');
          if (!info.ascension) groups.push('May non-Ascension');
        }
        if (!info.may) groups.push('May1');
        if (info.schoolHoliday && !info.isEaster && !info.isMay) groups.push('school reports');
        if (info.christmas) groups.push('Christmas reports');
      }
      if (!groups.length) continue;
      for (const variant of policies) {
        const { policy, factor } = scenario(variant, d, (+year - 1) + '-12-31');
        const raw = baseline(d, policy);
        const curves = policy === 'previous' ? raw : applyHolidayProfiles(info, raw, templates);
        for (const dir of dirs) {
          const peak = row[dir];
          if (peak == null) continue;
          const h = chart ? hoursOf(row, dir) : [];
          if (!h) continue;
          const pred = curves[dir].map(v => v * factor);
          const high = (dir === 'n' ? curves.nHigh : curves.sHigh).map(v => v * factor);
          for (const group of groups) for (const suffix of ['', ' ' + dir, ' ' + year]) {
            score(mode + ' ' + group + suffix, variant, d, h, pred, high, 3.5, chart ? undefined : peak);
          }
        }
      }
    }
  }
}

observedTest();
reportTest();
const div = (x: number, y: number) => y ? +(x / y).toFixed(3) : null;
const rows = Object.fromEntries(Array.from(stats, ([key, a]) => [key, {
  years: a.years.size, days: a.days, hours: a.hours, hourly: div(a.abs, a.hours), bias: div(a.bias, a.hours),
  peak: div(a.peak, a.days), timing: div(a.timing, a.timed), timed: a.timed,
  recall: div(a.hits, a.actual), precision: div(a.hits, a.predicted),
  upperCoverage: div(a.inside, a.hours), peakCoverage: div(a.peakInside, a.days),
}]));
writeFileSync(demand ? '.astro/astra-scores.json' : '.astro/holiday-scores.json', JSON.stringify(rows, null, 2) + '\n');
console.log('Errors are MAE in minutes (ASTRA) or km (reports/charts). Timing in hours.');
console.log('Variants in order', policies.join(' / '));
console.log('Group                    dir-days          hourly MAE                              peak MAE');
for (const key of Object.keys(rows)) {
  if (!key.endsWith(' ' + policies[0])) continue;
  const group = key.slice(0, -policies[0].length - 1);
  if (/ (n|s|\d{4})$/.test(group) || group.includes('chart offset ')) continue;
  const result = policies.map(p => rows[group + ' ' + p]);
  const print = (k: 'hourly' | 'peak') => result.map(r => String(r[k] ?? '-').padStart(7)).join(' ');
  console.log(group.padEnd(26), String(result[0].days).padStart(5), '  ', print('hourly'), '             ', print('peak'));
}
