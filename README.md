# Yield Tracker 3000

An Employ America site that charts the U.S. Treasury par yield curve for any trading day since January 2, 1990.

**Data:** U.S. Department of the Treasury, [Daily Treasury Par Yield Curve Rates](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve).
See Treasury's [yield curve methodology](https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/treasury-yield-curve-methodology).

## How it works

- `data/treasury/<year>.csv` are Treasury's own CSV files, unmodified, one per year.
  The page reads only these: Treasury's files don't allow cross-origin reads from a browser.
- `.github/workflows/refresh-data.yml` re-downloads the current year every weekday evening
  and commits it if anything changed.
- Since Treasury's December 2026 site rebuild, the files come from
  `daily-treasury-rate-archives/par-yield-curve-rates-<year>.csv`, which only goes back to 2024.
  The 1990–2023 files here were downloaded before the rebuild and don't change.

## Features

- Year and date dropdowns, previous/next trading-day buttons (or the ← → keys), and a Latest button
- Optional comparison with the curve 1 week, 1 month, 1 year or 5 years earlier
- Maturities spaced evenly or drawn to scale
- 10-year yield, 10y–2y and 10y–3m spreads, with inversions flagged
- A table of every maturity, and links to the matching Treasury page and CSV
- Shareable links: the URL records the date, comparison and spacing, e.g. `#date=2008-10-21&compare=1y`

## Run locally

```sh
python -m http.server 8000
# open http://localhost:8000
```

## Refresh the data by hand

```sh
python scripts/fetch_treasury.py            # every year Treasury still serves (2024 on)
python scripts/fetch_treasury.py --recent   # just the current year
```

## Brand

Colors and type follow the Employ America Brand Guidelines 2025 (the same tokens as the 50 States of Electricity site).
The two curve colors are brand Blue and Orange, adjusted in lightness to pass color-vision and contrast checks in light and dark mode.
