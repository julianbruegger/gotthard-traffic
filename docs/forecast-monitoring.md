# Monitoring published Gotthard forecasts

The collector records the **deployed build** used by the PHP forecast table.
The browser can refit its charts later. Those predictions are outside the scope
of this archive. Historical simulations also stay separate. Genuine results
start accumulating after deployment.

## Collection

The first successful locked traffic collection of each Europe/Zurich day
samples the deployed `forecast-days.json`. No additional cron job, database
migration or Node installation on the host is needed.

* `data/forecast-history/YYYY-MM-DD.json` stores schema 1, the capture and
  build timestamps, model version, all strictly future daily peaks and their
  labels. A later deploy on the same day can first appear the next day.
  A build replaced between samples can be missed entirely.
* Once daily, the collector also reads three days of snapshots. It saves
  only yesterday's hourly queue lengths from `ObservedDays::build`, or
  `null` if coverage is insufficient. This preserves evidence before any
  retention job thins the raw readings.
* The archive inherits the existing HTTP denial on `data/`. Deployments
  preserve it, and `server/data/forecast-history/` is ignored by Git.
  Allow roughly 15–20 MB per year at the current 180-day horizon.
  Keep private backups. There is no automatic expiration.
* Missing or expired forecast tables cause a retry on the next collection.
  Errors go to the collector's private log and leave traffic collection
  running. Verify daily filenames alongside the latest capture in the report.

## Offline report

Copy only the private archive directory to a trusted machine. Run from
the repository root with Node 22 or later. The report goes to standard
output. With no path argument it reads `server/data/forecast-history/`.

```sh
node site/scripts/score-forecast-history.mjs /private/forecast-history
node site/scripts/score-forecast-history.mjs /private/forecast-history --observed site/src/data/observed-days.json --fail-on-drift
```

The optional cleaned observations file can fill gaps. Archived observations
take precedence. Only targets before the latest Swiss capture date can
score. Inspect `coverage` for pending targets, missing observations and
the number of distinct builds. A build and target together form one case.
Reusing the same table for weeks adds no duplicate cases.

* `byGeneratedLeadDays` measures Swiss calendar days from the original build
  to the travel date. One travel date may have predictions from several
  different builds. These errors are correlated.
* `dayBefore` uses only the deployment sampled on the preceding Swiss day,
  once per travel date. That build may be older than one day. Groups include
  the primary holiday label, school holiday flag, confidence, version,
  Monday-starting week and month of travel. Holiday and school holiday
  groups can overlap. Unknown metadata stays separate.
* Southbound corresponds to the north portal at Göschenen. Northbound
  corresponds to the south portal at Airolo. Observed peaks use the highest
  hourly mean queue length times 10 minutes/km. This approximates delay.
  Each portal needs at least 18 measured hours. Positive bias means
  overprediction. Timing compares the predicted peak hour with the first
  observed peak on days reaching 30 minutes with a positive prediction.
  Jam precision and recall use 35 minutes. `aboveBusyRate` measures how
  often even the busy-day estimate was too low. Undefined ratios are null.

## Review and rollback

Review the report weekly and after each holiday period. The drift check
compares the latest 28 completed days with the preceding 28 per direction.
Each needs at least 21 matched travel days. An increase in peak mean
absolute error of at least five minutes and at least 25% triggers
`review`. With `--fail-on-drift`, that status exits with code 2.
Small samples produce `insufficient-data`. This threshold prompts review,
without establishing statistical significance or the cause of a change.

Check for changes in coverage, stale builds, holiday mix and extreme queues.
Compare candidate versions on matching dates in the historical backtests
and reserve future weeks for confirmation. Review missed jams alongside
mean errors. Use multiple seasons for rare holiday decisions. Changes to
model weights require an explicit release. To roll back a regression,
redeploy the previously validated version with its matching data and
forecast table while preserving the archive. To suspend capture independently,
set `forecast_history_enabled` to `false` in the collector configuration.
The deploy workflow regenerates this configuration.

Run `php server/cron/tests/test-forecast-history.php` and
`node site/scripts/test-forecast-history.mjs` for synthetic end-to-end
checks including DST, reuse of a single build and a simulated regression.

## Daily V2 and V3 comparison

[Daily forecast comparison](../.github/workflows/forecast-shadow.yml) runs after a successful production deploy, at 04:23 and 10:23 UTC, and on manual dispatch from `main`. The second daily attempt checks the first capture and recovers a missed run. It never overwrites a pair. No new host cron job is needed.

The original `forecast-history` archive still records the deployed PHP table. That build may be several days old. To isolate the effect of the ASTRA adjustment, the comparison fits the browser's V2 model once on completed days from `api/observed.php`. Both variants use this fit. The input must have at least 14 days and finish on yesterday or the day before in Zurich. The job ignores the partial current day and rejects stale, unordered or malformed input.

For each portal, save 24 estimated hourly waits in whole minutes for exactly 1, 3, 7, 14 and 30 Swiss calendar days ahead. The private `astra-dated-v3` variant applies the [dated count adjustment](astra-backtest.md) using only bulletins published by the issue date. Public forecasts continue to use `holiday-v2`. No score changes the deployed model.

### Storage and verification

The runner sends one pair over the existing Hostpoint deployment channel. The server checks the Swiss issue date, training cutoff, target dates, adjustment and both sets of hourly predictions. Under an exclusive lock it stores the first pair in `data/forecast-shadow/YYYY-MM-DD.json` and reads it back. It also checks the date, version, build time, future peaks and previous day's observations in the collector's V2 archive. The Actions summary contains the capture time, issue time, observation date and aggregate scores only.

If today's collector file is missing, the pair is still saved. The job waits up to 250 seconds for the collector and reports a failure if the capture is still absent. Check that the collector can write `data/fetch.lock`, check the collector log and confirm that the build covers future dates. Rerun the workflow on `main` after recovery. Missing observations produce a warning. Forecasts for past dates are never regenerated.

### Weekly reports

On Monday in Zurich the server compares the previous Monday through Sunday by **target date**. The next successful run catches up on missed weeks. Read the report in the [Actions summaries](https://github.com/julianbruegger/gotthard-traffic/actions/workflows/forecast-shadow.yml) or in `data/forecast-reports/YYYY-MM-DD.json` on the host, named for the Monday that starts the week. Keep the original archive, pairs and reports together in private backups. The deployment excludes all three directories.

- The outcome comes from the next day's V2 capture. If unavailable, the next day's frozen API observation may supply it. The report counts fallback days.
- Each lead has at most seven matched dates per week. Both directions need at least 18 measured hours. Missing pairs, missing observations and scored dates are counted separately. Hours without an observation are excluded from both predictions, including the peak comparison.
- Hourly mean absolute error weights all matched hours equally. Peak error weights dates equally. Waits use ten minutes per measured kilometre. The jam threshold is 35 minutes. Undefined precision and recall are shown as a dash.
- Easter, 1 May and school travel can overlap. Compare like directions and leads across multiple weeks. A first report may contain no eligible dates. The 30-day comparison needs a full month before the first outcome.

### Tests

Run `php server/cron/tests/test-forecast-shadow.php` from the repository root and `npm test` from `site/`. To inspect a pair locally, save the observed API response under `site/.astro/` and run `npm run shadow -- .astro/observed.json .astro/pair.json` from `site/` with a new output filename. Local files stay separate from the production archive.
