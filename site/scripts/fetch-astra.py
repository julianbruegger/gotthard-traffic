"""Cache all ASTRA SASVZ annual and monthly bulletins listed on the German site."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import hashlib
from html import unescape
import json
from pathlib import Path
import re
from threading import local
from urllib.parse import urljoin

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

BASE = "https://www.astra.admin.ch"
INDEX = BASE + "/de/monats-und-jahresergebnisse"
CACHE = Path(__file__).resolve().parents[1] / ".astro/astra"
MONTHS = "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split()
worker = local()


def fetch(url, path, refresh, signature=None):
    if not url.startswith(BASE + "/"):
        raise ValueError(url)
    if not refresh and path.is_file():
        data = path.read_bytes()
    else:
        if not hasattr(worker, "client"):
            worker.client = requests.Session()
            worker.client.mount("https://", HTTPAdapter(max_retries=Retry(
                total=3, backoff_factor=1, status_forcelist=(429, 500, 502, 503, 504))))
        resp = worker.client.get(url, timeout=45)
        resp.raise_for_status()
        data = resp.content
    if signature and not data.startswith(signature):
        raise ValueError(f"Invalid format: {url}")
    if not path.exists() or refresh:
        path.write_bytes(data)
    return data


def catalog(html):
    docs = []
    for label, href in re.findall(r'<a [^>]*aria-label="Download ([^"]+)"[^>]*href="([^"]+)"', html):
        url = urljoin(BASE, unescape(href))
        label = unescape(label).replace('\xa0', ' ')
        title = label.split(". ")[0].strip()
        ext = url.split(".")[-1].lower()
        if ext not in ("pdf", "xls", "xlsx"):
            raise ValueError(f"New file type: {url}")
        when = re.search(r"(\d+)\. (\w+) (\d{4})$", label)
        period = re.search(r"(\w+) (\d{4})", title)
        if not when or not period:
            raise ValueError(label)
        published = date(int(when[3]), MONTHS.index(when[2]) + 1, int(when[1]))
        month, year = period.groups()
        key = year if month == "Jahresergebnisse" else f"{year}-{MONTHS.index(month)+1:02d}"
        docs.append(dict(period=key, published=published.isoformat(), url=url, file=f"{key}.{ext}"))
    if not docs:
        raise ValueError("No ASTRA bulletins found")
    return docs


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--refresh", action="store_true", help="Also redownload unchanged bulletins")
    cli.add_argument("--cached-index", action="store_true", help="Reuse the cached index pages when available")
    cli.add_argument("--catalog-only", action="store_true")
    args = cli.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    manifest = CACHE / "manifest.json"
    previous = {r["file"]: r for r in json.loads(manifest.read_text())} if manifest.exists() else {}

    def get_page(item):
        key, url = item
        return fetch(url, CACHE / f"{key}.html", not args.cached_index).decode()

    main_page = get_page(("index", INDEX))
    docs = catalog(main_page)
    pages = {path[-4:]: BASE + path for path in re.findall(r'href="(/de/(?:jahresergebnisse-)?\d{4})"', main_page)}
    def download(doc):
        magic = {"xls": b"\xd0\xcf\x11\xe0", "xlsx": b"PK", "pdf": b"%PDF"}
        old = previous.get(doc["file"], {})
        refresh = args.refresh or any(old.get(k) != doc[k] for k in ("url", "published"))
        data = fetch(doc["url"], CACHE / doc["file"], refresh, magic[doc["file"].split(".")[-1]])
        doc["sha256"] = hashlib.sha256(data).hexdigest()
        if not refresh and doc["sha256"] != old["sha256"]:
            raise ValueError(f"Cached document changed, use --refresh: {doc['file']}")
        return doc
    with ThreadPoolExecutor(max_workers=3) as pool:
        for page in pool.map(get_page, pages.items()):
            docs.extend(catalog(page))
        docs.sort(key=lambda d: d["period"])
        if len({d["file"] for d in docs}) != len(docs):
            raise ValueError("Duplicate ASTRA period")
        print(len(docs), "bulletins", docs[0]["period"], "through", docs[-1]["period"], flush=True)
        (CACHE / "catalog.json").write_text(json.dumps(docs, indent=2))
        if not args.catalog_only:
            for i, doc in enumerate(pool.map(download, docs)):
                if i % 25 == 0:
                    print(doc["file"], flush=True)
            manifest.write_text(json.dumps(docs, indent=2) + "\n")
            print("All downloads verified.")


if __name__ == "__main__":
    main()
