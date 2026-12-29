import { isLang, t, type Lang } from '../lib/i18n';
import { parsePlan, planPath, type Plan } from '../lib/share-plan';

export function bindPlan(lang: Lang, currentPortal: () => Plan['portal']) {
  const drive = document.querySelector<HTMLSelectElement>('#drive-minutes');
  const planner = document.querySelector<HTMLDetailsElement>('#arrival-planner');
  const copy = document.getElementById('plan-copy');
  const share = document.getElementById('plan-share');
  const message = document.getElementById('plan-message');
  const manual = document.querySelector<HTMLTextAreaElement>('#plan-manual');
  if (!drive || !planner || !copy || !share || !message || !manual) return;

  const incoming = parsePlan(location.search);
  if (incoming) {
    drive.value = String(incoming.minutes);
    planner.open = true;
    // The target was hidden when the browser first looked for the fragment.
    if (location.hash === '#arrival-planner') requestAnimationFrame(() => planner.scrollIntoView());
  }
  const current = (): Plan => ({ portal: currentPortal(), minutes: Number(drive.value) });
  const url = () => new URL(planPath(lang, current()), location.origin).href;
  const copyPlan = async (link: string, text?: string) => {
    const value = text ? text + '\n' + link : link;
    try {
      await navigator.clipboard.writeText(value);
      if (link === url()) message.textContent = t(lang, text ? 'share.textDone' : 'share.done');
    } catch {
      if (link !== url()) return;
      manual.value = value;
      manual.hidden = false;
      manual.focus();
      manual.select();
      message.textContent = t(lang, 'share.manual');
    }
  };
  copy.addEventListener('click', () => copyPlan(url()));
  share.hidden = false;
  if (typeof navigator.share !== 'function') {
    share.querySelector('span')!.textContent = t(lang, 'share.textAction');
  }
  share.addEventListener('click', async () => {
    const { portal, minutes } = current();
    const link = url();
    const text = t(lang, 'share.text').replace('{min}', String(minutes))
      .replace('{town}', portal === 'north' ? 'Göschenen' : 'Airolo')
      .replace('{to}', t(lang, portal === 'north' ? 'trip.south' : 'trip.north'));
    if (typeof navigator.share !== 'function') return copyPlan(link, text);
    try {
      await navigator.share({ title: t(lang, 'site.title'), text, url: link });
    } catch (error) {
      if ((error as Error).name !== 'AbortError') await copyPlan(link, text);
    }
  });
  const sync = () => {
    // If a shared plan is edited, reloading the page should retain the new choices.
    if (incoming && location.hash === '#arrival-planner') {
      try { history.replaceState(history.state, '', planPath(lang, current())); }
      catch { /* Sharing still works when the browser disallows URL updates. */ }
    }
    manual.hidden = true;
    message.textContent = '';
    for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-lang-link]')) {
      const target = link.dataset.langLink;
      if (isLang(target)) link.href = planPath(target, current());
    }
  };
  drive.addEventListener('change', sync);
  // Selection changes can also come from the chart or a portal card.
  return { incoming, sync };
}
