import { t, type Lang } from '../lib/i18n';
import { fmtTime, fmtDayMonth, swissIsoDate } from '../lib/swiss-time';
import type { Direction } from '../lib/forecast-chart';
import { dataFreshness, formatQueue, formatWait, portalFigures } from '../lib/format';
import { planArrivals, type Arrival } from '../lib/planner';
import { suggestDiversions, type DiversionResult } from '../lib/diversion';
import { iconSvg } from '../lib/icons';
import type { GotthardData } from '../lib/types';

const byId = (id: string) => document.getElementById(id);
function text(id: string, value: string) {
  const el = byId(id);
  if (el && el.textContent !== value) el.textContent = value;
}

export function initJourney(onPortal: (portal: Direction) => void, redraw: () => void) {
  const journey = byId('journey');
  if (!journey && !byId('diversion-section')) return;
  if (journey) {
    journey.hidden = false;
    byId('plan-link')!.hidden = false;
    byId('arrival-planner')!.hidden = false;
    for (const link of document.querySelectorAll<HTMLAnchorElement>('.live-home a[href="#arrival-planner"], .journey__shortcut')) {
      link.addEventListener('click', () => {
        const tool = byId(link.hash.slice(1)) as HTMLDetailsElement;
        tool.open = true;
        tool.dataset.touched = 'true';
      });
    }
    const tool = byId('diversion-section') as HTMLDetailsElement;
    tool.querySelector('summary')!.addEventListener('click', () => { tool.dataset.touched = 'true'; });
    window.matchMedia('(min-width: 880px)').addEventListener('change', redraw);
  }

  document.querySelectorAll<HTMLElement>('[data-trip-portal]').forEach(el => {
    el.addEventListener('click', () => onPortal(el.dataset.tripPortal as Direction));
  });
  document.querySelectorAll<HTMLSelectElement>('[data-trip-select]').forEach(el => {
    el.addEventListener('change', () => onPortal(el.value as Direction));
  });
  document.querySelectorAll<HTMLDetailsElement>('[data-board-portal]').forEach(el => {
    el.addEventListener('toggle', () => {
      if (el.open) onPortal(el.dataset.boardPortal as Direction);
    });
  });
  byId('drive-minutes')?.addEventListener('change', redraw);
}

export function renderJourney(lang: Lang, side: Direction, snapshot: GotthardData | null) {
  const tool = byId('diversion-section') as HTMLDetailsElement | null;
  if (!tool) return;
  const now = new Date();
  const data = snapshot && dataFreshness(snapshot.updated, now).level === 'fresh' ? snapshot : null;
  const town = side === 'north' ? 'Göschenen' : 'Airolo';
  const unit = t(lang, 'portal.minutes');
  const minutes = (n: number) => `${n} ${unit}`;
  const closed = data?.tunnel.status === 'closed';
  const comparison = suggestDiversions(data, lang, side, now);

  function delta(diff: number) {
    if (!diff) return t(lang, 'plan.equal');
    const label = diff < 0 ? (t(lang, 'nerd.weather.neg')) : (t(lang, 'nerd.weather.pos'));
    return `~${minutes(Math.abs(diff))} ${label}`;
  }

  document.querySelectorAll<HTMLElement>('[data-trip-portal]').forEach(el => {
    el.setAttribute('aria-pressed', String(side === el.dataset.tripPortal));
  });
  document.querySelectorAll<HTMLSelectElement>('[data-trip-select]').forEach(el => { el.value = side; });
  document.querySelector('main')?.setAttribute('data-portal', side);

  // The guide also uses the comparison, without the homepage planner.
  tool.hidden = false;
  const home = byId('journey');
  if (home && !tool.dataset.touched) {
    tool.open = comparison.trigger || window.matchMedia('(min-width: 880px)').matches || location.hash === '#diversion-section';
  }

  const missing = comparison.wait === null && !closed;
  text('diversion-lead', missing
    ? t(lang, 'plan.missing')
    : closed ? t(lang, 'trend.closedLabel') : '');
  const scale = Math.max(comparison.wait ?? 0, ...comparison.routes.map(r => r.extraMinutes));
  // Only localised labels and numeric values enter the rows, never feed text.
  const row = (name: string, value: string, note: string, duration: number | null, kind = '') =>
    `<li class="route-line ${kind}">
      <div><strong>${name}</strong><strong>${value}</strong></div>
      <p>${note}</p>
      ${duration === null ? '' : `<div class="route-line__track" aria-hidden="true"><div style="width:${duration / scale * 100}%"></div></div>`}
    </li>`;
  const tunnel = comparison.wait === null || !data?.updated ? '' : row(t(lang, 'plan.tunnel'),
    '+' + minutes(comparison.wait), `${town} · ${fmtTime(new Date(data.updated))}`, comparison.wait, 'route-line--tunnel');
  const alternatives = comparison.routes.map(r => {
    const typical = '+' + minutes(r.extraMinutes);
    const label = r.id === 'gotthard-pass' ? t(lang, 'guide.pass.short') : r.name;
    if (!r.available) return row(label, '', r.note ?? t(lang, 'pass.unknown'), null, 'route-line--off');
    const note = t(lang, 'plan.detour');
    const pass = r.id === 'gotthard-pass' ? ' · ' + t(lang, 'pass.open') : '';
    return row(label, r.difference === null ? typical : delta(r.difference),
      note + (r.difference === null ? '' : ' ' + typical) + pass, r.extraMinutes, r.recommended ? 'route-line--faster' : '');
  });
  byId('diversion-list')!.innerHTML = tunnel + alternatives.join('');
  if (!home) return;
  const best = comparison.routes.find(r => r.recommended);
  text('journey-alt', best ? best.name : (t(lang, 'plan.compare')));
  text('journey-delta', best?.difference != null ? delta(best.difference) : '');
  renderPlanner(lang, side, now, data, town, comparison);
}

function renderPlanner(lang: Lang, side: Direction, now: Date, data: GotthardData | null, town: string, live: DiversionResult) {
  const today = swissIsoDate(now);
  const { closed } = live;
  const minutes = (n: number) => n + ' ' + t(lang, 'portal.minutes');
  const stamp = (time: Date) => (swissIsoDate(time) === today ? '' : fmtDayMonth(time, lang) + ' · ') + fmtTime(time);

  const drive = Number((byId('drive-minutes') as HTMLSelectElement).value);
  const plan = planArrivals(now, drive, side, lang, data?.tunnel.plannedClosures, live);
  const block = closed || live.wait === null;
  const portal = data && portalFigures(data, side, now);
  const liveWait = closed ? t(lang, 'status.closed') : portal && !block ? formatWait(portal, lang) : '–';
  function wait(a: Arrival, hourly = false) {
    if (a.closed) return t(lang, 'status.closed');
    if (a.current) return a.wait === null ? '–' : `${t(lang, 'nav.live')} · ${liveWait}`;
    if (hourly) return '~' + minutes(a.typical);
    return a.busy === a.typical ? minutes(a.typical) : `${a.typical}–${minutes(a.busy)}`;
  }
  text('journey-direction', t(lang, side === 'north' ? 'dir.south' : 'dir.north'));
  text('journey-route', `${town} → ${t(lang, side === 'north' ? 'trip.south' : 'trip.north')}`);
  text('journey-queue', data && portal && data.updated
    ? `${fmtTime(new Date(data.updated))} · ${formatQueue(portal.queueKm, lang)}`
    : t(lang, 'hero.staleUnavailable'));
  text('journey-wait', liveWait);
  text('journey-title', (t(lang, 'plan.forecast') + ' ') + town);
  byId('journey-hours')!.innerHTML = plan.upcoming.map(a =>
    `<div><span>${stamp(a.time)}</span><strong>${wait(a, true)}</strong></div>`
  ).join('');

  text('drive-label', (t(lang, 'plan.drive') + ' ') + town);
  byId('planner-rows')!.innerHTML = plan.rows.map(({ leave, arrival }, i) =>
    `<tr><th scope="row">${i === 0 ? (t(lang, 'plan.now')) : stamp(leave)}</th>
      <td>${iconSvg('chevron_right', 16)} ${stamp(arrival.time)}</td>
      <td data-quiet="${!block && arrival.quiet}">${wait(arrival)}</td></tr>`
  ).join('');
  text('planner-note', fmtTime(now) + (' ' + t(lang, 'plan.period')));
  const quiet = plan.quiet;
  byId('planner-outlook')!.classList.toggle('is-quiet', !!quiet && !block);
  if (block) {
    text('planner-quiet', closed ? t(lang, 'trend.closedLabel') : t(lang, 'hero.staleUnavailable'));
    text('planner-leave', t(lang, 'plan.check'));
  } else if (!quiet) {
    text('planner-quiet', t(lang, 'plan.noQuiet'));
    text('planner-leave', '');
  } else {
    text('planner-quiet', (t(lang, 'plan.quiet') + ' ') + town + ' · ' + stamp(quiet.arrival));
    text('planner-leave', (t(lang, 'plan.earliest')) + ' · ' + stamp(quiet.leave));
  }
}
