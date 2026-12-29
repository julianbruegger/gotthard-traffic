// Single source of truth for page URLs per language.
//
// German lives at the root, other languages under /en/, /nl/ and /it/. Translated slugs
// (/sperrungen ↔ /en/closures), so "the same page in another language" can't be
// derived by adding or stripping a prefix. Layout (canonical + hreflang),
// Header (language switch), Footer/guide links and the sitemap (astro.config.mjs)
// all look pages up here.
//
// Adding a language later: add it to `Lang`/`LANGS` in i18n.ts, add its
// `HREFLANG` tag below and a path for every page that exists in that language.
// A page without a path for a language simply has no alternate in it (the
// language switch then falls back to that language's home page).
//
// Keep this file free of runtime imports: astro.config.mjs imports it too.

import type { Lang } from './i18n';

export type RouteKey =
  | 'home'
  | 'forecasts'
  | 'statistics'
  | 'nerd'
  | 'christmas'
  | 'easter'
  | 'closures'
  | 'pass'
  | 'alternatives'
  | 'data'
  | 'north' | 'south' | 'summer' | 'spring';

export const ROUTES: Record<RouteKey, Partial<Record<Lang, string>>> = {
  // Each language home, e.g. "/en/", is a directory-like section root,
  // and one fixed form everywhere (canonical, hreflang, sitemap, language switch)
  // avoids Google picking its own. Every other page has no trailing slash.
  home: { de: '/', en: '/en/', nl: '/nl/', it: '/it/' },
  forecasts: { de: '/forecasts', en: '/en/forecasts', nl: '/nl/fileverwachting', it: '/it/previsioni' },
  statistics: { de: '/statistics', en: '/en/statistics', nl: '/nl/statistieken', it: '/it/statistiche' },
  nerd: { de: '/nerd', en: '/en/nerd', nl: '/nl/data', it: '/it/dati' },
  north: { de: '/nordportal', en: '/en/north-portal', nl: '/nl/noordportaal', it: '/it/portale-nord' },
  south: { de: '/suedportal', en: '/en/south-portal', nl: '/nl/zuidportaal', it: '/it/portale-sud' },
  summer: { de: '/stau-sommerferien', en: '/en/summer-traffic', nl: '/nl/zomervakantie', it: '/it/esodo-estivo' },
  spring: { de: '/auffahrt-pfingsten', en: '/en/ascension-whitsun', nl: '/nl/hemelvaart-pinksteren', it: '/it/ascensione-pentecoste' },
  christmas: { de: '/weihnachten-neujahr', en: '/en/christmas-new-year', nl: '/nl/kerst-en-nieuwjaar', it: '/it/natale-capodanno' },
  easter: { de: '/ostern', en: '/en/easter', nl: '/nl/pasen', it: '/it/pasqua' },
  closures: { de: '/sperrungen', en: '/en/closures', nl: '/nl/afsluitingen', it: '/it/chiusure' },
  pass: { de: '/gotthardpass', en: '/en/gotthard-pass', nl: '/nl/gotthardpas', it: '/it/passo-san-gottardo' },
  alternatives: { de: '/alternativen', en: '/en/alternative-routes', nl: '/nl/alternatieve-routes', it: '/it/percorsi-alternativi' },
  data: { de: '/daten', en: '/en/data', nl: '/nl/bronnen', it: '/it/fonti' },
};

/** Language tag used in hreflang (HTML and sitemap). */
export const HREFLANG: Record<Lang, string> = { de: 'de', en: 'en', nl: 'nl', it: 'it' };

/** The language whose URL is announced as x-default. */
export const X_DEFAULT_LANG: Lang = 'de';

/** Topic landing pages ("Gotthard guides"), in the order they are linked. */
export const GUIDES = ['north', 'south', 'closures', 'pass', 'alternatives', 'easter', 'spring', 'summer', 'christmas', 'data'] as const satisfies readonly RouteKey[];
export type GuideKey = (typeof GUIDES)[number];

/** "/sperrungen.html", "/en/", "/en/index.html", "/en" → "/sperrungen", "/en". Comparison key only. */
export function normalizePath(pathname: string): string {
  const p = pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  return p !== '/' ? p.replace(/\/+$/, '') || '/' : '/';
}

/** Route key and language of a URL path, or null for an unknown page. */
export function lookupPath(pathname: string): { key: RouteKey; lang: Lang } | null {
  const path = normalizePath(pathname);
  for (const key of Object.keys(ROUTES) as RouteKey[]) {
    for (const [lang, p] of Object.entries(ROUTES[key]) as [Lang, string][]) {
      if (normalizePath(p) === path) return { key, lang };
    }
  }
  return null;
}

/** Path of a page in a language; falls back to that language's home. */
export function routePath(key: RouteKey, lang: Lang): string {
  return ROUTES[key][lang] ?? ROUTES.home[lang] ?? '/';
}

/** All language versions of a page as [lang, path] pairs (only languages that have it). */
export function alternates(key: RouteKey): [Lang, string][] {
  return Object.entries(ROUTES[key]) as [Lang, string][];
}
