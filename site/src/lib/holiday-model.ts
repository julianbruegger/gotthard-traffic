import type { Dir } from './observed-model';
import type { TravelDay } from './travel-calendar';

export interface EventProfile {
  years: number;
  peak: number;
  busy: number;
  shape: (number | null)[];
}
export type Templates = Record<string, EventProfile>;
export interface Curves {
  n: number[]; s: number[]; nHigh: number[]; sHigh: number[];
}

export function profileKey(iso: string, offset: number): string | null {
  if (offset >= -4 && offset <= 8) return String(offset);
  const md = iso.slice(5);
  if (md >= '12-22' || md <= '01-06') return '-' + md;
  return null;
}

/** Easter shapes come from distinct Swiss dates. A public report measures
 * a queue at one instant. Never fill the unreported hours with zeros. */
export function applyHolidayProfiles(day: TravelDay, base: Curves, templates: Templates): Curves {
  const key = profileKey(day.iso, day.easter);
  if (!key) return base;
  const result = { ...base };
  for (const dir of ['n', 's'] as Dir[]) {
    const ref = templates[dir + key];
    if (!ref || ref.years < 3) continue;
    const upper = dir === 'n' ? 'nHigh' : 'sHigh';
    const peak = Math.max(...base[dir]);
    // Even twelve months of ASTRA may contain just one Easter. Pool the
    // equivalent travel days across years instead of borrowing a Friday in July.
    const weight = ref.years / (ref.years + (ref.years >= 5 ? 1 : 3));
    // If persistence predicts a flat zero use the weekday's busy curve
    // for timing. With no timing evidence, retain the original profile.
    const busy = Math.max(...base[upper]);
    const shape = base[dir].map((v, h) => ref.shape[h] ?? (peak ? v / peak : busy ? base[upper][h] / busy : 0));
    const typical = shape.map((f, h) => f * ref.peak * weight + base[dir][h] * (1 - weight));
    result[dir] = typical;
    result[upper] = shape.map((f, h) => Math.max(
      typical[h] * 1.15, base[upper][h], f * ref.busy,
    ));
  }
  return result;
}
