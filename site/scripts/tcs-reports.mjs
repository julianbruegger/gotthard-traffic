// Share one Swiss clock and the same validity rules for both TCS aggregates.
import { readFileSync } from 'node:fs';

export function readReports() {
  const src = process.argv[2] ?? process.env.TCS_TWEETS_FILE;
  if (!src) throw new Error('Supply the local JSON path or - for stdin');
  return JSON.parse(readFileSync(src === '-' ? 0 : src, 'utf8'));
}

const swiss = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zurich', dateStyle: 'short', timeStyle: 'short',
});

export function parseReport(t) {
  const txt = t.text.replaceAll('&gt;', '>');
  const dir = /Luzern\s*-?>\s*Gotthard/.test(txt) ? 'n'
    : /Chiasso\s*-?>\s*Gotthard/.test(txt) ? 's' : null;
  const km = txt.match(/(\d+(?:[.,]\d+)?)\s*km\s*Stau/);
  // Implausible distances like "90 km" alongside a 90-minute wait appear
  // to be unit errors. Don't promote them to records or impute a distance.
  if (!dir || !km) return null;
  const value = Number(km[1].replace(',', '.'));
  if (!(value > 0 && value <= 30)) return null;
  const [iso, hhmm] = swiss.format(new Date(t.created_at)).split(' ');
  const [h, m] = hhmm.split(':').map(Number);
  return { dir, iso, minute: h * 60 + m, value };
}
