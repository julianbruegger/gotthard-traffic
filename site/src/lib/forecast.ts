import type { Lang } from './i18n';
// Forecast model for Gotthard Tunnel traffic.
// Predicts congestion by direction, season, regional holidays and recent history.
//
// northIdx = expected queue at Nordportal Göschenen  (southbound, CH/DE → Italy)
// southIdx = expected queue at Südportal Airolo      (northbound, Italy → CH/DE)
// Index 0 = no queue, 10 = extreme jam (>10 km / 90+ min)

import {
  empiricalDayProfiles,
  seasonBaseline,
} from './forecast-empirical';
import {
  fitObservedModel,
  observedDayProfiles,
  observedDays,
  type ObservedDay,
  type ObservedModel,
} from './observed-model';

import { shiftIso } from './calendar-date';
import templates from '../data/holiday-profiles.json';
import { applyHolidayProfiles, type Curves } from './holiday-model';
import { travelDay, travelLevel, SEASON, type Confidence, type Policy } from './travel-calendar';

// Rebuild with PUBLIC_FORECAST_POLICY=previous for the pre-calendar fallback.
export const POLICY: Policy = import.meta.env?.PUBLIC_FORECAST_POLICY === 'previous' ? 'previous' : 'school';
export const MODEL_VERSION = POLICY === 'previous' ? 'observed-v1' : 'holiday-v2';

export type TrafficLevel = 'low' | 'moderate' | 'high' | 'extreme';

export interface ForecastHour {
  localHour: number;
  northIdx: number;
  southIdx: number;
  northLevel: TrafficLevel;
  southLevel: TrafficLevel;
}

export interface ForecastDay {
  isoDate: string;       // "2026-07-12"
  dayLabel: string;      // "Sa" / "Sat"
  fullDayLabel: string;  // "Samstag" / "Saturday"
  dateLabel: string;     // "12.07." / "12 Jul"
  context: string | null;
  schoolHoliday: boolean;
  confidence: Confidence;
  isPeak: boolean;
  hours: ForecastHour[]; // 24 entries, index = local hour 0–23
}

// ─── Swiss local time helpers ────────────────────────────────────────────────

function swissOffset(utc: Date): number {
  // CET = UTC+1, CEST = UTC+2.  DST starts last Sunday of March, ends last Sunday of October.
  const y = utc.getUTCFullYear();
  const dstStart = lastSundayOf(y, 2); // March (0-indexed)
  const dstEnd   = lastSundayOf(y, 9); // October
  dstStart.setUTCHours(1);
  dstEnd.setUTCHours(1);
  return utc >= dstStart && utc < dstEnd ? 2 : 1;
}

function lastSundayOf(year: number, month: number): Date {
  // Last day of month, then back to the most recent Sunday
  const last = new Date(Date.UTC(year, month + 1, 0));
  last.setUTCDate(last.getUTCDate() - last.getUTCDay());
  return last;
}

function toSwiss(utc: Date): Date {
  return new Date(utc.getTime() + swissOffset(utc) * 3_600_000);
}

// ─── Traffic profiles (0–10, per local hour 0–23) ────────────────────────────
// N_* = northIdx (southbound, CH→IT)   S_* = southIdx (northbound, IT→CH)

// Friday: heavy southbound exodus 07:00–17:00
const N_FRI = [0,0,0,0,0,0.5,1.5,4,7,9,10,9,8,7,6,5,4,3,2,1,0.5,0,0,0] as const;
// Saturday: morning rush southbound
const N_SAT = [0,0,0,0,0,0.5,1,3,5,7,7,6,5,4,3,2,1,0.5,0,0,0,0,0,0] as const;
// Sunday/weekday: low southbound
const N_SUN = [0,0,0,0,0,0,0.5,1,1.5,2,2,2,2,2,2,2,1.5,1,0.5,0,0,0,0,0] as const;
const N_WD  = [0,0,0,0,0,0,0.5,1,2,3,3,3,2.5,2.5,2.5,2,1,0.5,0,0,0,0,0,0] as const;

// Sunday: heavy northbound return 11:00–20:00
const S_SUN = [0,0,0,0,0,0,0.5,1,2,4,6,7,9,10,10,9,8,7,5,3,2,1,0.5,0] as const;
// Saturday afternoon: moderate northbound return
const S_SAT = [0,0,0,0,0,0,0.5,1,2,3,4,4,5,6,6,5,4,3,2,1,0.5,0,0,0] as const;
// Monday: some northbound return after long weekend
const S_MON = [0,0,0,0,0,0,0.5,1,2,4,5,5,4,3,2,1.5,1,0.5,0,0,0,0,0,0] as const;
const S_WD  = [0,0,0,0,0,0,0.5,1,1.5,2,2,2,2,2,2,2,1.5,1,0.5,0,0,0,0,0] as const;

type HProfile = readonly number[];

function profilesFor(dow: number): { n: HProfile; s: HProfile } {
  switch (dow) {
    case 5: return { n: N_FRI, s: S_WD };   // Friday: south exodus
    case 6: return { n: N_SAT, s: S_SAT };  // Saturday: mixed
    case 0: return { n: N_SUN, s: S_SUN };  // Sunday: north return
    case 1: return { n: N_WD,  s: S_MON };  // Monday: some late return
    default: return { n: N_WD,  s: S_WD };
  }
}

// ─── Index → level ────────────────────────────────────────────────────────────

export function toLevel(idx: number): TrafficLevel {
  if (idx >= 6.5) return 'extreme';
  if (idx >= 3.5) return 'high';
  if (idx >= 1.5) return 'moderate';
  return 'low';
}

// Convert a congestion index into an estimated waiting time in minutes.
// The index tracks queue-km. TCS reports ~9 min delay per km (the default, used
// for the tweet-based history); ASTRA, the source of the live readings and of
// the measured forecast model, typically reports 10 min per km. There is no upper cap
// here: on the worst days the Gotthard queue reaches 15–20 km (well over 2
// hours), and clamping the estimate at 90 min made the forecast structurally
// unable to represent those days (see MAX_INDEX in indexAt).
export function idxToWaitMinutes(idx: number, minPerKm = 9): number {
  return Math.round(Math.max(0, idx) * minPerKm);
}

/** Estimated minutes per km for ASTRA queue lengths. Individual reports vary. */
export const ASTRA_MIN_PER_KM = 10;

// ─── Day/date labels ──────────────────────────────────────────────────────────

const SHORT_DE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] as const;
const LONG_DE  = ['Sonntag','Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag'] as const;
const MONTHS_EN_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] as const;
const SHORT_EN = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'] as const;
const LONG_EN  = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'] as const;

function pad2(n: number): string { return String(n).padStart(2, '0'); }

// ─── Per-day model (shared by the heatmap and the 10-minute curve) ────────────

interface DayModel {
  isoDate: string;
  dayLabel: string;
  fullDayLabel: string;
  dateLabel: string;
  context: string | null;
  schoolHoliday: boolean;
  confidence: Confidence;
  mult: number;
  nProf: HProfile;
  sProf: HProfile;
  nProfHigh: HProfile; // busy-day (upper-edge) profiles for the forecast range
  sProfHigh: HProfile;
  minPerKm: number;    // delay per km of the source the profiles are in
}

// Fixed comparison policy from the last release. The former moving holiday
// periods used a single multiplier even for the return leg and Saturday 1 May.
export function previousLevel(iso: string) {
  const { easter, may, christmas } = travelDay(iso);
  const m = +iso.slice(5, 7), d = +iso.slice(8);
  const season = SEASON[m - 1];
  if (easter >= -5 && easter < 12) return { n: season * 1.88, s: season * 1.84 };
  if (may >= 0 && may <= 2) return { n: season, s: season * 1.77 };
  const boost = (easter >= 38 && easter <= 42) || (easter >= 48 && easter <= 52) ? .25
    : m === 7 || m === 8 ? .5
    : m === 6 && d >= lastSundayOf(+iso.slice(0, 4), 5).getUTCDate() ? .3
    : m === 10 && d >= 3 && d <= 19 ? .2 : christmas ? .25 : 0;
  const level = Math.min(1.3, season + boost);
  return { n: level, s: level };
}

export function calendarLevelOf(iso: string, policy: Policy = POLICY) {
  return policy === 'previous' ? previousLevel(iso) : travelLevel(travelDay(iso), policy === 'school');
}

/**
 * Model learned from the collector's own ASTRA readings (observed-days.json),
 * fitted once at load. null when there is too little data, in which case the
 * TCS-based empirical profiles and then the hand-tuned curves take over.
 */
export let OBSERVED_MODEL: ObservedModel | null = fitObservedModel(observedDays, calendarLevelOf);

/** Refit the measured model on fresher days (the runtime copy from api/observed.php). */
export function setObservedDays(days: ObservedDay[]): void {
  const model = fitObservedModel(days, calendarLevelOf);
  if (model) OBSERVED_MODEL = model;
}

// Busy-day multiplier for the hand-tuned fallback model (when a weekday has no
// empirical profile). The data-driven path uses measured per-weekday ratios.
const DEFAULT_HIGH_RATIO = 1.6;

// UTC moment corresponding to midnight (00:00) in Zurich for the given instant.
function swissMidnightUTC(from: Date): Date {
  const swissNow = toSwiss(from);
  const dayStart = new Date(Date.UTC(
    swissNow.getUTCFullYear(), swissNow.getUTCMonth(), swissNow.getUTCDate()
  ));
  // Use the offset in force at that midnight, not at `from`: on DST-switch days
  // they differ, and using `from`'s offset landed on 23:00 of the previous day
  // (so the forecast for 28 Mar / 31 Oct was computed for the day before).
  // Two hours before UTC midnight is always on the pre-midnight side of the switch.
  const offsetAtMidnight = swissOffset(new Date(dayStart.getTime() - 2 * 3_600_000));
  return new Date(dayStart.getTime() - offsetAtMidnight * 3_600_000);
}

function computeDayModel(
  dayUTC: Date,
  lang: Lang,
  observedModel: ObservedModel | null = OBSERVED_MODEL,
  policy: Policy,
): DayModel {
  const daySwiss = toSwiss(dayUTC);
  const year  = daySwiss.getUTCFullYear();
  const month = daySwiss.getUTCMonth() + 1; // 1-12
  const dom   = daySwiss.getUTCDate();
  const dow   = daySwiss.getUTCDay(); // 0=Sun
  const isoDate = `${year}-${pad2(month)}-${pad2(dom)}`;
  const localDays = lang === 'it' ? ['domenica','lunedì','martedì','mercoledì','giovedì','venerdì','sabato']
    : lang === 'nl' ? ['zondag','maandag','dinsdag','woensdag','donderdag','vrijdag','zaterdag'] : null;
  const labels = {
    isoDate,
    dayLabel: localDays ? localDays[dow].slice(0, lang === 'it' ? 3 : 2) : lang === 'de' ? SHORT_DE[dow] : SHORT_EN[dow],
    fullDayLabel: localDays ? localDays[dow] : lang === 'de' ? LONG_DE[dow] : LONG_EN[dow],
    dateLabel: localDays ? pad2(dom) + '/' + pad2(month) : lang === 'de' ? `${pad2(dom)}.${pad2(month)}.` : `${dom} ${MONTHS_EN_SHORT[month - 1]}`,
  };

  const info = travelDay(isoDate);
  const level = calendarLevelOf(isoDate, policy);
  const measured = observedModel && observedDayProfiles(observedModel, isoDate, level, policy !== 'previous');
  // Fallback for insufficient history. The shape and the target level
  // are separate so a holiday cannot be applied to the same curve twice.
  const fallback = (): Curves => {
    const empirical = empiricalDayProfiles(dow, 1 / seasonBaseline, level.n, level.s);
    if (empirical) return empirical;
    const profile = profilesFor(dow);
    const n = profile.n.map(v => v * level.n), s = profile.s.map(v => v * level.s);
    return { n, s, nHigh: n.map(v => v * DEFAULT_HIGH_RATIO), sHigh: s.map(v => v * DEFAULT_HIGH_RATIO) };
  };
  const base = measured ?? fallback();
  const curves = policy === 'previous' ? base : applyHolidayProfiles(info, base, templates);
  const lead = observedModel ? (Date.parse(isoDate) - Date.parse(observedModel.dateEnd)) / 86_400_000 : Infinity;
  // Evidence tiers, not calibrated probabilities. Long extrapolations,
  // unseen months and sparse public holidays are always flagged.
  const confidence: Confidence = !measured || !observedModel || lead > 14 || lead <= 0
    || observedModel.monthDays[month - 1] < 7 || info.cover < .55 || info.isMay || info.isEaster || info.christmas
    ? 'low' : lead <= 3 && observedModel.dowDays[dow] >= 8 && !info.context(lang) ? 'high' : 'moderate';
  return {
    ...labels, context: info.context(lang), schoolHoliday: info.schoolHoliday, confidence,
    mult: 1,
    nProf: curves.n, sProf: curves.s, nProfHigh: curves.nHigh, sProfHigh: curves.sHigh,
    minPerKm: measured ? ASTRA_MIN_PER_KM : 9,
  };
}

// Safety ceiling on the congestion index. Matches the 30 km limit applied to the
// raw TCS reports (MAX_KM in build-empirical-profiles.mjs), i.e. ~270 min — high
// enough never to clip a realistic prediction, unlike the old cap of 10 (90 min)
// that flattened every busy day. Guards only against a runaway extrapolation.
const MAX_INDEX = 30;

// Congestion index at a fractional minute-of-day, linearly interpolating between
// the hourly profile samples. This is what gives us 10-minute resolution.
function indexAt(prof: HProfile, mult: number, minuteOfDay: number): number {
  // Hold the last hourly sample until the day ends. Circling back to
  // this morning would erase the overnight Maundy Thursday queue.
  const hf = Math.min(23, minuteOfDay / 60);
  const h0 = Math.floor(hf);
  const h1 = Math.min(h0 + 1, 23);
  const frac = hf - Math.floor(hf);
  const raw = prof[h0] + (prof[h1] - prof[h0]) * frac;
  return Math.min(MAX_INDEX, raw * mult);
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function generateForecast(
  from: Date,
  lang: Lang = 'de',
  days = 4,
  observedModel: ObservedModel | null = OBSERVED_MODEL,
): ForecastDay[] {

  const dayStartUTC = swissMidnightUTC(from);
  const result: ForecastDay[] = [];

  for (let dayOff = 0; dayOff < days; dayOff++) {
    // Step via mid-day so a 23 h / 25 h DST day can never repeat or skip a date.
    const dayUTC = swissMidnightUTC(new Date(dayStartUTC.getTime() + dayOff * 86_400_000 + 12 * 3_600_000));
    const model = computeDayModel(dayUTC, lang, observedModel, POLICY);

    const hours: ForecastHour[] = [];
    for (let h = 0; h < 24; h++) {
      const northIdx = +indexAt(model.nProf, model.mult, h * 60).toFixed(1);
      const southIdx = +indexAt(model.sProf, model.mult, h * 60).toFixed(1);
      hours.push({
        localHour: h,
        northIdx,
        southIdx,
        northLevel: toLevel(northIdx),
        southLevel: toLevel(southIdx),
      });
    }

    const isPeak = hours.some(h => h.northIdx >= 3.5 || h.southIdx >= 3.5);
    const { isoDate, dayLabel, fullDayLabel, dateLabel, context, schoolHoliday, confidence } = model;
    result.push({ isoDate, dayLabel, fullDayLabel, dateLabel, context, schoolHoliday, confidence, isPeak, hours });
  }

  return result;
}

// ─── 10-minute-resolution wait-time curve for a single day ────────────────────

export interface ForecastPoint {
  minuteOfDay: number; // 0–1440
  northIdx: number;
  southIdx: number;
  northWait: number;     // estimated wait minutes, north portal (Göschenen) — typical day
  southWait: number;     // estimated wait minutes, south portal (Airolo) — typical day
  northWaitHigh: number; // upper edge of the range: what to expect on a busy day
  southWaitHigh: number;
}

export interface DayCurve {
  isoDate: string;
  fullDayLabel: string;
  dateLabel: string;
  context: string | null;
  schoolHoliday: boolean;
  confidence: Confidence;
  points: ForecastPoint[];
}

/**
 * Predicted wait-time curve for the Swiss-local day containing `from`,
 * sampled every `stepMin` minutes (default 10) from 00:00 to 24:00 inclusive.
 */
export function generateDayCurve(
  from: Date,
  lang: Lang = 'de',
  stepMin = 10,
  observedModel: ObservedModel | null = OBSERVED_MODEL,
  policy: Policy = POLICY,
): DayCurve {
  const dayUTC = swissMidnightUTC(from);
  const model = computeDayModel(dayUTC, lang, observedModel, policy);

  const points: ForecastPoint[] = [];
  for (let m = 0; m <= 1440; m += stepMin) {
    const northIdx = indexAt(model.nProf, model.mult, m);
    const southIdx = indexAt(model.sProf, model.mult, m);
    const northIdxHigh = indexAt(model.nProfHigh, model.mult, m);
    const southIdxHigh = indexAt(model.sProfHigh, model.mult, m);
    points.push({
      minuteOfDay: m,
      northIdx: +northIdx.toFixed(2),
      southIdx: +southIdx.toFixed(2),
      northWait: idxToWaitMinutes(northIdx, model.minPerKm),
      southWait: idxToWaitMinutes(southIdx, model.minPerKm),
      northWaitHigh: idxToWaitMinutes(northIdxHigh, model.minPerKm),
      southWaitHigh: idxToWaitMinutes(southIdxHigh, model.minPerKm),
    });
  }

  return {
    isoDate: model.isoDate,
    fullDayLabel: model.fullDayLabel,
    dateLabel: model.dateLabel,
    context: model.context,
    schoolHoliday: model.schoolHoliday,
    confidence: model.confidence,
    points,
  };
}

// ─── Swiss-local day helpers (used to align live history to the curve) ────────

export interface SwissDayInfo {
  isoDate: string;     // "2026-07-14" in Zurich local time
  minuteOfDay: number; // 0–1439
}

export function swissDayInfo(instant: Date): SwissDayInfo {
  const s = toSwiss(instant);
  return {
    isoDate: `${s.getUTCFullYear()}-${pad2(s.getUTCMonth() + 1)}-${pad2(s.getUTCDate())}`,
    minuteOfDay: s.getUTCHours() * 60 + s.getUTCMinutes(),
  };
}

/** Move between Swiss dates without crossing into a different day on DST weekends. */
export function swissDayAtOffset(instant: Date, offset: number): Date {
  return new Date(shiftIso(swissDayInfo(instant).isoDate, offset) + 'T12:00:00Z');
}

export function confidenceLabel(level: Confidence, lang: Lang): string {
  const de = { low: 'Geringe Sicherheit', moderate: 'Mittlere Sicherheit', high: 'Hohe Sicherheit' };
  const en = { low: 'Low confidence', moderate: 'Moderate confidence', high: 'High confidence' };
  const it = { low: 'Affidabilità bassa', moderate: 'Affidabilità media', high: 'Affidabilità alta' };
  const nl = { low: 'Lage zekerheid', moderate: 'Matige zekerheid', high: 'Hoge zekerheid' };
  return { de, en, nl, it }[lang][level];
}
