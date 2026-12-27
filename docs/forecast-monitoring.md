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
