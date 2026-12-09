"""Download SOFR and the SOFR Averages from the Federal Reserve Bank of New York.

Saves the New York Fed's own records, oldest first and one per line, to
data/sofr/sofr.json (overnight SOFR and its volume) and data/sofr/sofr-averages.json
(the 30-, 90- and 180-day averages and the SOFR Index), and writes data/sofr/manifest.json.
The site reads the New York Fed's API live and uses these copies as a backup.
The whole history is fetched every time so that any revision is picked up.

    python scripts/fetch_sofr.py
"""

import datetime as dt
import json
import pathlib
import sys
import time
import urllib.request

API = "https://markets.newyorkfed.org/api/rates/secured/{kind}/search.json?startDate={start}&endDate={end}"
FIRST_DATE = "2018-04-02"  # first SOFR; the averages begin 2020-03-02
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "sofr"
FILES = {"sofr": "sofr.json", "sofrai": "sofr-averages.json"}
FIELDS = {"sofr": "percentRate", "sofrai": "average180day"}


def fetch(kind: str, attempts: int = 4) -> list[dict]:
    end = (dt.date.today() + dt.timedelta(days=1)).isoformat()
    url = API.format(kind=kind, start=FIRST_DATE, end=end)
    req = urllib.request.Request(url, headers={"User-Agent": "YieldTracker3000"})
    for i in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                recs = json.load(r)["refRates"]
            validate(kind, recs)
            return sorted(recs, key=lambda x: x["effectiveDate"])
        except Exception as e:  # network errors and malformed responses both retry
            if i == attempts - 1:
                raise RuntimeError(f"{kind}: {e} at {url}") from e
            time.sleep(5 * (i + 1))


def validate(kind: str, recs: list[dict]) -> None:
    if len(recs) < 1000:
        raise ValueError(f"only {len(recs)} records")
    for r in recs:
        if not isinstance(r.get(FIELDS[kind]), (int, float)) or len(r.get("effectiveDate", "")) != 10:
            raise ValueError(f"malformed record {r}")
    latest = max(dt.date.fromisoformat(r["effectiveDate"]) for r in recs)
    if (dt.date.today() - latest).days > 10:
        raise ValueError(f"latest record is {latest}, more than 10 days old")


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    for kind, name in FILES.items():
        recs = fetch(kind)
        text = "[\n" + ",\n".join(json.dumps(r, separators=(",", ":")) for r in recs) + "\n]\n"
        (OUT / name).write_text(text, encoding="utf-8", newline="\n")
        print(f"{kind}: {len(recs)} days, {recs[0]['effectiveDate']} to {recs[-1]['effectiveDate']}")
    manifest = {
        "source": "Federal Reserve Bank of New York, SOFR and SOFR Averages",
        "fetched_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
