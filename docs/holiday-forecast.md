# Gotthard holiday forecast v2

Evaluation snapshot, 27 December 2026. All comparisons below are retrospective. The first prospective scores will come from [the private archive](forecast-monitoring.md) after deployment.

## Results

The main improvements were in the timing of the Easter travel period and the typical hourly wait on days with regional school holidays. Evidence for 1 May remains weak. The model still misses some large queues, particularly southbound.

The [ASTRA historical count experiment](astra-backtest.md) measures the incremental impact of adding vehicle counts to this model. The candidate remains offline because school-holiday peak errors increased and the 1 May sample is too small.

### Easter and 1 May

The continuous local measurements begin in July 2026. For earlier holidays we refit the old weekday and holiday fallback and the new model on the same training years, excluding every source for the test year. We then repeat using earlier years only, after at least three years of TCS history. These compare reconstructed forecasts. The site's measured model did not exist for the historical spring dates. The test cannot establish accuracy of future live waiting times.

| Historical test | Sample | Previous MAE | New MAE | Reduction |
| --- | ---: | ---: | ---: | ---: |
| Easter, hourly queues, year held out | 727 hours in six years | 3.585 km | 1.794 km | 50.0% |
| Easter, hourly queues, earlier years only | 328 hours in three years | 4.708 km | 2.299 km | 51.2% |
| Easter, largest reported queue, year held out | 110 date and direction pairs | 4.558 km | 2.677 km | 41.3% |
| Easter, largest reported queue, earlier years only | 84 pairs | 4.785 km | 3.216 km | 32.8% |
| 1 May only, year held out | 4 pairs across 3 years | 4.363 km | 4.171 km | 4.4% |
| 30 April to 3 May, year held out | 17 pairs across 6 years | 3.527 km | 3.510 km | 0.5% |
| Same window excluding the 2008 Ascension overlap | 15 pairs | 3.031 km | 3.045 km | −0.5% |
| Other school travel reports, year held out | 636 pairs | 2.742 km | 2.588 km | 5.6% |

MAE means mean absolute error. Hours include only the plotted segments of the [TCS Easter charts](https://www.tcs.ch/mam/Digital-Media/PDF/Info-Sheet/stau-gotthard-2024.pdf). The hourly error fell in each of the six held-out years. For the 38 plotted direction and day segments, peak error fell from 4.92 to 1.96 km. Timing error on busy segments fell from 4.66 to 3.13 hours. Treat any specific clock time as approximate. A disputed 2019 return series was excluded. See [source checks](archive-traffic.md).

Sparse reports may miss the peak, and the press tends to cover severe congestion. The hourly and sparse samples can cover the same queues and must be scored separately. Missing directions and unreported hours never contribute a zero to evaluation. The former TCS estimator used zero-filled weekday buckets, which the comparison reconstructs on each training split. A retrospective source can describe an earlier event. The forward test respects traffic dates but cannot establish publication dates of every record or historical calendar revision. Some parameters were chosen after inspecting these replays. No confidence interval or statistical significance is claimed.

The 1 May observations come from 2008, 2017 and 2026. [Ascension coincided with 1 May in 2008](https://www.watson.ch/schweiz/auto/989591869-stau-am-gotthard-so-lange-musste-man-an-auffahrt-jeweils-warten). No Saturday 1 May appears in the verified history. Friday [1 May 2026](https://www.nau.ch/news/schweiz/zehn-kilometer-stau-vor-dem-gotthard-nordportal-zum-1-mai-67124220) is a poor match for Saturday 1 May 2027. A reliable improvement for this holiday has yet to be shown.

### Continuous ASTRA measurements

The cleaned series contains 165 Swiss dates from 15 July to 26 December 2026. At every origin the models use only completed earlier days. The first fit uses 28 days. Each later horizon has fewer eligible outcomes. The previous comparator uses the pre-change monthly factors, holiday multipliers and persistence model. Both models see identical target hours. All minute values use the project's estimate of ten minutes per kilometre of hourly mean queue. They measure queue-derived delay rather than actual individual journey times.

| Target | Dates | Previous hourly MAE | New hourly MAE | Previous daily peak MAE | New daily peak MAE |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 day ahead | 137 | 3.762 | 3.346 | 11.654 | 10.786 |
| 3 days | 135 | 3.784 | 3.430 | 11.732 | 11.333 |
| 7 days | 131 | 3.770 | 3.409 | 11.797 | 11.590 |
| 14 days | 124 | 4.569 | 3.964 | 13.301 | 13.039 |
| 30 days | 108 | 5.567 | 4.612 | 14.395 | 14.142 |
| School travel, 1 day | 82 | 4.573 | 4.107 | 12.603 | 11.427 |
| School break start or end, 1 day | 32 | 4.074 | 3.552 | 10.870 | 10.280 |
| Ordinary days, 1 day | 53 | 2.139 | 1.777 | 8.970 | 8.508 |
| Summer, 1 day | 20 | 6.293 | 5.370 | 13.100 | 11.350 |
| Christmas period, 1 day | 5 | 2.329 | 1.442 | 8.900 | 6.200 |

Both directions are pooled. Subgroups can overlap. For these data the summer test covers 12–31 August and the Christmas test ends on 26 December. School travel comprises 3,924 eligible direction-hours. The complete model cuts school-day error by 10.2%. With the additional school weights disabled, the revised model scores 4.112 minutes. Only 0.005 minute of the reduction on these dates comes from adding the regional weights. They helped the peak estimate around school transitions but slightly worsened the 14- and 30-day overall hourly scores versus the revised model without school weights. More seasons are needed before fitting origin weights directly.

The one-day model hit 78 of 102 jams of at least 35 minutes. Recall fell from 77.5% to 76.5%, precision rose from 79.0% to 80.4%, and mean timing error on detected nonzero forecasts for busy days rose from 1.44 to 1.54 hours. The busy curve covered 92.4% of individual hours and 76.6% of daily peaks. It is an indicative scenario, never a maximum or a calibrated probability interval.

| One-day forecast | Hourly MAE | Peak MAE | Recall | Precision | Timing error |
| --- | ---: | ---: | ---: | ---: | ---: |
| Southbound, Göschenen | 3.32 min | 12.11 min | 59.5% | 73.5% | 1.75 h |
| Northbound, Airolo | 3.37 min | 9.46 min | 88.3% | 84.1% | 1.40 h |
| Proposed target | ≤3.5 min | ≤10 min | ≥85% | ≥80% | ≤1 h |

The separate weekly replay in `npm run backtest` also misses its existing southbound recall and precision targets. It uses 132 test dates, a Monday refit and a 30-minute timing filter. The new daily comparison uses a 35-minute timing filter. Review these limitations before release.

### Weather, pass and model comparison

The offline challenger uses gradient-boosted regression trees trained only on earlier measurements. It compares calendar and lag features with archived temperature and precipitation forecasts from [Open-Meteo Previous Runs](https://open-meteo.com/en/docs/previous-runs-api) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Each weather value has a 48-hour lead. The other optional feature is the fraction of earlier [Gotthard Pass seasons](https://www.alpen-paesse.ch/de/alpenpaesse/gotthardpass) open on that month and day, from 34 seasons beginning in 1992. Actual future weather and actual future opening dates are excluded.

| Variant | Southbound hourly MAE | Northbound hourly MAE | Jams detected out of 102 |
| --- | ---: | ---: | ---: |
| Selected model | 3.324 | 3.368 | 78 |
| Trees | 3.429 | 3.291 | 62 |
| Trees and weather | 3.518 | 3.282 | 64 |
| Trees and pass | 3.429 | 3.292 | 62 |
| Trees, weather and pass | 3.518 | 3.269 | 64 |

The trees helped northbound hourly errors but missed more jams in both directions. Meteorological and pass inputs remain offline. No Easter or 1 May occurs in this weather comparison.

## Forecast behaviour

* The model interpolates between mid-month seasonal weights. It takes the median peak and an upper quantile for the same Easter offset or Christmas date, separately by portal. At least three years are required. Hourly shapes require at least three comparable samples per hour. The model shrinks sparse estimates toward the weekday profile. A reported zero counts only when explicitly documented.
* Easter covers Wednesday before Good Friday through the Monday eight days after Easter Sunday. May uses the day of the week to identify departures, returns and possible bridges. Weekend 1 May has no automatic long-weekend boost. Ascension and Pentecost have independent departure and return dates.
* [School calendars](school-holidays.md) cover 81 regions in seven countries. The exposure assumptions are Switzerland 45%, Germany 32%, Netherlands 9%, Italy 6%, Belgium 4%, France 2.5% and Austria 1.5%. Within-country population shares are adjusted for distance from the main approaches. These are engineering priors, not measured traffic shares. Calendar gaps below 55% weighted coverage disable the extra school signal. A 15% exposure threshold flags substantial holidays and travel transitions. Adjacent weekends are normalised. The strongest applicable uplift wins to limit double counting.
* Recent peaks blend medians from the last week and the last two weeks of comparable travel days. Their influence fades with lead time. Narrowing the typical curve reduces overprediction around the shoulder hours. The forecast keeps a separate busy curve. High, moderate and low confidence describe data support. Unknown months, long leads and sparse events receive low confidence.
* The site and private daily archive record `holiday-v2`. Forecast dates use Europe/Zurich. A PHP table is a build snapshot. A browser can fit fresher daily data after loading. A new build is required to refresh the server table. The scheduled workflow reviews upstream calendars without committing, deploying or sending data anywhere.

## Reproduce

From `site/` with Node 22 or newer, run the following commands. The JSON snapshot and daily archive are sufficient for the site and its tests. For the full historical comparison first restore the private chart input as described in [the archive notes](archive-traffic.md). Without it, the historical replay omits chart scores and learns from public peak reports only. The published aggregate templates remain unchanged.

```sh
npm ci
python scripts/build-school-holidays.py --check
python scripts/build-archive-traffic.py --check
npm run build:holidays
npm run backtest:holidays
npm run backtest:challenger
npm run backtest
npm test
npm run build
npm run check:seo
```

`build:holidays` requires the private chart input. It combines 1,921 usable TCS reports on 709 dates, 128 archive facts on 92 dates and the private timing evidence. Duplicates contribute once per direction and date. The result has 762 distinct dates usable for fitting and 29 directional event profiles. Only aggregated profiles enter the client. The two TCS input builders accept a local JSON path or standard input. The weather comparison uses a saved daily feature snapshot, refreshed with `python scripts/build-forecast-context.py` and the Python `requests` package. That refresh sends coordinates and a date range only.

`.astro/holiday-scores.json` records sample sizes, errors, timing, coverage and jam detection by direction, horizon, event and year. The [monitoring guide](forecast-monitoring.md) covers weekly and monthly reports, drift review and prospective evaluation. For rollback, rebuild with `PUBLIC_FORECAST_POLICY=previous` to use the earlier measured forecast logic, or restore the previous validated build and data for a full rollback. Keep the daily archive across releases. Never stage or publish local SQL exports.
