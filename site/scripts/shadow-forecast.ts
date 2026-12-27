// Daily, private, prospective comparison. Neither model reads the target day.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { calendarLevelOf, generateDayCurve, MODEL_VERSION } from '../src/lib/forecast';
import { fitObservedModel, type ObservedDay } from '../src/lib/observed-model';
import { shiftIso } from '../src/lib/calendar-date';
import { travelDay } from '../src/lib/travel-calendar';
import { astraDemand } from './astra-demand';

const swiss = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' });
const leads = [1, 3, 7, 14, 30];
const hours = (a: (number | null)[]) => Array.isArray(a) && a.length === 24 &&
  a.every(v => v === null || (Number.isFinite(v) && v >= 0));

export function issue(days: ObservedDay[], now: Date) {
  const today = swiss.format(now);
  if (MODEL_VERSION !== 'holiday-v2') throw new Error('Expected holiday-v2');
  if (!Array.isArray(days) || days.some((row, i) => !/^\d{4}-\d\d-\d\d$/.test(row.d)
    || shiftIso(row.d, 0) !== row.d || row.d > today || (i > 0 && row.d <= days[i - 1].d)
    || !hours(row.n) || !hours(row.s))) throw new Error('Invalid daily observations');
  // A whole day can be available after 23:30. Freeze inputs at yesterday.
  const train = days.filter(d => d.d < today);
  const last = train.at(-1)?.d;
  if (!last || last < shiftIso(today, -2)) throw new Error('Stale daily observations');
  const model = fitObservedModel(train, calendarLevelOf);
  if (!model) throw new Error('Insufficient history');
  const demand = astraDemand();
  const forecasts = leads.map(lead => {
    const date = shiftIso(today, lead);
    const day = travelDay(date);
    const factor = demand(day, today).dated;
    const curve = generateDayCurve(new Date(date + 'T12:00:00Z'), 'en', 60, model, 'school');
    if (curve.isoDate !== date) throw new Error('Wrong Swiss forecast date');
    const points = curve.points.slice(0, 24);
    const v2 = { n: points.map(p => p.northWait), s: points.map(p => p.southWait) };
    // Same postprocessing as backtest:astra, including whole-minute rounding.
    const scale = (v: number) => Math.round(factor * v);
    const v3 = { n: v2.n.map(scale), s: v2.s.map(scale) };
    return { date, lead, factor, v2, v3, school: day.schoolHoliday, easter: day.isEaster, may1: day.may === 0 };
  });
  const prior = train[train.length - 1];
  const observed = last === shiftIso(today, -1) ? { d: last, n: prior.n, s: prior.s } : null;
  return { schema: 1, issuedAt: now.toISOString(), date: today, trainingThrough: last, observed,
    trainingDays: train.length, baseline: MODEL_VERSION, candidate: 'astra-dated-v3', forecasts };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Supply the observed JSON file and a private output path');
  const pair = issue(JSON.parse(readFileSync(input, 'utf8')).days, new Date());
  writeFileSync(output, JSON.stringify(pair), { mode: 0o600, flag: 'wx' });
  console.log('Issued', pair.date, 'from', pair.trainingDays, 'completed days through', pair.trainingThrough);
}
