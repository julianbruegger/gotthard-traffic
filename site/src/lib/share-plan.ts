import type { Direction } from './forecast-chart';
import { routePath } from './routes';
import type { Lang } from './i18n';

export const DRIVE_MINUTES = [0, 15, 30, 45, 60, 75, 90, 120, 150, 180, 240] as const;
export type Plan = { portal: Direction; minutes: number };

/** A shared plan describes the journey, never an old wait or the sender's position. */
export function planPath(lang: Lang, { portal, minutes }: Plan) {
  const query = new URLSearchParams({ portal, drive: String(minutes) });
  return routePath('home', lang) + '?' + query + '#arrival-planner';
}

export function parsePlan(search: string): Plan | null {
  const params = new URLSearchParams(search);
  const portal = params.get('portal');
  const drive = params.get('drive');
  if (portal !== 'north' && portal !== 'south') return null;
  if (params.getAll('portal').length !== 1 || params.getAll('drive').length !== 1) return null;
  const minutes = DRIVE_MINUTES.find(n => String(n) === drive);
  return minutes === undefined ? null : { portal, minutes };
}
