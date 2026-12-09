# Yield Tracker 3000

An Employ America site that charts the U.S. Treasury par yield curve for any trading day since January 2, 1990,
and SOFR with its 30-, 90- and 180-day averages since February 28, 2020. A switch in the top bar picks the curve.

**Data:**
- U.S. Department of the Treasury, [Daily Treasury Par Yield Curve Rates](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve).
  See Treasury's [yield curve methodology](https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/treasury-yield-curve-methodology).
- Federal Reserve Bank of New York, [SOFR](https://www.newyorkfed.org/markets/reference-rates/sofr)
  and [SOFR Averages](https://www.newyorkfed.org/markets/reference-rates/sofr-averages-and-index).

## How it works

### Treasury

- `data/treasury/<year>.csv` are Treasury's own CSV files, unmodified, one per year.
  The page reads only these: Treasury's files don't allow cross-origin reads from a browser.
- `.github/workflows/refresh-data.yml` re-downloads the current year every weekday evening
  and commits it if anything changed.
- Since Treasury's December 2026 site rebuild, the files come from
  `daily-treasury-rate-archives/par-yield-curve-rates-<year>.csv`, which only goes back to 2024.
  The 1990–2023 files here were downloaded before the rebuild and don't change.

### SOFR

- `data/sofr/sofr.json` (overnight SOFR and volume) and `data/sofr/sofr-averages.json` (the averages and SOFR Index)
  are the New York Fed's API records, oldest first, one per line. The same workflow re-downloads the full history each evening.
- The page loads those and, at the same time, the last 60 days live from the New York Fed's API, which allows
  cross-origin reads. If the API doesn't answer, the saved copy is shown and the status line says so.
- SOFR for a business day is published about 8 a.m. ET the next business day, along with averages that compound SOFR
  through that day. The page shows each SOFR date with the averages published alongside it.
- The averages are backward-looking (what SOFR has averaged over the past 30, 90 or 180 days), not a forward curve.
  Forward-looking term SOFR and SOFR swap rates are licensed data (CME, ICE) and aren't used.
- SOFR itself starts in April 2018, but the averages only begin in March 2020, so the SOFR view starts then.

## Features

- Treasury | SOFR switch in the top bar
- Year and date dropdowns, previous/next trading-day buttons (or the ← → keys), and a Latest button
- Optional comparison with the curve 1 week, 1 month, 1 year or 5 years earlier
- Maturities spaced evenly or drawn to scale
- 10-year yield, 10y–2y and 10y–3m spreads, with inversions flagged
- A table of every maturity, and links to the matching Treasury page and CSV
- Shareable links: the URL records the date, comparison and spacing, e.g. `#date=2008-10-21&compare=1y` or `#curve=sofr&date=2022-06-15`

## Run locally

```sh
python -m http.server 8000
# open http://localhost:8000
```

## Refresh the data by hand

```sh
python scripts/fetch_treasury.py            # every year Treasury still serves (2024 on)
python scripts/fetch_treasury.py --recent   # just the current year
python scripts/fetch_sofr.py                # SOFR and the SOFR averages, full history
```

## Brand

Colors and type follow the Employ America Brand Guidelines 2025 (the same tokens as the 50 States of Electricity site).
The two curve colors are brand Blue and Orange, adjusted in lightness to pass color-vision and contrast checks in light and dark mode.
