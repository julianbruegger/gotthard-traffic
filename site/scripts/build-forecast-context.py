"""Offline covariates for the one-day-ahead challenger. Requires requests.
No local data is sent to either provider, only coordinates and the date interval.
"""
import json
from pathlib import Path
import re
import requests

ROOT = Path(__file__).resolve().parent
obs = json.loads((ROOT.parent / "src/data/observed-days.json").read_text())["days"]
passes = "https://www.alpen-paesse.ch/de/alpenpaesse/gotthardpass"
weather = "https://previous-runs-api.open-meteo.com/v1/forecast"
response = requests.get(passes, timeout=30)
response.raise_for_status()
rows = re.findall(r"<tr.*?</tr>", response.text, re.S)
years = re.findall(r"\b(?:19|20)\d\d\b", rows[0])
if "Gotthardpass" not in rows[1] or len(years) < 20:
    raise ValueError("Unexpected pass table")
seasons = {}
for year, cell in zip(years, re.findall(r"<td.*?</td>", rows[1], re.S), strict=True):
    dates = re.findall(r"(\d\d)\.(\d\d)\.", cell)
    if len(dates) == 2:
        seasons[year] = [m + "-" + d for d, m in dates]

# Each value was predicted 48h before the valid hour, so even the last
# afternoon sample predates the start of the forecast date by >24h.
fields = ["temperature_2m_previous_day2", "precipitation_previous_day2"]
daily = {}
for lat, lon, side in [(46.66, 8.59, "n"), (46.53, 8.61, "s")]:
    response = requests.get(weather, timeout=90, params={
        "latitude": lat, "longitude": lon, "hourly": ",".join(fields),
        "start_date": obs[0]["d"], "end_date": obs[-1]["d"], "timezone": "Europe/Zurich",
    })
    response.raise_for_status()
    h = response.json()["hourly"]
    grouped = {}
    for t, temp, rain in zip(h["time"], h[fields[0]], h[fields[1]], strict=True):
        if 7 <= int(t[11:13]) < 19 and temp is not None and rain is not None:
            grouped.setdefault(t[:10], []).append((temp, rain))
    for day, values in grouped.items():
        if len(values) == 12:
            daily.setdefault(day, {})[side] = [
                round(sum(v[0] for v in values) / 12, 1), round(sum(v[1] for v in values), 1)]
days = {d: row for d, row in daily.items() if len(row) == 2}
if len(days) < 28:
    raise ValueError("Insufficient archived forecasts")
out = ROOT / "forecast-context.json"
out.write_text(json.dumps({
    "attribution": "Open-Meteo (CC BY 4.0), 48h lead, mean temperature C and total precipitation mm 07–18 Swiss time",
    "weatherSource": weather, "passSource": passes, "seasons": seasons, "days": days,
}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"Saved {len(days)} weather days and {len(seasons)} pass seasons")
