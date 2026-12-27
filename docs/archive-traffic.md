# Historical Gotthard queue observations

The [daily archive](../site/src/data/archive-traffic.json) contains 128 reported queue lengths across 92 dates from 2008 through May 2026. Coverage is sparse. The [builder](../site/scripts/build-archive-traffic.py) records each observation's source URL. It uses 62 public sources and runs offline with Python 3.10 or later.

Run from the repository root to check or rebuild the archive.

```sh
python site/scripts/build-archive-traffic.py --check
python site/scripts/build-archive-traffic.py
```

## Interpreting the records

Each entry in `days` gives the date `d` in Europe/Zurich. The value `n` is the queue in kilometres at Göschenen for vehicles heading south. The value `s` is the queue at Airolo for vehicles heading north. There are 77 northern and 51 southern observations. A missing report has value `null`. Zero means the source explicitly reported no queue. A dated report indicates a queue seen during the day. It can understate the true maximum, particularly if the report appeared early.

News coverage selects unusually busy days. Use this sample to check reported peaks, keep the results separate from continuous hourly errors and count each date and direction at most once. Reports often cite TCS, so they can overlap with the existing TCS history. A retrospective review may have appeared after the event. For historical forecast tests, restrict training to evidence available before the forecast cutoff. Use later publications only for verification or disclose retrospective reconstruction. Hold out entire events to prevent leakage between neighbouring dates.

## Evidence and gaps

- Older Easter reports include [Uri's event archive](https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx). Recent examples include the [2024 Uri police assessment](https://www.srf.ch/news/schweiz/traditioneller-osterverkehr-urner-polizei-staumanagement-am-gotthard-funktioniert) and [2025 Easter ticker](https://www.watson.ch/schweiz/liveticker/865006998-stau-am-gotthard-ueber-ostern-so-lange-sind-die-wartezeiten).
- [Ascension fell on May 1 in 2008](https://www.watson.ch/schweiz/auto/989591869-stau-am-gotthard-so-lange-musste-man-an-auffahrt-jeweils-warten). Its three records carry `overlap: "ascension"`. Other observations include [May 4, 2024](https://luzern.nau.ch/news/schweiz/verkehr-staut-sich-vor-gotthard-in-beide-richtungen-66756957), [May 3, 2025](https://www.ticinonews.ch/ticino/il-ponte-del-1-maggio-non-fa-sconti-unora-e-mezza-di-attesa-al-gottardo-411495), [May 4, 2025](https://www.srf.ch/news/schweiz/bis-140-minuten-wartezeit-stau-am-gotthard-loeste-sich-erst-in-der-nacht-auf-1), [May 1, 2026](https://www.nau.ch/news/schweiz/zehn-kilometer-stau-vor-dem-gotthard-nordportal-zum-1-mai-67124220) and [May 3, 2026](https://www.nau.ch/news/schweiz/zehn-kilometer-stau-vor-dem-gotthardtunnel-richtung-norden-67124787). No reliable observation was found for Saturday May 1, 2021. Confidence in a Saturday May Day effect is limited.
- School vacation coverage includes [summer traffic in both directions](https://www.srf.ch/news/schweiz/hindernisse-bei-rueckreise-gotthard-geduld-war-auf-der-strasse-und-schiene-gefragt) and [autumn departures](https://www.nau.ch/news/schweiz/gotthard-ferienbeginn-fuhrt-zu-langem-stau-66836329). Assign holiday flags independently using the [regional calendar](school-holidays.md).
- The [Gotthard Traffic Christmas review](https://www.gotthard-traffic.ch/news/gotthard-christmas-new-year-2026-27-traffic-forecast?lan=de) specifically reports free flow in both directions on December 24, 25 and 31 in 2022–25. These 12 dates provide 24 of the 25 reported zeros and should carry little weight outside those dates. Only its retrospective observations were used.

To extend the archive, check the original reporting date, travel direction, location, event date and largest stated queue. Enter only the numeric facts and source link in `REPORTS`. Do not infer kilometres from wait times, vehicle counts or predictions. The reproduction commands validate the transcription format and compare the saved records. They cannot verify a changed article. Original publications and graphics remain with their respective rights holders. No open licence for redistributing the articles is assumed.

## Optional local hourly Easter check

The [TCS Easter 2024 chart](https://www.tcs.ch/mam/Digital-Media/PDF/Info-Sheet/stau-gotthard-2024.pdf) displays historical series. [TCS terms](https://www.tcs.ch/de/benutzungsbedingungen.php) restrict use. Keep the source document and per-hour output private and outside the published site. Only use this optional step with an authorized local PDF. The public archive does not require this step.

```sh
python -m pip install pypdf==6.21.4
python site/scripts/build-archive-traffic.py --private-pdf site/.astro/traffic/tmp/pdfs/tcs.pdf
python site/scripts/build-archive-traffic.py --private-pdf site/.astro/traffic/tmp/pdfs/tcs.pdf --check
```

The builder verifies the file checksum, legend colours, path lengths, axis spacing and sample values before generating the ignored `site/.astro/traffic/archive-traffic-hourly.json`. Its optional `nHours` and `sHours` arrays use local hours 0–23 with nulls outside the chart. Per-day maxima refer only to the plotted portion of each day.

- North covers Wednesday 08:00 through Good Friday 21:00 for 2016–19 and 2022–23.
- South covers Easter Sunday 10:00 through Wednesday 08:00 for 2016–18 and 2022–23. The 2019 curve puts the return peak on Tuesday. [Contemporary coverage](https://www.watson.ch/schweiz/auto/373695641-wieder-freie-fahrt-am-gotthard-oster-stau-aufgeloest) dates it to Monday, with [shorter queues on Tuesday](https://www.nau.ch/news/schweiz/stau-eine-stunde-warten-beim-gotthard-65512473). The extraction excludes those 71 disputed samples from the original 798.

The remaining 727 hours cover 38 dates. Treat time labels as approximate within one hour. Alignment checks include [Good Friday 2022](https://www.watson.ch/schweiz/698028366-stau-liveticker-fuer-schadenfreudige-und-gelangweilte-autofahrende) and [Easter Monday 2023](https://www.watson.ch/schweiz/liveticker/410023068-gotthard-stau-betrug-zeitweise-bis-13-kilometer-am-montagabend).
