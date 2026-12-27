# Do historical Gotthard vehicle counts improve holiday forecasts?

**27 December 2026. Keep the current holiday forecast in service.** The extra counts helped Easter in the forward replay, especially Good Friday and Easter Monday. They gave no demonstrated benefit for 1 May. On school holidays the hourly gain was under one second per hour, and daily peak errors increased at all five forecast horizons. The candidate runs offline.

## Historical coverage

The import reads every file linked in the [ASTRA automatic traffic census (SASVZ) archive](https://www.astra.admin.ch/de/monats-und-jahresergebnisse) for January 2002 through June 2026. It extracts **station 150, Gotthardtunnel**, both directions combined. It keeps the original files locally and stores the station data, publication dates shown by ASTRA, download URLs and SHA-256 checksums in [astra-counts.json](../site/scripts/astra-counts.json).

| Contents | Coverage |
| --- | --- |
| Source files | 316 files, comprising 78 PDFs, 78 XLS and 160 XLSX |
| Monthly bulletins | 292 found, 291 with usable station data |
| Annual bulletins | 24 files for 23 years, including two formats for 2007 |
| Monthly means | 293 of 294 months including annual tables |
| Dated Sunday and holiday totals | 1,447 dates |
| Monthly maxima | 582 daily and 873 hourly observations with dates |

August 2017 and August 2018 were absent in the German, French and Italian monthly indexes. The [2017 annual table](https://www.astra.admin.ch/dam/de/sd-web/CgYsQW6XqtAV/jahresergebnisse-2017.xlsx) supplies August means. No equivalent annual table was listed for [2018](https://www.astra.admin.ch/de/jahresergebnisse-2018). The [June 2020 bulletin](https://www.astra.admin.ch/dam/de/sd-web/BnYlS6k1l8pm/juni-20.xlsx) flags the station as unusable. Only the means in the [2020 annual table](https://www.astra.admin.ch/dam/de/sd-web/h6yD5uvSceFf/jahresergebnisse-20.xlsx) enter the monthly comparison for that month. No missing dates were filled with zero.

Annual arrays store January to December followed by the annual value. Monthly averages cover all days, Monday–Friday, Tuesday–Thursday, Saturdays and Sundays/holidays. Annual vehicle class series are also retained where available. Monthly maxima preserve the source day and hour labels. The importer corrects the year in the February 2011 Sunday headers and accepts a doubled period in a May 2012 date. It cross-checks the dated values against Sunday/holiday means and monthly results against annual tables.

These observations measure **vehicles passing through the tunnel**. Both the approach queue and the time spent waiting can grow while tunnel throughput stays nearly constant. A high count cannot establish which portal had a queue. The hourly maxima are selected extremes. They stay out of the predictors.

## Forecast comparison

The baseline is [holiday-v2](holiday-forecast.md), including school calendars. All variants use the same dates, directions, available hours and forecast origins. The following are retrospective comparisons. Smaller mean absolute error (MAE) is better.

- **Monthly** scales the baseline by the historical tilt toward a given type of day in the target month. For example, divide the median ratio of May Saturday volume to May average volume by the median ratio of annual Saturday volume to annual average volume.
- **Dated** adds the ratio of a comparable day's total to its monthly Sunday/holiday mean. Match the Easter offset, 1 May weekday, or a school-holiday Sunday in the same month outside the major travel windows. Only dates for which ASTRA reports the relevant daily totals can contribute. Use one median per year before pooling years.
- Each factor needs at least three years. A ratio's deviation from one gets weight `n / (n + 5)`, with the smaller available sample used for the monthly comparison. The combined adjustment is capped at ±15%. It scales both typical and busy forecasts in both directions. The local replay rounds adjusted waits to whole minutes. These are exploratory assumptions.
- Counts must come from an earlier year and carry a publication date no later than the forecast origin. For historical reports the cutoff is 31 December of the preceding year. Annual summaries supply missing monthly means only when already available. Each year has at most one vote per statistic.

### Easter and 1 May

The **forward** replay refits queue profiles using only earlier traffic years after three years of training history. The **held-out** replay omits all queue records from the test year and permits other years on both sides. The ASTRA publication cutoff applies in both. These are reconstructions of the historical fallback. Our continuous queue observations begin in July 2026, so neither replay measures the live spring model directly.

| Test | Sample | Current | Monthly | Dated | Change in MAE with dated counts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Easter hourly, forward | 328 hours | 2.299 km | 2.292 km | 2.104 km | 8.5% lower |
| Easter hourly, held out | 727 hours | 1.794 km | 1.797 km | 1.754 km | 2.2% lower |
| Easter reported peak, forward | 84 pairs | 3.216 km | 3.215 km | 3.111 km | 3.3% lower |
| Easter reported peak, held out | 110 pairs | 2.677 km | 2.678 km | 2.629 km | 1.8% lower |
| 1 May peak, forward | 2 pairs | 3.855 km | 3.884 km | 3.884 km | 0.8% higher |
| 1 May peak, held out | 4 pairs | 4.171 km | 4.193 km | 4.193 km | 0.5% higher |
| 30 April–3 May peak, held out | 17 pairs | 3.510 km | 3.514 km | 3.514 km | 0.1% higher |
| Other school-holiday reported peaks, forward | 457 pairs | 2.901 km | 2.885 km | 2.887 km | 0.5% lower |

A pair is one local date and direction. The [TCS chart and report sources](archive-traffic.md) can cover the same events. They are scored separately. Chart hours are correlated. Sparse reports may miss the peak and tend to cover busy periods. The available archives cannot reconstruct the release date of every historical traffic report or calendar revision. No statistical significance is claimed.

**Easter.** Forward hourly MAE fell in 2019, 2022 and 2023. It fell from 2.938 to 2.679 km southbound and from 1.461 to 1.351 km northbound. Good Friday improved from 5.457 to 4.720 km over 66 hours and Easter Monday from 1.919 to 1.582 km over 48 hours. The six-year held-out test improved in only three years. Its busy curve covered 94.7% of plotted peaks, down from 97.4%. An Easter-only trial on fresh queues is the strongest next test.

**1 May.** There are four queue observations across 2008, 2017 and 2026. The forward sample covers only 2026. None covers a Saturday like 1 May 2027. ASTRA recorded the month's largest Saturday hourly flow on 1 May in [2004](https://www.astra.admin.ch/dam/de/sd-web/8hsb7Omzy4NH/mai_2004.pdf) (1,696 vehicles), [2010](https://www.astra.admin.ch/dam/de/sd-web/0zBKBV2OLb0M/mai_2010.xls) (1,708) and [2021](https://www.astra.admin.ch/dam/de/sd-web/UXttThtmF-Tj/mai-2021.xlsx) (1,693). ASTRA supplies no comparable Saturday full-day series for those dates. Only the monthly adjustment is supported for 1 May 2027. Confidence remains low.

### School holidays and measured queues

The rolling replay starts with 28 days of local history and refits through each origin. It covers the portion of 15 July–26 December 2026 available at each horizon. The school flag requires ≥55% weighted calendar coverage and ≥15% exposure to a break or its start or end. Minutes use the project's conversion of ten minutes per kilometre of observed hourly mean queue. They approximate delay.

| Lead | Dates | Hourly MAE current / monthly / dated (min) | Peak MAE current / monthly / dated (min) |
| --- | ---: | ---: | ---: |
| 1 day | 82 | 4.107 / 4.094 / 4.098 | 11.427 / 11.488 / 11.537 |
| 3 days | 80 | 4.200 / 4.191 / 4.195 | 12.079 / 12.160 / 12.229 |
| 7 days | 76 | 4.125 / 4.114 / 4.119 | 12.371 / 12.391 / 12.463 |
| 14 days | 69 | 4.739 / 4.717 / 4.719 | 13.592 / 13.657 / 13.693 |
| 30 days | 53 | 5.159 / 5.176 / 5.183 | 14.497 / 14.610 / 14.705 |

Across 3,924 one-day school-holiday direction-hours, dated counts reduced hourly error by 0.009 minutes and increased daily peak error by 0.110 minutes. Recall for queues equivalent to at least 35 minutes rose from 77.0% to 79.3%. On 32 school transition dates, hourly MAE rose from 3.552 to 3.576 minutes and peak MAE from 10.280 to 10.623 minutes. Across all 137 one-day test dates, hourly MAE fell from 3.346 to 3.342 minutes and peak MAE rose from 10.786 to 10.823 minutes.

## Reproduce

From `site/` with dependencies installed, the stored station snapshot supports an offline replay. The [private chart input](archive-traffic.md) is needed for the hourly Easter scores and the exact template fits above. Without it the script prints a warning, skips charts and refits on public reports. In that run the forward Easter peak MAE falls from 3.414 to 3.321 km.

```sh
python scripts/build-astra.py --check
npm run backtest:holidays
npm run backtest:astra
```

`.astro/astra-scores.json` contains results by variant, group, direction and year where available. `school` is the current holiday model. `monthly` and `dated` are the two offline candidates. `chart offset -2` is Good Friday and `chart offset 1` is Easter Monday.

To refresh the source data, use Python 3.11+ in a virtual environment. The tested package versions are shown below.

```sh
python -m pip install requests==2.32.5 python-calamine==0.11.0 pypdfium2==5.4.0
python scripts/fetch-astra.py
python scripts/build-astra.py
python scripts/build-astra.py --check
npm run backtest:astra
```

The downloader refreshes the indexes and reuses unchanged cached files by default. Use `--refresh` to download all files again, or `--cached-index` to reuse the local catalog pages. Raw files and the manifest stay in the ignored `site/.astro/astra/` directory. Review changes to `scripts/astra-counts.json` before updating any forecast. No database access is required.
