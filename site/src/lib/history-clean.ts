import type { HistoryPoint } from './types';

/** Neighbours further apart than this are a data gap, not "the reading before/after". */
const NEIGHBOUR_MAX_MS = 10 * 60_000;

const hasQueue = (km: number | null | undefined) => km !== null && km !== undefined && km > 0;

/**
 * Drop single-reading queue spikes: a queue reported in exactly one snapshot
 * with no queue in the snapshots right before and after it (each within
 * 10 min). A real queue of a kilometre or more cannot build up and clear
 * within one ~3 min polling interval, so such a reading is a feed glitch
 * (e.g. a stale message briefly re-published). Without this, one bad
 * snapshot at 2 a.m. draws a 20 min spike into the measured line.
 */
export function dropIsolatedSpikes(history: HistoryPoint[]): HistoryPoint[] {
  const ms = history.map((p) => Date.parse(p.t));
  return history.map((p, i) => {
    if (i === 0 || i === history.length - 1) return p;
    const prev = history[i - 1];
    const next = history[i + 1];
    if (ms[i] - ms[i - 1] > NEIGHBOUR_MAX_MS || ms[i + 1] - ms[i] > NEIGHBOUR_MAX_MS) return p;
    let out = p;
    for (const [km, wait] of [['northQueueKm', 'northWaitMinutes'], ['southQueueKm', 'southWaitMinutes']] as const) {
      if (hasQueue(p[km]) && !hasQueue(prev[km]) && !hasQueue(next[km])) {
        out = { ...out, [km]: null, [wait]: null };
      }
    }
    if (out !== p && out.status === 'congested' && !hasQueue(out.northQueueKm) && !hasQueue(out.southQueueKm)) {
      out = { ...out, status: 'open' };
    }
    return out;
  });
}
