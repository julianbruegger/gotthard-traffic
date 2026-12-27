// Offline experiment only. Station 150 counts vehicles across both directions.
// No peak selection, direction split or conversion from vehicles into minutes.
import { readFileSync } from 'node:fs';
import { travelDay, type TravelDay } from '../src/lib/travel-calendar';

type Group = 'weekdays' | 'saturdays' | 'sundays';
type Means<T> = Record<Group | 'all', T>;
type Bulletin = { period: string; published: string } & (
  | { mean: Means<number>; special: Record<string, number> }
  | { unavailable: string }
  | Means<number[]>
);

function category(d: TravelDay): Group {
  // Swiss holidays tabulated with Sundays in SASVZ. 1 May itself is
  // generally an ordinary counting day unless it coincides with one.
  if (d.dow === 0 || [-2, 1, 39, 50].includes(d.easter) ||
    ['01-01', '08-01', '12-25', '12-26'].includes(d.iso.slice(5))) return 'sundays';
  return d.dow === 6 ? 'saturdays' : 'weekdays';
}

function match(d: TravelDay) {
  if (category(d) !== 'sundays') return;
  if (d.may === 0) return 'May1-' + d.dow;
  if (d.isEaster) return 'Easter' + d.easter;
  if (d.dow === 0 && d.schoolHoliday && !d.isMay && !d.ascension && !d.pentecost && !d.christmas)
    return 'school-' + d.iso.slice(5, 7);
}

function median(values: number[]) {
  const v = [...values].sort((a, b) => a - b);
  return (v[Math.floor(v.length / 2)] + v[Math.floor((v.length - 1) / 2)]) / 2;
}

const bound = (value: number) => Math.min(1.15, Math.max(.85, value));
const shrink = (ratio: number, years: number) => years < 3 ? 1 : 1 + (ratio - 1) * years / (years + 5);

export function astraDemand(records: Bulletin[] = JSON.parse(readFileSync('scripts/astra-counts.json', 'utf8'))) {
  const dated = new Map<string, { year: string; published: string; ratio: number }[]>();
  for (const r of records) {
    if (!('mean' in r)) continue;
    for (const [date, count] of Object.entries(r.special)) {
      const key = match(travelDay(date));
      if (!key) continue;
      if (!dated.has(key)) dated.set(key, []);
      dated.get(key)!.push({ year: date.slice(0, 4), published: r.published, ratio: count / r.mean.sundays });
    }
  }

  return (d: TravelDay, cutoff: string) => {
    const year = d.iso.slice(0, 4);
    const month = d.iso.slice(5, 7);
    const group = category(d);
    const annual = new Map<string, number>();
    const monthly = new Map<string, number>();
    // Prefer monthly bulletins over annual summaries. Count each year
    // once, including when ASTRA also provides the bulletin in PDF.
    for (const r of records) {
      const y = r.period.slice(0, 4);
      if (y >= year || r.published > cutoff || 'unavailable' in r) continue;
      if ('mean' in r) {
        if (r.period.slice(5) === month) monthly.set(y, r.mean[group] / r.mean.all);
      } else {
        annual.set(y, r[group][12] / r.all[12]);
        if (!monthly.has(y)) monthly.set(y, r[group][+month - 1] / r.all[+month - 1]);
      }
    }
    // Measure the extra weekend/weekday contrast within this month,
    // beyond the usual annual contrast already in the weekly curve.
    const support = Math.min(monthly.size, annual.size);
    const monthlyFactor = support < 3 ? 1 : bound(shrink(
      median([...monthly.values()]) / median([...annual.values()]), support));

    // Give each prior year one vote even in months with five Sundays.
    const byYear = new Map<string, number[]>();
    const key = match(d);
    if (key) for (const r of dated.get(key) ?? []) {
      if (r.year >= year || r.published > cutoff) continue;
      if (!byYear.has(r.year)) byYear.set(r.year, []);
      byYear.get(r.year)!.push(r.ratio);
    }
    const event = byYear.size < 3 ? 1 : shrink(median([...byYear.values()].map(median)), byYear.size);
    return { monthly: monthlyFactor, dated: bound(monthlyFactor * event),
      monthYears: monthly.size, annualYears: annual.size, eventYears: byYear.size };
  };
}
