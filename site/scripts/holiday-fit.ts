// Offline only. One vote per direction and date, even if the same jam occurs
// in the news, the chart, and dozens of TCS updates.
import { readFileSync, existsSync } from 'node:fs';
import { easterSundayIso } from '../src/lib/calendar-date';
import type { Dir } from '../src/lib/observed-model';
import { profileKey, type Templates } from '../src/lib/holiday-model';

export interface Report {
  d: string;
  n: number | null;
  s: number | null;
  nHours?: (number | null)[];
  sHours?: (number | null)[];
  chart?: boolean;
}
export const dirs: Dir[] = ['n', 's'];
export const hoursOf = (d: Report, dir: Dir) => d[dir === 'n' ? 'nHours' : 'sHours'];
export const mean = (a: number[]) => a.reduce((sum, x) => sum + x, 0) / a.length;
export const known = (x: number | null | undefined): x is number => x != null;

function quantile(a: number[], q: number) {
  const sorted = a.slice().sort((x, y) => x - y);
  const at = q * (a.length - 1);
  const i = Math.floor(at);
  return sorted[i] + (sorted[Math.ceil(at)] - sorted[i]) * (at - i);
}

const load = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
export const hourlyPath = '.astro/traffic/archive-traffic-hourly.json';

export function sources() {
  type Day = Partial<Record<Dir, [number, number][]>>;
  const tweets = load('src/data/historic-days.json').days as Record<string, Day>;
  const reports = Object.entries(tweets).map(([d, input]) => {
    const row: Report = { d, n: null, s: null };
    for (const dir of dirs) {
      const points = input[dir];
      if (!points) continue;
      const hours = Array<number | null>(24).fill(null);
      for (const [minute, km] of points) {
        const h = Math.floor(minute / 60);
        hours[h] = Math.max(km, hours[h] ?? 0);
      }
      row[dir] = Math.max(...hours.filter(known));
      row[dir === 'n' ? 'nHours' : 'sHours'] = hours;
    }
    return row;
  });
  const hourly: Report[] = existsSync(hourlyPath)
    ? load(hourlyPath).days.map((r: Report) => ({ ...r, chart: true })) : [];
  const archive: Report[] = load('src/data/archive-traffic.json').days;
  return { reports, hourly, archive };
}

export function mergeReports(...groups: Report[][]) {
  const merged = new Map<string, Report>();
  for (const group of groups) for (const r of group) {
    const row: Report = merged.get(r.d) ?? { d: r.d, n: null, s: null };
    for (const dir of dirs) {
      const pk = r[dir];
      if (pk == null) continue;
      if (!Number.isFinite(pk) || pk < 0 || pk > 30) throw new Error('Bad peak ' + r.d);
      // Last group wins for timing. A chart supersedes isolated updates.
      const h = hoursOf(r, dir);
      if (h) {
        if (h.length !== 24 || h.some(x => x != null && (!Number.isFinite(x) || x < 0 || x > pk))) {
          throw new Error('Bad curve ' + r.d);
        }
        // A partial chart ending at 08:00 cannot establish a full day's peak.
        if (r.chart && h.filter(known).length < 12) continue;
        row[dir === 'n' ? 'nHours' : 'sHours'] = h;
      }
      row[dir] = Math.max(row[dir] ?? 0, pk);
    }
    if (row.n != null || row.s != null) merged.set(r.d, row);
  }
  return [...merged.values()].sort((a, b) => a.d.localeCompare(b.d));
}

export function fitTemplates(training: Report[]): Templates {
  const out: Templates = {};
  const groups = new Map<string, Report[]>();
  for (const row of training) {
    const sunday = easterSundayIso(+row.d.slice(0, 4));
    const offset = (Date.parse(row.d) - Date.parse(sunday)) / 86_400_000;
    const key = profileKey(row.d, offset);
    if (key == null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  for (const [offset, group] of groups) for (const dir of dirs) {
    const peaks = group.map(row => row[dir]).filter(known);
    if (peaks.length < 3) continue;
    const curves = group.map(row => hoursOf(row, dir)).filter(h => h && h.filter(known).length >= 12);
    const shape = Array.from({ length: 24 }, (_, hour) => {
      const vals = curves.map(h => h?.[hour]).filter(known);
      return vals.length >= 3 ? mean(vals) : null;
    });
    const max = Math.max(0, ...shape.filter(known));
    out[dir + offset] = {
      years: peaks.length,
      peak: +quantile(peaks, .5).toFixed(2),
      busy: +quantile(peaks, .9).toFixed(2),
      shape: shape.map(v => v == null || !max ? null : +(v / max).toFixed(3)),
    };
  }
  return out;
}
