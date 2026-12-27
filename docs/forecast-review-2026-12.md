# Gotthard forecast review · 27 December 2026

The revised forecast reduced average wait errors in both directions. It still
missed six of the seven major queues in the latest 47 days. Check live traffic
on holiday travel days even when the forecast looks quiet.

## Data coverage

- 78,252 unique traffic timestamps from 14 July through 27 December 2026.
  The median interval was three minutes. Five gaps exceeded 30 minutes.
  The longest lasted 65 minutes and 50 seconds.
- 165 usable days from 15 July through 26 December. The partial first and
  last days were excluded. The CSV and SQL exports agreed on all 117
  completed days they shared. PHP and Node produced identical hourly values.
- The filters corrected 372 spikes, cleared 10,824 stale readings and excluded
  1,123 closure snapshots. The collector historically marked whole roadwork
  campaigns as closed, so the existing roadworks exception remains.
- Both portals had complete hourly weather data from 10 September at 00:00
  through 27 December at 13:00 UTC, with 2,606 observations each. These are
  weather observations. Using them for future hours in a backtest would give
  the model information unavailable when the forecast was made.

## Comparing the two models

Both versions used the same cleaned data. Each Monday the model learned only
from preceding days, with at least 28 training days. The common evaluation
window covered 132 days from 17 August through 26 December. The reference
model came from revision `e00dbd5`. The revised model combines the calendar
estimate with the two most recent matching weekdays. It uses their median
and averages on a square-root scale to reduce the influence of one-off peaks.

| Metric | Southbound, Göschenen | Northbound, Airolo |
| --- | ---: | ---: |
| Mean absolute hourly error | 4.33 → 3.71 min | 4.25 → 3.66 min |
| Mean absolute daily peak error | 14.20 → 13.23 min | 10.74 → 10.12 min |
| Days with a major queue detected | 17 → 24 of 41 | 36 → 47 of 55 |
| False alarms | 7 → 8 | 8 → 8 |
| Mean peak timing error | 1.80 → 1.49 h | 1.42 → 1.36 h |

Wait estimates use 10 minutes per kilometre of hourly mean queue length.
They measure forecast accuracy against a proxy for delay. The dump contains
1,864 portal readings with a queue length but no wait, and individual reported
waits can differ from that conversion. A major queue means a peak hourly mean
of at least 3.5 km. The timing metric covers days with a peak of at least
30 minutes and a nonzero prediction.

The revised model passed five of eight project targets, up from two.
Southbound recall (59%), precision (75%) and timing (1.5 hours) missed
their targets of 70%, 80% and 1.4 hours respectively. Refitting every day
over 137 eligible days also reduced hourly errors, from 4.40 to 3.72 minutes
southbound and from 4.36 to 3.80 minutes northbound.

## Remaining risk

From 10 November through 26 December the weekly replay caught one of five
southbound major queues and neither northbound queue. On 27 December, outside
the scored window, a southbound snapshot reached 10 km with 100 minutes of
reported delay. The revised advance forecast for that day peaked at one
minute. A single snapshot and an hourly mean cover different intervals, but
the forecast clearly missed the surge.

These comparisons informed model selection. They are retrospective estimates.
The next check should use future weeks, with holiday results reported
separately. Evaluate holiday-specific changes on more than one winter.
