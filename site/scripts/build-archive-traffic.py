"""Rebuild sourced queue peaks and, optionally, a private historical test set."""

import argparse
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import re

SITE = Path(__file__).resolve().parents[1]
TCS_DIGEST = "f136609a4b79aa013389cf4fc69672baf6cfe9b2d5213d05dd84e8df447075c9"

# Values read from the *historical* legend of the TCS Easter 2024 document.
EASTER = {
    "0.804 0 0.275": date(2016, 3, 27),
    "0.961 0.608 0": date(2017, 4, 16),
    "1 0.922 0": date(2018, 4, 1),
    "0.667 0.784 0": date(2019, 4, 21),
    "0.412 0.627 0.137": date(2022, 4, 17),
    "0 0.353 0.627": date(2023, 4, 9),
}


def tcs_hours(path):
    """Convert verified chart axes to hourly observations for local testing."""
    from pypdf import PdfReader

    if hashlib.sha256(path.read_bytes()).hexdigest() != TCS_DIGEST:
        raise ValueError("Unexpected PDF version. Check axes and legend before use.")
    reader = PdfReader(path)
    if len(reader.pages) != 2 or any(d.weekday() != 6 for d in EASTER.values()):
        raise ValueError("Invalid TCS calendar or pages")
    # Only accept full stroked paths. The PDF also has decorative filled paths.
    chart = re.compile(
        r"([\d. ]+) RG\s+(?:.*\n){0,3}?q 1 0 0 1 [\d.]+ ([\d.]+) cm\s*"
        r"0 0 m\s*((?:[-\d.]+ [-\d.]+ l\s*)+)S"
    )
    days = {}
    # Page, portal, offset from Easter, first local hour, sample count,
    # PDF y-coordinate at 0 km and horizontal span in points.
    for page, portal, offset, start, count, baseline, width in [
        (0, "n", -4, 8, 62, 102.2454, 639.6),
        (1, "s", 0, 10, 71, 102.2833, 641.693),
    ]:
        data = reader.pages[page].get_contents().get_data().decode("latin1")
        seen = set()
        for color, origin, path_data in chart.findall(data):
            points = [(0.0, 0.0)] + [
                (float(x), float(y))
                for x, y in re.findall(r"([-\d.]+) ([-\d.]+) l", path_data)
            ]
            if len(points) == 2:  # Legend marks
                continue
            if len(points) != count or color in seen or color not in EASTER:
                raise ValueError("Unexpected TCS series")
            seen.add(color)
            # Contemporary reports put the 2019 return peak on Monday, this
            # curve puts it on Tuesday. Do not silently re-date observations.
            if portal == "s" and EASTER[color].year == 2019:
                continue
            for i, (x, y) in enumerate(points):
                km = (float(origin) + y - baseline) / 7.68
                if (abs(x - i * width / (count - 1)) > 0.2 or
                        abs(km - round(km)) > 0.03 or not 0 <= round(km) <= 22):
                    raise ValueError(f"Off-grid point at page {page + 1}, {color}, {i}")
                delta, hour = divmod(start + i, 24)
                d = (EASTER[color] + timedelta(days=offset + delta)).isoformat()
                row = days.setdefault(d, {"d": d, "n": None, "s": None})
                row.setdefault(portal + "Hours", [None] * 24)[hour] = round(km)
                row[portal] = max(row[portal] or 0, round(km))
        if seen != EASTER.keys():
            raise ValueError("Missing series")
    # Cross-check point placement with two contemporary traffic tickers.
    if (len(days) != 38 or days["2022-04-15"]["nHours"][13] != 21
            or days["2023-04-10"]["sHours"][18] != 13):
        raise ValueError("Unexpected TCS day or hour alignment")
    return {"days": [days[d] for d in sorted(days)]}


# Manually checked observations from dated public reports. See docs/archive-traffic.md.
# Each row is (local observation date, Göschenen km, Airolo km, source).
REPORTS = [
    ("2008-03-21", 0, None, "https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx"),
    ("2008-04-30", 10, None, "https://www.watson.ch/schweiz/auto/989591869-stau-am-gotthard-so-lange-musste-man-an-auffahrt-jeweils-warten"),
    ("2008-05-01", 9, None, "https://www.watson.ch/schweiz/auto/989591869-stau-am-gotthard-so-lange-musste-man-an-auffahrt-jeweils-warten"),
    ("2008-05-04", None, 9, "https://www.watson.ch/schweiz/auto/989591869-stau-am-gotthard-so-lange-musste-man-an-auffahrt-jeweils-warten"),
    ("2010-04-01", 12, None, "https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx"),
    ("2012-04-05", 10, None, "https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx"),
    ("2013-04-01", None, 10, "https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx"),
    ("2015-04-01", 7, None, "https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx"),
    ("2015-04-03", 14, None, "https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx"),
    ("2015-04-06", None, 7, "https://www.urikon.ch/UR_Verkehr/VE_Ereignisse.aspx"),
    ("2019-04-20", None, 8, "https://www.watson.ch/schweiz/auto/373695641-wieder-freie-fahrt-am-gotthard-oster-stau-aufgeloest"),
    ("2019-04-22", None, 16, "https://www.watson.ch/schweiz/auto/373695641-wieder-freie-fahrt-am-gotthard-oster-stau-aufgeloest"),
    ("2019-04-23", None, 9, "https://www.nau.ch/news/schweiz/stau-eine-stunde-warten-beim-gotthard-65512473"),
    ("2022-07-09", 11, 3, "https://www.nau.ch/news/schweiz/gotthard-strassentunnel-elf-kilometer-stau-66219052"),
    ("2022-07-16", 11, 5, "https://www.nau.ch/news/schweiz/stau-gotthard-autos-standen-uber-13-kilometer-still-66223854"),
    ("2022-07-23", 15, 5, "https://www.srf.ch/news/schweiz/viel-sommerferien-verkehr-langer-stau-vor-dem-gotthard-nordportal"),
    ("2022-08-06", 10, 11, "https://www.blick.ch/schweiz/10-kilometer-stau-auf-beiden-seiten-des-gotthards-reisende-brauchen-geduld/twbms66"),
    ("2022-08-12", 4, 8, "https://www.nau.ch/news/schweiz/am-gotthard-ruckreiseverkehr-aus-ferien-fuhrt-zu-stau-66242048"),
    ("2022-08-13", None, 13, "https://www.nau.ch/news/schweiz/am-gotthard-ruckreiseverkehr-aus-ferien-fuhrt-zu-stau-66242048"),
    ("2023-07-07", 10, None, "https://www.nau.ch/news/schweiz/autokolonne-vor-dem-gotthard-erreicht-erneut-zehn-kilometer-66539649"),
    ("2023-07-08", 10, 2, "https://www.nau.ch/news/schweiz/autokolonne-vor-dem-gotthard-erreicht-erneut-zehn-kilometer-66539649"),
    ("2023-07-15", 15, None, "https://www.blick.ch/video/aktuell/15-kilometer-stau-wegen-sommerferien-vor-gotthard-nordportal/lzhnrdw"),
    ("2023-07-22", 16, None, "https://www.nau.ch/news/schweiz/zehn-kilometer-stau-vor-gotthard-tunnel-66549038"),
    ("2023-07-28", 12, None, "https://www.srf.ch/news/schweiz/ferienverkehr-in-den-sueden-stau-vor-dem-gotthardtunnel-bis-zum-spaeten-abend"),
    ("2023-07-29", 15, None, "https://www.srf.ch/news/schweiz/ferienverkehr-in-den-sueden-stau-vor-dem-gotthardtunnel-bis-zum-spaeten-abend"),
    ("2023-07-30", 13, None, "https://www.srf.ch/news/schweiz/ferienverkehr-in-den-sueden-stau-vor-dem-gotthardtunnel-bis-zum-spaeten-abend"),
    ("2023-08-05", 13, 8, "https://www.srf.ch/news/schweiz/ferienverkehr-bis-zu-13-kilometer-stau-vor-dem-gotthardtunnel"),
    ("2023-08-12", 8, 11, "https://www.srf.ch/news/schweiz/hindernisse-bei-rueckreise-gotthard-geduld-war-auf-der-strasse-und-schiene-gefragt"),
    ("2023-09-30", 14, None, "https://www.nau.ch/news/schweiz/gotthard-neun-kilometer-stau-vor-dem-nordportal-66619096"),
    ("2024-01-02", None, 7, "https://www.blick.ch/schweiz/tessin/zaeher-rueckreiseverkehr-vor-dem-gotthard-richtung-norden/fbc9c2e"),
    ("2024-03-28", 9, None, "https://www.nau.ch/news/schweiz/gotthard-9-kilometer-stau-eineinhalb-stunden-wartezeit-66735075"),
    ("2024-03-29", 13, None, "https://www.srf.ch/news/schweiz/traditioneller-osterverkehr-urner-polizei-staumanagement-am-gotthard-funktioniert"),
    ("2024-03-31", None, 5, "https://www.nau.ch/news/schweiz/ruckreiseverkehr-zieht-an-stau-vor-gotthard-sudportal-66736946"),
    ("2024-04-01", None, 9, "https://www.srf.ch/news/schweiz/osterverkehr-stau-wegen-des-rueckreiseverkehrs-am-gotthard-geht-zurueck"),
    ("2024-04-27", 15, None, "https://www.nau.ch/news/schweiz/reiseverkehr-auch-am-sonntag-kilometerlanger-stau-am-gotthardtunnel-66753561"),
    ("2024-04-28", 16, None, "https://www.nau.ch/news/schweiz/reiseverkehr-auch-am-sonntag-kilometerlanger-stau-am-gotthardtunnel-66753561"),
    ("2024-05-04", 9, 8, "https://luzern.nau.ch/news/schweiz/verkehr-staut-sich-vor-gotthard-in-beide-richtungen-66756957"),
    ("2024-07-06", 14, None, "https://www.nau.ch/news/schweiz/gotthard-tunnel-gesperrt-schon-10-kilometer-stau-66791849"),
    ("2024-07-13", 14, None, "https://www.nau.ch/news/schweiz/gotthard-schon-am-morgen-fruh-12-kilometer-stau-66795605"),
    ("2024-07-19", 11, 5, "https://www.srf.ch/news/schweiz/verkehr-sieben-kilometer-stau-vor-dem-gotthard"),
    ("2024-07-20", 14, None, "https://www.srf.ch/news/schweiz/verkehr-sieben-kilometer-stau-vor-dem-gotthard"),
    ("2024-07-26", 10, 2, "https://www.nau.ch/news/schweiz/gotthard-wieder-13-kilometer-stau-richtung-suden-66802254"),
    ("2024-07-27", 13, 3, "https://www.nau.ch/news/schweiz/gotthard-wieder-13-kilometer-stau-richtung-suden-66802254"),
    ("2024-08-03", 11, 4, "https://www.watson.ch/schweiz/strasse/981147049-stau-vor-dem-gotthard-11-kilometer-am-samstagmorgen"),
    ("2024-09-28", 10, None, "https://www.nau.ch/news/schweiz/gotthard-ferienbeginn-fuhrt-zu-langem-stau-66836329"),
    ("2024-12-27", 10, None, "https://www.nau.ch/news/schweiz/zehn-kilometer-stau-vor-dem-gotthard-nordportal-66885439"),
    ("2025-01-02", None, 8, "https://www.nau.ch/news/schweiz/ruckreisewelle-staut-sich-vor-gotthard-8-kilometer-stau-im-tessin-66888354"),
    ("2025-04-16", 9, None, "https://www.srf.ch/news/schweiz/richtung-sueden-neun-kilometer-stau-vor-dem-gotthard"),
    ("2025-04-17", 11, 6, "https://www.nau.ch/news/schweiz/elf-kilometer-langer-stau-vor-dem-gotthard-nordportal-66967855"),
    ("2025-04-18", 15, None, "https://www.srf.ch/news/schweiz/richtung-sueden-osterverkehr-staulaenge-bis-15-kilometer-vor-dem-gotthardtunnel"),
    ("2025-04-21", 6, 10, "https://www.watson.ch/schweiz/liveticker/865006998-stau-am-gotthard-ueber-ostern-so-lange-sind-die-wartezeiten"),
    ("2025-04-26", 12, 6, "https://www.nau.ch/news/schweiz/kilometerlanger-stau-vor-dem-gotthard-nordportal-66976611"),
    ("2025-04-27", 10, 5, "https://www.nau.ch/news/schweiz/gotthard-erneut-kilometerlanger-stau-vor-beiden-portalen-66977268"),
    ("2025-05-03", 4, 10, "https://www.ticinonews.ch/ticino/il-ponte-del-1-maggio-non-fa-sconti-unora-e-mezza-di-attesa-al-gottardo-411495"),
    ("2025-05-04", 2, 14, "https://www.srf.ch/news/schweiz/bis-140-minuten-wartezeit-stau-am-gotthard-loeste-sich-erst-in-der-nacht-auf-1"),
    ("2025-07-12", 11, None, "https://www.srf.ch/news/schweiz/andrang-nach-sueden-ferienbeginn-sorgt-fuer-stau-vor-dem-gotthard"),
    ("2025-07-13", 10, 3, "https://www.srf.ch/news/schweiz/andrang-nach-sueden-ferienbeginn-sorgt-fuer-stau-vor-dem-gotthard"),
    ("2025-07-18", 10, None, "https://www.nau.ch/news/schweiz/gotthard-am-samstag-staut-es-wieder-in-richtung-norden-67020345"),
    ("2025-07-19", 11, None, "https://www.nau.ch/news/schweiz/gotthard-am-samstag-staut-es-wieder-in-richtung-norden-67020345"),
    ("2025-07-26", 17, None, "https://www.nau.ch/news/schweiz/elf-kilometer-stau-vor-dem-gotthard-nordportal-67022918"),
    ("2025-08-02", 11, 8, "https://www.nau.ch/news/schweiz/am-gotthard-nordportal-bildet-sich-ein-langer-stau-67025652"),
    ("2025-08-09", 3, 11, "https://www.nau.ch/news/schweiz/elf-kilometer-stau-vor-dem-gotthard-sudportal-im-tessin-67028359"),
    ("2025-08-16", None, 8, "https://www.blick.ch/schweiz/sommerferien-sind-vorbei-stau-am-gotthard-richtung-norden/hscbm9r"),
    ("2025-08-30", 13, 3, "https://www.nau.ch/news/schweiz/gotthard-bis-zu-13-kilometer-stau-vor-dem-nordportal-67037604"),
    ("2025-10-03", 5, None, "https://imticker.ch/gotthard-stau-44-minuten-zeitverlust-auf-der-a2/"),
    ("2025-10-05", 3, None, "https://imticker.ch/stau-am-gotthard-3-km-zwischen-amsteg-und-goschenen-ur/"),
    ("2025-10-10", 2, None, "https://imticker.ch/stau-vor-dem-gotthard-20-minuten-verzoegerung-zwischen-wassen-und-goeschenen-ur/"),
    ("2025-10-12", 2, None, "https://imticker.ch/a2-gotthard-2-km-stau-zwischen-wassen-und-goeschenen-ur/"),
    ("2025-12-26", 9, None, "https://imticker.ch/gotthard-stau-vor-weihnachten-ueber-9-kilometer-kolonne-bei-wassen-ur/"),
    ("2025-12-27", 5, None, "https://imticker.ch/gotthard-stau-bei-wassen-ur-kilometerlange-kolonne-vor-dem-tunnel/"),
    ("2025-12-28", 7, None, "https://imticker.ch/a2-gotthard-stau-waechst-jetzt-7-km-bis-goeschenen-ur/"),
    ("2025-12-29", 2, None, "https://imticker.ch/a2-2-km-stau-bei-goeschenen-ur-gotthard-erneut-ueberlastet/"),
    ("2026-01-02", None, 13, "https://www.plattformj.ch/artikel/239164/"),
    ("2026-01-03", None, 15, "https://www.watson.ch/schweiz/strasse/278215871-stau-vor-dem-gotthardtunnel-2-5-stunden-wartezeit"),
    ("2026-04-01", 12, None, "https://www.nau.ch/news/schweiz/ferienverkehr-in-den-suden-verursacht-stau-am-gotthard-67112878"),
    ("2026-04-02", 15, None, "https://www.nau.ch/news/schweiz/3-stunden-und-30-minuten-wartezeit-vor-dem-gotthard-67113692"),
    ("2026-04-03", 21, None, "https://www.nau.ch/news/schweiz/3-stunden-und-30-minuten-wartezeit-vor-dem-gotthard-67113692"),
    ("2026-04-06", 8, 12, "https://www.nau.ch/news/schweiz/stau-am-gotthard-oster-ruckreise-verkehr-aus-dem-suden-beginnt-67113310"),
    ("2026-05-01", 10, None, "https://www.nau.ch/news/schweiz/zehn-kilometer-stau-vor-dem-gotthard-nordportal-zum-1-mai-67124220"),
    ("2026-05-03", None, 10, "https://www.nau.ch/news/schweiz/zehn-kilometer-stau-vor-dem-gotthardtunnel-richtung-norden-67124787"),
]


# Explicit reports of clear roads at both portals. Do not infer zero from gaps.
CHRISTMAS = "https://www.gotthard-traffic.ch/news/gotthard-christmas-new-year-2026-27-traffic-forecast?lan=de"
REPORTED_CLEAR = [
    (f"{year}-12-{day}", 0, 0, CHRISTMAS)
    for year in range(2022, 2026) for day in (24, 25, 31)
]


def reported_peaks():
    days = []
    for d, n, s, source in sorted(REPORTS + REPORTED_CLEAR, key=lambda r: r[0]):
        if date.fromisoformat(d).isoformat() != d or (days and d == days[-1]["d"]):
            raise ValueError(f"Invalid or duplicate date at {d}")
        if not source.startswith("https://") or (n is None and s is None):
            raise ValueError(f"Missing source or observation at {d}")
        for value in (n, s):
            if value is not None and not (type(value) is int and 0 <= value <= 30):
                raise ValueError(f"Invalid observation at {d}")
        row = {"d": d, "n": n, "s": s}
        if "2008-04-30" <= d <= "2008-05-04":
            row["overlap"] = "ascension"
        days.append(row)
    return {"days": days}


def write(path, archive, check):
    if check:
        if not path.exists() or json.loads(path.read_text(encoding="utf-8")) != archive:
            raise SystemExit(f"Missing or outdated archive. Rebuild {path}.")
        print(f"Verified {len(archive['days'])} days in {path}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes((json.dumps(archive, separators=(",", ":")) + "\n").encode())
    print(f"Wrote {len(archive['days'])} days to {path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare with the local JSON without writing")
    parser.add_argument("--private-pdf", type=Path, help="Local TCS 2024 PDF, see docs/archive-traffic.md")
    args = parser.parse_args()
    if args.private_pdf:
        write(SITE / ".astro/traffic/archive-traffic-hourly.json", tcs_hours(args.private_pdf), args.check)
    else:
        write(SITE / "src/data/archive-traffic.json", reported_peaks(), args.check)
