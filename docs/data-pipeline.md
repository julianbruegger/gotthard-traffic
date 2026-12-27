# Data pipeline

Files that are committed on purpose, where they come from and how to rebuild
them. Everything else under `site/dist/` and `site/.astro/` is build output.

| File | Source | Rebuild | Refresh |
| --- | --- | --- | --- |
| `site/src/data/translations.json` | hand-written (de/en); copied to `translations.json` on the host by the deploy workflow | edit by hand | when copy changes |
| `site/src/data/empirical-profiles.json` | TCS Gotthard traffic reports (scraped tweet history, 2016 to 2026) | `npm run build:profiles -- <path/to/tcs_gotthard_tweets.json>` in `site/` | rarely; when new history is scraped |
| `site/src/data/historic-days.json` | numeric reports by Swiss date and direction for holiday training and evaluation | `npm run build:historic-days -- <path/to/tcs_gotthard_tweets.json>` in `site/` | with new history |
| `site/src/data/archive-traffic.json` | [public queue reports](archive-traffic.md) | `python scripts/build-archive-traffic.py` in `site/` | with verified new reports |
| `site/scripts/astra-counts.json` | [ASTRA station 150 volume archive](astra-backtest.md) for offline testing | `python scripts/fetch-astra.py` then `python scripts/build-astra.py` in `site/` | when new bulletins appear |
| `site/src/data/holiday-profiles.json` | historical holiday profiles, including aggregate timings from private chart data | `npm run build:holidays` in `site/` with the [local chart input](archive-traffic.md) | after historical changes |
| `site/src/data/school-holidays.json` | [regional calendar sources](school-holidays.md) | `python scripts/build-school-holidays.py` in `site/` | review monthly and before holiday seasons |
| `site/scripts/forecast-context.json` | archived weather forecasts and prior Gotthard Pass seasons for the offline comparison | `python scripts/build-forecast-context.py` in `site/` | when the observed series grows |
| `site/src/data/observed-days.json` | cleaned hourly queue lengths from `gotthard_snapshots` | run `npm run build:observed -- <path/to/export>` in `site/` with a phpMyAdmin CSV or SQL file | before forecast releases and at runtime via `api/observed.php` |
| `site/src/data/sample-gotthard.json`, `sample-history.json` | hand-made samples used by the build when no live data is available | edit by hand | never |
| `site/public/data/gotthard.json`, `history.json`, `stats.json` | sample data for local dev without PHP (the browser falls back to it); not deployed | `npm run fetch` in `site/` refreshes the first two (needs `DATEX_API_TOKEN`); `stats.json` is hand-made | optional |

## Refresh the measured forecast

Keep the raw export local. Only the hourly aggregate belongs in the repository.
The SQL reader accepts phpMyAdmin's backtick-quoted, column-named inserts with
one tuple per line. It reads only `gotthard_snapshots` and never executes SQL.
CSV exports need column names in the first row and unquoted `NULL` for missing values.

From `site/`, run the following commands. Append `--stdout` to the first command
to inspect the JSON without replacing the bundled history.

```sh
npm run build:observed -- ../ataciden_gotthard.sql
npm test
npm run backtest
npm run backtest:holidays
npm run backtest:astra
```

The builder and PHP API use the nearest Swiss hour. They require five readings
per hour and 18 observed hours per day. The final day stays out of training
until the last bucket closes at 23:30 local time. Both filters reset the
stale queue timer after gaps over 30 minutes. A queue between two clear
readings is removed when both are within ten minutes. A single reading at
least 10 km above both neighbours is limited to the larger neighbour.

The default backtest refits every Monday. Set `BT_DAILY=1` to refit before each
day. Set `BT_FROM=YYYY-MM-DD` to score a later period while keeping all earlier
training history. Check the counts of detected jams alongside average errors.
See the [holiday evaluation](holiday-forecast.md) for the current results,
the [monitoring guide](forecast-monitoring.md) for deployed predictions and
the [December review](forecast-review-2026-12.md) for the earlier model.

## The tweet history file

`tcs_gotthard_tweets.json` is scraped third-party content and is **not in the
repository** (it is gitignored). Keep it locally and pass its path to the
build scripts, or set `TCS_TWEETS_FILE`. Both derived JSON files stay
committed, so a normal build never needs it. It was removed from the working
tree only; it still exists in git history, and purging it from history
requires a force-push and is the owner's decision.

## Live data

Live data is not a file: `server/cron/fetch-traffic.php` writes one row per
run to the `gotthard_snapshots` table and `server/api/*.php` reads from it.
`api/stats.php` (Nerd Mode) and `api/observed.php` (forecast) aggregate it on
demand and cache the result under `data/`. `server/cron/export-history.php` can aggregate the table into weekday x hour
profiles for offline forecast work.
