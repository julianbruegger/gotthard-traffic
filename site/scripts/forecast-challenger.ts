// Offline, one-day walk-forward replay. This script is never imported by the
// website. Weather comes from archived 48-hour forecasts, never realised data.
import context from './forecast-context.json';
import { shiftIso } from '../src/lib/calendar-date';
import { ASTRA_MIN_PER_KM as MIN_KM, calendarLevelOf, generateDayCurve } from '../src/lib/forecast';
import { fitObservedModel, observedDays, type Dir, type ObservedDay } from '../src/lib/observed-model';
import { travelDay, travelLevel, type TravelDay } from '../src/lib/travel-calendar';

const WARMUP = 28;
const weather: Record<string, Record<Dir, number[]>> = context.days;
const seasons = Object.entries(context.seasons);
const variants = ['policy', 'trees', 'trees+weather', 'trees+pass', 'trees+both'] as const;
type Variant = typeof variants[number];
type TrainingRow = { x: number[]; y: number };

// Prior years only. A pass closing date in the target year could not have
// been known in advance. This feature measures the usual seasonal availability.
function passFrequency(iso: string) {
  const prior = seasons.filter(([year]) => year < iso.slice(0, 4));
  if (!prior.length) throw new Error('No prior pass seasons');
  const md = iso.slice(5);
  return prior.filter(([, [start, end]]) => start <= md && md < end).length / prior.length;
}

// Fixed physical bins avoid estimating cutpoints on any future rows.
const BINS = 64;
const bin = (x: number) => Math.min(BINS - 1, Math.max(0, Math.round(x)));
function features(info: TravelDay, dir: Dir, past: Map<string, ObservedDay>) {
  const { iso, dow, season, active, start, end, publicOff, bridge } = info;
  const [temperature, rain] = weather[iso][dir];
  const pass = passFrequency(iso);
  const previous = [1, 7, 14, 21, 28].map(lag => past.get(shiftIso(iso, -lag))?.[dir]);
  const calendar = travelLevel(info)[dir];
  return Array.from({ length: 24 }, (_, hour) => {
    // Index zero reserved for missing lag values. Keep calendar gaps intact.
    const lag = (days: typeof previous) => {
      const values = days.map(day => day?.[hour]).filter((v): v is number => v != null);
      if (!values.length) return 0;
      return 1 + 4 * Math.sqrt(MIN_KM * values.reduce((a, b) => a + b, 0) / values.length);
    };
    return [
      hour, (dow + 6) % 7, season * 40, calendar * 24,
      Math.max(publicOff, bridge) * 40, active * 40, (dir === 'n' ? start : end) * 40,
      lag(previous.slice(0, 1)), lag(previous.slice(1, 2)), lag(previous.slice(1)),
      // The three trailing columns are independently switched on for ablations.
      temperature + 20, Math.sqrt(rain) * 6, pass * 40,
    ].map(bin);
  });
}

// Deterministic least-squares gradient boosting on sqrt(wait minutes).
// At each node, histogram counts and residual sums give the best ridge-
// regularised split. Apply each tree directly to this date's 24 held-out
// hours. No test labels or early stopping influence the fit.
function boosted(train: TrainingRow[], test: number[][], variant: Exclude<Variant, 'policy'>) {
  const rounds = 16, depth = 3, minLeaf = 24, shrink = .18, ridge = 12;
  const pass = variant === 'trees+pass' || variant === 'trees+both';
  const meteo = variant === 'trees+weather' || variant === 'trees+both';
  const base = test[0].length - 3;
  const keep = test[0].map((_, i) => i).filter(i => i < base || (i === base + 2 ? pass : meteo));
  const columns = keep.map(i => Uint8Array.from(train, r => r.x[i]));
  const initial = train.reduce((acc, row) => acc + row.y, 0) / train.length;
  const residual = Float64Array.from(train, row => row.y - initial);
  const prediction = test.map(() => initial);
  const count = new Int32Array(BINS);
  const sum = new Float64Array(BINS);
  const score = (s: number, n: number) => s * s / (n + ridge);

  function grow(rows: number[], held: number[], remaining: number) {
    let total = 0;
    for (const i of rows) total += residual[i];
    let best = score(total, rows.length), feature = -1, threshold = 0;
    if (remaining > 0 && rows.length >= 2 * minLeaf) {
      for (let f = 0; f < columns.length; f++) {
        const values = columns[f];
        count.fill(0);
        sum.fill(0);
        for (const i of rows) {
          const b = values[i];
          count[b]++;
          sum[b] += residual[i];
        }
        let n = 0, s = 0;
        for (let b = 0; b < BINS - 1; b++) {
          if (!count[b]) continue;
          n += count[b];
          s += sum[b];
          if (n < minLeaf || rows.length - n < minLeaf) continue;
          const split = score(s, n) + score(total - s, rows.length - n);
          if (split > best) { best = split; feature = f; threshold = b; }
        }
      }
    }
    if (feature < 0) {
      const update = shrink * total / (rows.length + ridge);
      for (const i of rows) residual[i] -= update;
      for (const i of held) prediction[i] += update;
      return;
    }
    const left: number[] = [], right: number[] = [];
    const leftTest: number[] = [], rightTest: number[] = [];
    for (const i of rows) (columns[feature][i] <= threshold ? left : right).push(i);
    for (const i of held) (test[i][keep[feature]] <= threshold ? leftTest : rightTest).push(i);
    grow(left, leftTest, remaining - 1);
    grow(right, rightTest, remaining - 1);
  }
  const rows = train.map((_, i) => i), held = test.map((_, i) => i);
  for (let round = 0; round < rounds; round++) grow(rows, held, depth);
  return prediction.map(value => Math.round(Math.max(0, value) ** 2));
}

type Score = { date: string; dir: Dir; variant: Variant; hours: number; absolute: number; peakError: number; jam: boolean; warned: boolean };
function score(day: ObservedDay, dir: Dir, variant: Variant, prediction: number[]): Score {
  let hours = 0, absolute = 0, observed = 0, peak = 0;
  for (const [h, km] of day[dir].entries()) {
    if (km === null) continue;
    if (!Number.isFinite(prediction[h])) throw new Error('Invalid hourly prediction');
    const actual = km * MIN_KM;
    absolute += Math.abs(actual - prediction[h]);
    observed = Math.max(observed, actual);
    peak = Math.max(peak, prediction[h]);
    hours++;
  }
  if (hours < 18) throw new Error('Expected a cleaned day');
  return { date: day.d, dir, variant, hours, absolute, peakError: Math.abs(observed - peak), jam: observed >= 35, warned: peak >= 35 };
}

const past = new Map<string, ObservedDay>();
const training: Record<Dir, TrainingRow[]> = { n: [], s: [] };
const scores: Score[] = [];
let skipped = 0;
for (const [i, day] of observedDays.entries()) {
  const iso = day.d;
  if (i && observedDays[i - 1].d >= iso) throw new Error('Expected distinct ordered observations');
  const info = travelDay(iso);
  const ready = i >= WARMUP;
  // All variants share the same targets, even the ones without weather.
  if (weather[iso]) {
    const policy = ready ? generateDayCurve(new Date(iso + 'T12:00:00Z'), 'en', 60,
      fitObservedModel([...past.values()], calendarLevelOf)) : null;
    if (policy && policy.isoDate !== iso) throw new Error('Swiss date mismatch');
    for (const dir of ['n', 's'] as const) {
      const test = features(info, dir, past);
      if (policy) {
        if (!training[dir].length) throw new Error('No comparable prior weather history');
        for (const variant of variants) {
          const prediction = variant === 'policy'
            ? policy.points.slice(0, 24).map(p => dir === 'n' ? p.northWait : p.southWait)
            : boosted(training[dir], test, variant);
          scores.push(score(day, dir, variant, prediction));
        }
      }
      // Each portal has its own fit. Its labels enter training after prediction.
      for (const [h, km] of day[dir].entries()) {
        if (km !== null) training[dir].push({ x: test[h], y: Math.sqrt(km * MIN_KM) });
      }
    }
  } else if (ready) skipped++;
  past.set(iso, day);
}

function report(name: string, rows: Score[]) {
  console.log('\n' + name + ' (' + new Set(rows.map(r => r.date)).size + ' travel days)');
  if (!rows.length) return;
  console.log('travel      model           hours   MAE/h  peak-MAE   hits/jams  false alarms');
  for (const dir of ['n', 's'] as const) {
    for (const variant of variants) {
      const group = rows.filter(r => r.dir === dir && r.variant === variant);
      const sum = (fn: (r: Score) => number) => group.reduce((s, r) => s + fn(r), 0);
      const hours = sum(r => r.hours);
      const mae = sum(r => r.absolute) / hours;
      const peak = sum(r => r.peakError) / group.length;
      const hits = group.filter(r => r.warned && r.jam).length;
      const alarms = group.filter(r => r.warned && !r.jam).length;
      const detected = hits + '/' + group.filter(r => r.jam).length;
      console.log(dir === 'n' ? 'southbound' : 'northbound', variant.padEnd(15),
        String(hours).padStart(5), mae.toFixed(3).padStart(7), peak.toFixed(3).padStart(9),
        detected.padStart(11), String(alarms).padStart(13));
    }
  }
}

if (!scores.length) throw new Error('No matched evaluation targets');
console.log('One-day replay, ' + WARMUP + ' days warmup, ' + scores[0].date + ' to ' + scores[scores.length - 1].date);
console.log('Skipped ' + skipped + ' evaluation days without weather. Errors in minutes. Jam threshold 35 min.');
console.log(context.attribution + '. Pass availability uses previous seasons only.');
report('All', scores);
report('School holidays', scores.filter(r => travelDay(r.date).schoolHoliday));
report('Easter', scores.filter(r => travelDay(r.date).isEaster));
report('1 May', scores.filter(r => travelDay(r.date).isMay));
