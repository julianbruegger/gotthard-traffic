"""Extract Gotthard station 150, both directions, from the cached ASTRA bulletins."""
import argparse
import calendar
from datetime import date
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".astro/astra"
OUTPUT = ROOT / "scripts/astra-counts.json"
GROUPS = ["all", "weekdays", "tueThu", "saturdays", "sundays"]
MONTHS = "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split()


def numeric(value):
    value = str(value).replace("'", "").strip()
    if value in ("", "-", "--", "None"):
        return None
    v = float(value)
    if v < 0 or v > 100000:
        raise ValueError(value)
    return int(v) if v.is_integer() else round(v, 3)


def tunnel(rows):
    for i, row in enumerate(rows):
        if str(row[0]).split('.')[0] == '150' and "GOTTHARDTUNNEL" in str(row[1]).upper().replace(" ", ""):
            return i
    raise ValueError("Missing station 150")


def annual_book(book):
    # Column widths, empty columns and bilingual labels changed over time.
    out = {}
    for ix, fields in [(0 if len(book.sheet_names) == 1 else 1, GROUPS),
                       (2, ["all", "DTV SV", "DTV SGF", "weekdays", "DWV SV", "DWV SGF"])]:
        if ix >= len(book.sheet_names):
            continue
        rows = book.get_sheet_by_index(ix).to_python()
        first = tunnel(rows)
        header = next(r for r in rows[:15] if "Januar" in str(r) or "JAN" in str(r))
        columns = [j for j, v in enumerate(header) if str(v).strip().lower()[:3] in {m[:3].lower() for m in MONTHS}]
        if len(columns) != 12:
            raise ValueError(header)
        for k, field in enumerate(fields):
            row = rows[first + k]
            values = [numeric(row[c]) for c in columns + [len(row)-1]]
            if field not in out:
                out[field] = values
    return out


def unit_date(value, period):
    if isinstance(value, date):
        # The February 2011 heading says 2010. All four day numbers
        # match Sundays in February 2011 and Saturdays in 2010.
        if period == "2011-02" and value.year == 2010 and value.month == 2:
            return value.replace(year=2011).isoformat()
        return value.isoformat()[:10]
    text = str(value).strip()
    match = re.fullmatch(r"(\d{1,2})\.(\d{1,2})\.+(\d{2,4})", text)
    if match:
        return date(int(match[3][-2:]) + 2000, int(match[2]), int(match[1])).isoformat()
    raise ValueError(f"Unrecognized date {text} in {period}")


def event(period, values):
    # Source day and local hour labels are retained without inferring a
    # minute, vehicle direction, wait or queue length.
    amount, day, *hour = values
    day = int(float(str(day).split("/")[-1]))
    d = f"{period}-{day:02d}"
    date.fromisoformat(d)
    return [d, int(float(amount))] + [int(float(h)) for h in hour]


def monthly_book(book, period):
    if period == "2020-06":
        notes = book.get_sheet_by_index(0).to_python()
        if "Keine brauchbaren" in str(notes[tunnel(notes)]):
            return {"unavailable": "ASTRA flagged the station as unusable for this month"}
    out = {}
    for ix, section in [(1, "Monatsmittel"), (2, "Feiertag"), (3, "Stundenverkehr")]:
        if section not in book.sheet_names[ix]:
            raise ValueError(book.sheet_names)
        rows = book.get_sheet_by_index(ix).to_python()
        row = rows[tunnel(rows)]
        if ix == 2:
            header = max(rows[:12], key=lambda r: sum(isinstance(v, date) for v in r))
            out["special"] = {unit_date(header[j], period): numeric(v) for j, v in enumerate(row)
                              if j >= 2 and isinstance(v, (float, int)) and header[j] != ""}
            continue
        # Older reports have hidden counters between groups. Select each
        # measured magnitude, followed by the associated day and hour.
        positions = [j for j, v in enumerate(row) if j > 1 and isinstance(v, (float, int)) and v >= 250]
        if ix == 3 and len(positions) == 4 and row[positions[0]] == row[positions[1]]:
            positions.pop(0)
        if len(positions) != (7 if ix == 1 else 3):
            raise ValueError(row)
        if ix == 1:
            out["mean"] = dict(zip(["tueThu", "weekdays", "saturdays", "sundays", "all"],
                                   [numeric(row[j]) for j in positions[:5]], strict=True))
        size = 2 if ix == 1 else 3
        out["peakDay" if ix == 1 else "peakHour"] = [
            event(period, [x for x in row[j:] if x != ""][:size])
            for j in positions[-(2 if ix == 1 else 3):]]
    return out


def pdf_report(path):
    import pypdfium2 as pdf
    period = path.stem
    out = {}
    with pdf.PdfDocument(path) as doc:
        for page in doc:
            line = " ".join(page.get_textpage().get_text_bounded().split())
            tag = "150 GOTTHARDTUNNEL "
            if tag not in line:
                continue
            station = line.split(tag)[1]
            if len(period) == 4:
                if not station.startswith("MO-SO"):
                    continue
                cells = station.split()
                for i, label in enumerate(["MO-SO", "MO-FR", "DI-DO", "SA", "SO"]):
                    start = cells.index(label) + 1
                    out[GROUPS[i]] = [numeric(v) for v in cells[start:start+13]]
                break
            data, peaks = station.split("I ", 1)[1].split(" I ", 1)
            if "MA-1" in line:
                out["mean"] = dict(zip(["tueThu", "weekdays", "saturdays", "sundays", "all"],
                                       map(numeric, data.split()), strict=True))
                values = peaks.split()
                out["peakDay"] = [event(period, values[j:j+2]) for j in [0, 2]]
            elif "MA-2" in line:
                labels = re.search(r"I ([\d ]+) I MO-FR,LU-VE", line)[1]
                out["special"] = {f"{period}-{int(day):02d}": numeric(v)
                                  for day, v in zip(labels.split(), data.split(), strict=True)}
                values = peaks.split()
                out["peakHour"] = [event(period, values[j:j+3]) for j in [0, 3, 6]]
    return out


def extract(doc):
    path = CACHE / doc["file"]
    if hashlib.sha256(path.read_bytes()).hexdigest() != doc["sha256"]:
        raise ValueError(f"Source changed: {path}")
    if path.suffix == ".pdf":
        row = pdf_report(path)
    else:
        from python_calamine import CalamineWorkbook
        with CalamineWorkbook.from_path(str(path)) as wb:
            row = annual_book(wb) if len(path.stem) == 4 else monthly_book(wb, path.stem)
    return {**doc, **row}


def validate(data):
    keys = set()
    monthly = {}
    annual = {}
    for r in data:
        key = r["period"]
        if r["file"] in keys or Path(r["file"]).stem != key:
            raise ValueError(r["file"])
        if not r["url"].startswith("https://www.astra.admin.ch/") or not re.fullmatch("[0-9a-f]{64}", r["sha256"]):
            raise ValueError(f"Missing provenance for {key}")
        keys.add(r["file"])
        date.fromisoformat(r["published"])
        if len(key) == 4:
            if any(len(r[k]) != 13 or not all(0 < x <= 100000 for x in r[k]) for k in GROUPS):
                raise ValueError(key)
            annual[key] = r
            continue
        if r.get("unavailable"):
            continue
        if key in monthly:
            raise ValueError(f"Duplicate monthly measurements for {key}")
        monthly[key] = r
        year, month = map(int, key.split("-"))
        days = calendar.monthrange(year, month)[1]
        sundays = {f"{key}-{d:02d}" for d in range(1, days + 1) if date(year, month, d).weekday() == 6}
        if not sundays <= r["special"].keys() or set(r["mean"]) != set(GROUPS):
            raise ValueError((key, r["special"]))
        for d, count in r["special"].items():
            if date.fromisoformat(d).isoformat()[:7] != key or not 0 <= count <= 100000:
                raise ValueError((key, d))
        if not all(0 < x <= 100000 for x in r["mean"].values()):
            raise ValueError(f"Invalid average for {key}")
        if abs(sum(r["special"].values()) / len(r["special"]) - r["mean"]["sundays"]) > 1:
            raise ValueError(f"Sunday/holiday mean disagrees with dated values in {key}")
        for kind, groups in (("peakDay", 2), ("peakHour", 3)):
            if len(r[kind]) != groups:
                raise ValueError(key)
            for j, (d, count, *hour) in enumerate(r[kind]):
                if not d.startswith(key) or count < 0 or len(hour) != (kind == "peakHour") or hour and not 0 <= hour[0] <= 24:
                    raise ValueError((key, d, count, hour))
                dow = date.fromisoformat(d).weekday()
                if (j == 0 and dow >= 5) or (j == 1 and dow != 5) or (j == 2 and d not in r["special"]):
                    raise ValueError((key, d))
    for key, row in monthly.items():
        year, month = key.split("-")
        # The 2005 annual revision differs by up to three vehicles.
        if year in annual and any(abs(row["mean"][g] - annual[year][g][int(month)-1]) > 3 for g in GROUPS):
            raise ValueError(f"Monthly and annual tables disagree for {key}")
    expected = {f"{year}-{month:02d}" for year in range(2002, 2027)
                for month in range(1, 7 if year == 2026 else 13)}
    gaps = {"2017-08", "2018-08", "2020-06"}
    years = {str(y) for y in range(2002, 2026)} - {"2018"}
    if expected - gaps - monthly.keys() or years - annual.keys() or len(keys) < 316:
        raise ValueError("Unexpected loss of historical bulletins")
    months = set(monthly) | {f"{y}-{m:02d}" for y in annual for m in range(1, 13)}
    print(len(months), "distinct months including annual summaries")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the imported snapshot offline")
    args = parser.parse_args()
    if args.check:
        records = json.loads(OUTPUT.read_text(encoding="utf8"))
    else:
        records = [extract(r) for r in json.loads((CACHE / "manifest.json").read_text())]
    validate(records)
    if not args.check:
        OUTPUT.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":"))
                           for r in records) + "\n]\n", encoding="utf8", newline="\n")
    print(len(records), "validated files and", sum(len(r.get("special", {})) for r in records), "dated counts")


if __name__ == "__main__":
    main()
