import type { Lang } from './i18n';
import data from '../data/school-holidays.json';
import { easterSundayIso, shiftIso } from './calendar-date';

export const SEASON = [0.25, 0.25, 0.45, 0.65, 0.60, 0.75, 1, 1, 0.75, 0.60, 0.35, 0.25];
const DAY = 86_400_000;
const delta = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / DAY;
export type Confidence = 'low' | 'moderate' | 'high';
export type Policy = 'previous' | 'events' | 'school';
export interface Region {
  id: string; country: string; weight: number;
  coverage: string[][]; publicCoverage: string[][];
  school: string[][]; public: string[];
}

// Corridor exposure priors, not measured origin/destination shares. Downweight
// remote German states compared with those on the Basel / Zurich approaches.
const origin: Record<string, number> = { CH: .45, DE: .32, NL: .09, IT: .06, BE: .04, FR: .025, AT: .015 };
function exposure(r: Region) {
  if (r.country === 'DE') return /^(DE-BW|DE-BY|DE-HE|DE-RP|DE-SL)$/.test(r.id) ? 1 : .5;
  if (r.country === 'CH') return /^(CH-GE|CH-VD|CH-VS|CH-NE)$/.test(r.id) ? .4 : 1;
  return 1;
}

const regions: Region[] = data.regions;
const totals: Record<string, number> = {};
for (const r of regions) totals[r.country] = (totals[r.country] ?? 0) + r.weight * exposure(r);
const weighted = regions.map(r => ({
  ...r,
  // Some education authorities publish school days only, others include
  // the adjacent weekend. Treat both conventions alike for travel.
  school: r.school.map(([a, b]) => {
    if (a === b) return [a, b];
    const first = new Date(a).getUTCDay(), last = new Date(b).getUTCDay();
    return [first === 1 ? shiftIso(a, -2) : first === 0 ? shiftIso(a, -1) : a,
      last === 5 ? shiftIso(b, 2) : last === 6 ? shiftIso(b, 1) : b];
  }),
  w: origin[r.country] * r.weight * exposure(r) / totals[r.country],
  daysOff: new Set(r.public),
}));

/** Interpolate between month centres so a travelling weekend crossing
 * March/April gets the same background season on either side of midnight. */
export function seasonAt(iso: string) {
  const t = Date.parse(iso);
  const date = new Date(t);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() - (date.getUTCDate() < 15 ? 1 : 0);
  const a = Date.UTC(y, m, 15), b = Date.UTC(y, m + 1, 15);
  return SEASON[(m + 12) % 12] * ((b - t) / (b - a)) + SEASON[(m + 13) % 12] * ((t - a) / (b - a));
}

function schoolSignals(iso: string, dow: number) {
  let cover = 0, active = 0, start = 0, end = 0, publicOff = 0, bridge = 0;
  const next = shiftIso(iso, 1), prev = shiftIso(iso, -1);
  const soon = shiftIso(iso, 3), recent = shiftIso(iso, -3);
  const covered = ([a, b]: string[]) => a <= iso && iso <= b;
  for (const r of weighted) {
    if (r.publicCoverage.some(covered)) {
      if (dow !== 0 && dow !== 6 && r.daysOff.has(iso)) publicOff += r.w;
      else if ((dow === 1 && r.daysOff.has(next)) || (dow === 5 && r.daysOff.has(prev))) bridge += r.w;
    }
    if (!r.coverage.some(covered)) continue;
    cover += r.w;
    let on = false, departing = false, returning = false;
    for (const [a, b] of r.school) {
      if (a > soon || b < recent || a === b) continue;
      on ||= a <= iso && iso <= b;
      // A Monday break starts generating travel the preceding Friday.
      departing ||= a >= prev && (a <= next || (dow >= 5 && a <= soon));
      returning ||= b <= next && (b >= prev || (dow === 0 && b >= recent));
    }
    if (on) active += r.w;
    if (departing) start += r.w;
    if (returning) end += r.w;
  }
  // Unknown regions never turn into a signal that schools are in session.
  return { cover, active, start, end, publicOff, bridge, schoolHoliday: cover >= .55 && Math.max(active, start, end) >= .15 };
}

// [first travel day, last travel day] relative to 1 May, indexed by its
// weekday. Only the weekday cases create extra days off.
const MAY_WINDOW = [[-2, 0], [-3, 0], [-4, 0], [-1, 0], [-1, 3], [-1, 2], [-1, 1]];
function describe(iso: string) {
  const year = Number(iso.slice(0, 4));
  const dow = new Date(iso).getUTCDay();
  const easter = delta(iso, easterSundayIso(year));
  const mayDate = year + '-05-01';
  const may = delta(iso, mayDate);
  const mayDow = new Date(mayDate).getUTCDay();
  const [first, last] = MAY_WINDOW[mayDow];
  const isMay = first <= may && may <= last;
  const isEaster = -4 <= easter && easter <= 8;
  const christmas = iso.slice(5) >= '12-22' || iso.slice(5) <= '01-06';
  const signals = schoolSignals(iso, dow);
  const ascension = easter >= 38 && easter <= 42;
  const pentecost = easter >= 47 && easter <= 50;
  const label = isEaster ? ['Osterreiseverkehr', 'Easter travel', 'Paasverkeer', 'Traffico pasquale']
    : isMay && ascension ? ['1. Mai und Auffahrt', 'Labour Day and Ascension', '1 mei en Hemelvaart', 'Primo maggio e Ascensione']
    : isMay ? ['Tag der Arbeit (1. Mai)', 'Labour Day (1 May)', 'Dag van de Arbeid', 'Festa del lavoro']
    : ascension ? ['Auffahrt', 'Ascension', 'Hemelvaart', 'Ascensione']
    : pentecost ? ['Pfingsten', 'Pentecost', 'Pinksteren', 'Pentecoste']
    : christmas ? ['Weihnachtsferien', 'Christmas holidays', 'Kerstvakantie', 'Vacanze natalizie']
    : iso.endsWith('-08-01') ? ['Nationalfeiertag CH', 'Swiss National Day', 'Zwitserse nationale feestdag', 'Festa nazionale svizzera']
    : iso.endsWith('-08-15') ? ['Mariä Himmelfahrt', 'Assumption Day', 'Maria-Tenhemelopneming', 'Ferragosto']
    : signals.bridge >= .15 ? ['Brückentag', 'Bridge day', 'Brugdag', 'Ponte']
    : signals.publicOff >= .15 ? ['Feiertag', 'Public holiday', 'Feestdag', 'Festivo'] : null;
  const schoolLabel = signals.start > .15 ? ['Ferienbeginn', 'School break begins', 'Begin vakantie', 'Inizio vacanze']
    : signals.end > .15 ? ['Ferienende', 'School break ends', 'Einde vakantie', 'Fine vacanze'] : ['Schulferien', 'School holidays', 'Schoolvakantie', 'Vacanze scolastiche'];
  const context = (lang: Lang) => {
    const i = { de: 0, en: 1, nl: 2, it: 3 }[lang];
    return [label?.[i], signals.schoolHoliday && !christmas ? schoolLabel[i] : null].filter(Boolean).join(' · ') || null;
  };
  const mayWeekday = isMay && mayDow > 0 && mayDow < 6;
  const mayDeparture = mayWeekday && (may === first || (may === first + 1 && may < last));
  const mayReturn = mayWeekday && may === last;
  return { ...signals, iso, dow, easter, isEaster, may, isMay, mayDow, mayDeparture, mayReturn,
    christmas, ascension, pentecost, context, season: seasonAt(iso) };
}
export type TravelDay = ReturnType<typeof describe>;
const cache = new Map<string, TravelDay>();
export function travelDay(iso: string): TravelDay {
  const cached = cache.get(iso);
  if (cached) return cached;
  const info = describe(iso);
  if (cache.size >= 4096) cache.clear();
  cache.set(iso, info);
  return info;
}

export function travelLevel(day: TravelDay, school = true) {
  const { season, easter, cover, start, end, active, publicOff, bridge, dow } = day;
  const summer = Math.max(0, Math.min(1, (season - .75) * 4));
  const base = season + .3 * summer + (day.christmas ? .25 : 0);
  // A public holiday, a bridge and a school break often refer to the same
  // travellers. Take the strongest extra signal rather than stacking them.
  const holiday = day.isEaster || day.isMay ? 0 : Math.max(publicOff, bridge * .7) * .2;
  const outbound = day.mayDeparture ? .22 : [38, 39, 47, 48].includes(easter) ? .3 : holiday;
  const inbound = day.mayReturn ? .25 : [42, 50].includes(easter) ? .3 : holiday;
  // At Christmas the fixed-date archive and Christmas prior already
  // represent the school closure. A second uplift would double count it.
  const w = school && !day.christmas && cover >= .55 ? 1 - .65 * summer : 0;
  const weekend = dow === 0 || dow >= 5;
  return {
    n: base + Math.max(outbound, w * (.28 * active + (weekend ? .65 : .3) * start)),
    s: base + Math.max(inbound, w * (.28 * active + (weekend ? .65 : .3) * end)),
  };
}
