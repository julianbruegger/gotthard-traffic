import type { Lang } from './i18n';
import type { GotthardData, RoadStatus } from './types';
import { dataFreshness, portalFigures } from './format';
import type { Direction } from './forecast-chart';

// Wait (minutes) at or above which we start suggesting alternative routes.
export const DIVERSION_THRESHOLD_MIN = 20;

export interface DiversionRoute {
  id: string;
  name: string;
  description: string;
  extraMinutes: number;   // typical extra travel time vs. a free-flowing tunnel
  available: boolean;
  recommended: boolean;
  difference: number | null;
  note: string | null;
}

export interface DiversionResult {
  trigger: boolean;
  closed: boolean;
  wait: number | null;
  routes: DiversionRoute[];
}

type Bi = { de: string; en: string; nl: string; it: string };
const L = (lang: Lang, s: Bi) => s[lang];

interface RouteDef {
  id: string;
  name: Bi;
  description: Bi;
  extraMinutes: number;
  available: (pass: RoadStatus) => boolean;
  note?: (pass: RoadStatus) => Bi | null;
}

// Extra minutes are rough typical add-ons versus a free-flowing Gotthard transit.
const ROUTES: RouteDef[] = [
  {
    id: 'san-bernardino',
    name: { de: 'San-Bernardino (A13)', en: 'San Bernardino (A13)', nl: 'San Bernardino (A13)', it: 'San Bernardino (A13)' },
    description: {
      de: 'Autobahn A13 via San-Bernardino-Tunnel (Chur – Bellinzona). Ganzjährig offen.',
      en: 'A13 motorway via the San Bernardino tunnel (Chur – Bellinzona). Open year-round.',
      nl: 'A13 via de San Bernardinotunnel tussen Chur en Bellinzona.', it: 'A13 via galleria del San Bernardino tra Coira e Bellinzona.',
    },
    extraMinutes: 45,
    available: () => true,
  },
  {
    id: 'gotthard-pass',
    name: { de: 'Gotthardpass (Passstrasse)', en: 'Gotthard Pass (mountain road)', nl: 'Gotthardpas', it: 'Passo del San Gottardo' },
    description: {
      de: 'Über die Passhöhe (Tremola). Landschaftlich, aber langsam – nur bei offener Passstrasse.',
      en: 'Over the summit (Tremola). Scenic but slow — only while the pass road is open.',
      nl: 'Via de bergpas als de weg open is.', it: 'Attraverso il valico quando la strada è aperta.',
    },
    extraMinutes: 60,
    available: (pass) => pass === 'open',
    note: (pass) => {
      if (pass === 'open') return null;
      if (pass === 'restricted') return { de: 'Nur eingeschränkt befahrbar', en: 'Restricted access', nl: 'Beperkte toegang', it: 'Accesso limitato' };
      if (pass === 'closed') return { de: 'Derzeit geschlossen', en: 'Currently closed', nl: 'Nu gesloten', it: 'Attualmente chiuso' };
      return { de: 'Status unbekannt', en: 'Status unknown', nl: 'Status onbekend', it: 'Stato sconosciuto' };
    },
  },
  {
    id: 'simplon',
    name: { de: 'Simplon / Grosser St. Bernhard', en: 'Simplon / Great St Bernard', nl: 'Simplon / Grote Sint-Bernhard', it: 'Sempione / Gran San Bernardo' },
    description: {
      de: 'Weiträumige Umfahrung über die Westalpen – nur bei sehr langem Rückstau sinnvoll.',
      en: 'Wide detour via the western Alps — only worthwhile during very long queues.',
      nl: 'Grote omweg via de westelijke Alpen.', it: 'Lunga deviazione per le Alpi occidentali.',
    },
    extraMinutes: 120,
    available: () => true,
  },
];

/** Compare only the selected approach. A closure has no meaningful time delta. */
export function suggestDiversions(data: GotthardData | null, lang: Lang, side: Direction = 'north', now = new Date()): DiversionResult {
  const live = data && dataFreshness(data.updated, now).level === 'fresh' ? data : null;
  const closed = live?.tunnel.status === 'closed';
  const wait = !live || closed || live.tunnel.status === 'unknown' ? null : portalFigures(live, side, now).waitMinutes;
  const pass = live?.pass.status ?? 'unknown';

  const routes: DiversionRoute[] = ROUTES.map((r) => {
    const available = r.available(pass);
    const note = r.note?.(pass);
    return {
      id: r.id,
      name: L(lang, r.name),
      description: L(lang, r.description),
      extraMinutes: r.extraMinutes,
      available,
      recommended: available && wait !== null && r.extraMinutes < wait,
      difference: available && wait !== null ? r.extraMinutes - wait : null,
      note: note ? L(lang, note) : null,
    };
  }).sort((a, b) => {
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    if (a.available !== b.available) return a.available ? -1 : 1;
    return a.extraMinutes - b.extraMinutes;
  });

  return {
    trigger: closed || (wait !== null && wait >= DIVERSION_THRESHOLD_MIN),
    closed,
    wait,
    routes,
  };
}
