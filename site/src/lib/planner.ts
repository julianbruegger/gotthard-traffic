import { ASTRA_MIN_PER_KM, generateDayCurve, swissDayInfo, toLevel, type DayCurve } from './forecast';
import type { Direction } from './forecast-chart';
import type { ClosureWindow } from './types';
import type { Lang } from './i18n';

const MINUTE = 60_000;
const STEP = 10;
const HOUR = 60 * MINUTE;

export type Arrival = {
  time: Date;
  quiet: boolean;
  closed: boolean;
} & (
  | { current: true; wait: number | null }
  | { current: false; typical: number; busy: number }
);

/**
 * The forecast is indexed by Swiss wall time. Add durations to real instants
 * before looking up a curve, including across midnight and clock changes.
 */
export function planArrivals(
  now: Date, drive: number, side: Direction, lang: Lang, closures: ClosureWindow[] = [],
  live?: { wait: number | null; closed: boolean },
) {
  const departure = now.getTime() - (now.getTime() % MINUTE);
  const curves = new Map<string, DayCurve>();
  const windows = closures.map(c => ({ start: Date.parse(c.from), end: c.to ? Date.parse(c.to) : Infinity }));
  // A closure starting while the driver could still be waiting also matters.
  const overlaps = (start: number, wait: number) =>
    windows.some(w => start < w.end && start + wait * MINUTE >= w.start);
  function at(timestamp: number): Arrival {
    const time = new Date(timestamp);
    // Only an immediate arrival is an observation. A missing reading is
    // unknown, even when the historical profile would predict a clear road.
    if (timestamp === departure) {
      const wait = live?.wait ?? null;
      const closed = !!live?.closed || overlaps(timestamp, wait ?? 0);
      const quiet = !closed && wait !== null && toLevel(wait / ASTRA_MIN_PER_KM) === 'low';
      return { time, current: true, wait, closed, quiet };
    }
    const { isoDate, minuteOfDay } = swissDayInfo(time);
    let curve = curves.get(isoDate);
    if (!curve) {
      curve = generateDayCurve(time, lang, STEP);
      curves.set(isoDate, curve);
    }
    const p = curve.points[Math.floor(minuteOfDay / STEP)];
    const typical = p[`${side}Wait`];
    const busy = Math.max(typical, p[`${side}WaitHigh`]);
    const closed = overlaps(timestamp, busy);
    // Keep future estimates model-based, but don't promote a quiet window
    // inside the wait currently reported at this portal.
    const pastQueue = timestamp >= departure + (live?.wait ?? 0) * MINUTE;
    const quiet = !closed && pastQueue && toLevel(p[`${side}Idx`]) === 'low';
    return { time, current: false, typical, busy, closed, quiet };
  }

  const earliest = departure + drive * MINUTE;
  const rows = [0, 1, 2].map(i => ({
    leave: new Date(departure + i * HOUR),
    arrival: at(earliest + i * HOUR),
  }));
  const hour = Math.floor(departure / HOUR) * HOUR;
  const upcoming = [1, 2, 3].map(i => at(hour + i * HOUR));

  // Require a continuous half-hour of light traffic. Check the first
  // reachable arrival, then the model's next ten-minute boundaries.
  const step = STEP * MINUTE;
  let quiet: { leave: Date; arrival: Date } | null = null;
  if (live && (live.wait === null || live.closed)) return { rows, upcoming, quiet };
  for (let t = earliest; t < earliest + 24 * HOUR; t = (Math.floor(t / step) + 1) * step) {
    if (at(t).quiet && at(t + step).quiet && at(t + 2 * step).quiet && at(t + 3 * step).quiet) {
      quiet = { leave: new Date(t - drive * MINUTE), arrival: new Date(t) };
      break;
    }
  }
  return { rows, upcoming, quiet };
}
