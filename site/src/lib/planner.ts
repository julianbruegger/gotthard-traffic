import { generateDayCurve, swissDayInfo, toLevel, type DayCurve } from './forecast';
import type { Direction } from './forecast-chart';
import type { ClosureWindow } from './types';
import type { Lang } from './i18n';

const MINUTE = 60_000;
const STEP = 10;
const HOUR = 60 * MINUTE;

export interface Arrival {
  time: Date;
  typical: number;
  busy: number;
  quiet: boolean;
  closed: boolean;
}

/**
 * The forecast is indexed by Swiss wall time. Add durations to real instants
 * before looking up a curve, including across midnight and clock changes.
 */
export function planArrivals(now: Date, drive: number, side: Direction, lang: Lang, closures: ClosureWindow[] = []) {
  const curves = new Map<string, DayCurve>();
  const windows = closures.map(c => ({ start: Date.parse(c.from), end: c.to ? Date.parse(c.to) : Infinity }));
  function at(timestamp: number): Arrival {
    const time = new Date(timestamp);
    const { isoDate, minuteOfDay } = swissDayInfo(time);
    let curve = curves.get(isoDate);
    if (!curve) {
      curve = generateDayCurve(time, lang, STEP);
      curves.set(isoDate, curve);
    }
    const p = curve.points[Math.floor(minuteOfDay / STEP)];
    const typical = p[`${side}Wait`];
    const busy = Math.max(typical, p[`${side}WaitHigh`]);
    // A closure starting while the driver could still be waiting also matters.
    const closed = windows.some(w => timestamp < w.end && timestamp + busy * MINUTE >= w.start);
    return { time, typical, busy, closed, quiet: !closed && toLevel(p[`${side}Idx`]) === 'low' };
  }

  const departure = now.getTime() - (now.getTime() % MINUTE);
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
  for (let t = earliest; t < earliest + 24 * HOUR; t = (Math.floor(t / step) + 1) * step) {
    if (at(t).quiet && at(t + step).quiet && at(t + 2 * step).quiet && at(t + 3 * step).quiet) {
      quiet = { leave: new Date(t - drive * MINUTE), arrival: new Date(t) };
      break;
    }
  }
  return { rows, upcoming, quiet };
}
