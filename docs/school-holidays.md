# Regional holidays for the Gotthard forecast

The [offline calendar](../site/src/data/school-holidays.json) contains public holidays and school breaks for 81 regions. The feature uses local calendar dates. Every interval includes its first and last day. A date outside a region's `coverage` (school) or `publicCoverage` (public) is **unknown**. Never interpret it as a normal school or working day. Weekends adjoining a break vary by publisher. Local exceptions, advisory holiday dates and actual travel are separate sources of uncertainty.

## Refresh and validate

Run these commands in the repository root with Python 3.10 or newer. The first check works offline without extra packages.

```sh
python site/scripts/build-school-holidays.py --check
python -m pip install holidays==0.83
python site/scripts/build-school-holidays.py
```

The default build reads a pinned OpenHolidays archive and stores its revision in `meta.source`. For a scheduled update, use `python site/scripts/build-school-holidays.py --revision develop` followed by the offline check and forecast backtests. Review the data diff and pin the new commit in [the builder](../site/scripts/build-school-holidays.py) for reproducibility. A failed download or validation leaves the existing snapshot in place. The site makes no network requests to generate these features.

The supplement rows in the builder have the form `year region MMDD-MMDD ...`. A smaller end month means January of the following year. They override starts within the specified calendar year, excluding the first part of 2026 in Italy and dates beyond the published 2027 Italian and 2028 French terms. On refresh, review supplements, especially provisional dates, and the snapshot end date. Update the country coverage exceptions if a missing term becomes available. The upstream refresh alone cannot revise manual supplements.

## Source coverage

The table describes the checked snapshot. Exact date limits vary by region. Public holiday coverage is January 2016 to December 2028. For 2016–19 the builder uses [Python Holidays 0.83](https://pypi.org/project/holidays/0.83/) with Swiss cantons, German states and national calendars elsewhere. From 2020 the builder uses [OpenHolidays](https://github.com/openpotato/openholidaysapi.data) full-day public records at national or matching regional scope. These sources may handle local observances differently. A public holiday does not guarantee a day off for every worker.

| Country | School data included | Limitations |
| --- | --- | --- |
| Switzerland | 26 cantons from the first reported break of 2016 through 2028 | 2028 is provisional, with Appenzell Innerrhoden through August. For Graubünden only reported breaks count as known from 2020. Jura lacks autumn and Christmas 2018. |
| Germany | 16 states, 2016–28 | General schools in Mecklenburg-Vorpommern. |
| Netherlands | North, central and south, 2016–28 | Spring and autumn often follow advisory dates. Individual schools may extend the May break. |
| France | Mainland zones A, B and C, February 2018 through May 2028 | Excludes Corsica and overseas territories. |
| Italy | 19 regions and the autonomous provinces of Bolzano and Trento, Christmas 2019 through 4 June 2027 | Calendar for primary and secondary schools. No inference from the end of classes alone about summer 2027. |
| Belgium | Three linguistic communities from Christmas 2019 | German-speaking through August 2026, French-speaking through May 2027, Dutch-speaking through 2028. |
| Austria | Nine states, 2020–28, plus known individual breaks from December 2016 | Earlier years lack full regional coverage. |

School records come from [OpenHolidays API and its contributors](https://www.openholidaysapi.org/en/) with the following corrections and additions.

- **Switzerland** uses cantonal tables © EDK/IDES for [2016](https://edudoc.ch/record/111913/files/Ferienliste_2016.pdf), [2017](https://edudoc.ch/record/117933/files/Ferienliste_2017.pdf), [2018](https://edudoc.ch/record/121396/files/Ferienliste_2018.pdf), [2019](https://edudoc.ch/record/126296/files/Schulferien_2019_def.pdf), [2027](https://edudoc.ch/record/240657/files/Schulferien_2027.pdf) and [provisional 2028](https://edudoc.ch/record/245186/files/Schulferien_2028.pdf). See the [EDK index](https://www.edk.ch/de/bildungssystem/kantonale-schulorganisation/Schulferien) for updates. When tables split a canton, a representative general school calendar is used, including German-speaking Bern, French-speaking Valais and historical Chur for Graubünden. Locally variable sports weeks may be absent. OpenHolidays can include overlapping subregional breaks, notably in Valais.
- **Netherlands** uses the Dutch education ministry's published schedules for [2013–16](https://zoek.officielebekendmakingen.nl/stcrt-2012-27185.html), [2016–19](https://zoek.officielebekendmakingen.nl/stcrt-2015-35695.html) and [2019–22](https://zoek.officielebekendmakingen.nl/stcrt-2018-11687.html). The [official 2027 spring break](https://www.rijksoverheid.nl/themas/onderwijs/schoolvakanties/voorjaarsvakantie/voorjaarsvakantie-2027) in the south ends on 21 February. A March end date in the upstream snapshot is corrected.
- **France** uses the [Ministry of Education calendar](https://data.education.gouv.fr/explore/assets/fr-en-calendrier-scolaire/) for 2027–28, using pupils' dates and excluding the return-to-school day. OpenHolidays administrative areas supply the earlier zone assignments.
- **Italy** combines the 2026 end of classes with the [RAI Scuola summary](https://www.raiscuola.rai.it/amp/raiscuola/articoli/2026/09/Calendario-scolastico-20262027-d1729946-b8c5-4c9d-a254-e155c0a1f9d4.html) and [regional table](https://www.clarusonline.it/wp-content/uploads/2026/08/Calendarioscolastico2026_2027.pdf). Regional references include [Lombardy](https://www.regione.lombardia.it/istruzione-formazione-e-lavoro/formazione-professionale/calendario-scolastico-2026-2027) and [Veneto](https://www.regione.veneto.it/article-detail?articleId=14346075), which includes the 29–30 April 2027 bridge days. School closures around national holidays include contiguous non-teaching days. Some local calendars and religious rites differ.

## Regional weights

Each country's weights sum to one. They approximate the share of residents exposed to a calendar. They do not measure the share of Gotthard traffic originating in each region. The builder contains resident counts from [Eurostat, population on 1 January by broad age group, sex and NUTS 3 region](https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_r_pjanaggr3?lang=en&time=2023&unit=NR&age=TOTAL&sex=T), 2023, all ages and sexes. We use this fixed reference population across all years. See [Eurostat's reuse notice](https://ec.europa.eu/eurostat/help/copyright-notice).

Swiss cantons use NUTS 3, German states NUTS 1 and Italian and Austrian units NUTS 2. For the remaining countries the following approximations avoid double counting.

- **France** groups FRK, FRC, FRI into A, FRH, FRB, FRF, FRE, FRD, FRL, FRG into B, and FR1, FRJ into C.
- **Belgium** assigns BE2 to Dutch-speaking schools, BE336 to German-speaking schools, and the rest of BE3 plus Brussels (BE1) to French-speaking schools. Brussels has multiple school systems.
- **Netherlands** assigns NL11, NL12, NL13, NL21, NL23, NL32 to north, NL22, NL31, NL33 to central and NL34, NL41, NL42 to south. Some provinces, particularly Gelderland, span multiple school regions.

## Redistribution

The derived [holiday database](../site/src/data/school-holidays.json) is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/), with attribution to OpenHolidays API and the contributors above. Keep the attribution, license link and access to the derivative data available when publishing the forecast. This license notice applies to the calendar database only.
