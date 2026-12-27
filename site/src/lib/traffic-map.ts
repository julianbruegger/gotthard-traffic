import { dataFreshness, formatKm, portalFigures, statusLabel } from './format';
import { t, type Lang } from './i18n';
import type { ApproachRoad, GotthardData, RoadStatus } from './types';

/** The same snapshot drives both the initial diagram and every live refresh. */
export function trafficMap(data: GotthardData | null, lang: Lang, now = new Date()) {
  const snapshot = data && dataFreshness(data.updated, now).level === 'fresh' ? data : null;
  const unknown = t(lang, 'map.unknown');

  function road(status: RoadStatus = 'unknown') {
    if (status === 'unknown') return { status, label: unknown };
    return { status, label: status === 'open' ? t(lang, 'pass.open') : statusLabel(status, lang) };
  }

  function report(key: ApproachRoad) {
    const item = snapshot?.approachReports?.[key];
    if (item?.status === 'closed') return { status: 'closed', label: t(lang, 'map.closure') };
    if (item?.status !== 'congested') return { status: 'unknown', label: '' };
    return { status: 'congested', label: (item.queueKm ?? 0) > 0
      ? t(lang, 'map.queue').replace('{km}', formatKm(item.queueKm, lang))
      : statusLabel('congested', lang) };
  }

  function approach(side: 'north' | 'south') {
    const km = snapshot ? portalFigures(snapshot, side, now).queueKm : null;
    if (km === null) return { width: 0, label: unknown };
    if (km <= 0) {
      return { width: 0, label: snapshot?.tunnel.status === 'closed' ? statusLabel('closed', lang) : t(lang, 'portal.noQueue') };
    }
    // The line spans 15 km like the card meter. Keep longer queues in the text.
    return { width: Math.min(15, km), label: t(lang, 'map.queue').replace('{km}', formatKm(km, lang)) };
  }

  return {
    north: approach('north'), south: approach('south'),
    tunnel: road(snapshot?.tunnel.status), pass: road(snapshot?.pass.status),
    axen: report('axen'), sonnenberg: report('sonnenberg'), seelisberg: report('seelisberg'),
  };
}
