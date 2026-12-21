# Fuel & Transport

Official **IPT** fuel prices (UNL 95, UNL 98, Diesel, Gas/LPG) and the **fuel-indexed daily
transportation rate**, month by month from October 2026, with every calculation shown.
Vanilla JS front end · Node.js back end · PostgreSQL · Docker · Vercel-ready. One folder.

## The rule

| | |
|---|---|
| Old terms (before Oct 2026) | fixed **450,000 L.L.** / day |
| New terms (from Oct 2026) | **5 L** of UNL 95 per day, indexed to the average official price, kept between **500,000 and 800,000 L.L.** / day |

```
average price / 20 L = (sum of the price tables) ÷ (number of tables)   — each table counts once
price of 1 litre     = average ÷ 20                                 (e.g. 137,328)
daily rate           = 5 × the litre price, rounded to the nearest 1,000 AFTER × 5 (686,640 → 687,000) → kept within 500,000–800,000
transportation       = days worked × daily rate  (× employees)
```

The table already in force on the first day of the period is the first entry; if no new table comes
out, that old price simply stands again. The current month is averaged up to today and keeps updating when IPT publishes a new table;
a future month is an estimate from the latest table. Constants live in `lib/rules.js`.

October 2026 has split: days before 22 Oct at **450,000** + days from 22 Oct at the fuel rate (**500K – 800K**).

Check (full October, 2 → 30 Oct, 8 tables): 22,068,000 ÷ 8 = 2,758,500 → 137,925 per litre → **138,000** → × 5 = **690,000 / day**.

## monthly calculator (side card)

Pick the date the new terms start (chips = every October price change; default = whole month, first table **2 Oct**).
Days before it, from **1 Oct**, stay at **450,000**; days from it use the fuel rate, averaged from that date until today
(rate kept between 500K and 800K). Sundays are excluded and a pay month is capped at 26 days (the extra day comes off the last period); days can be edited.
`GET /api/period?from=2026-10-09`. Example: from 9 Oct → 6 prices → 684,000/day; 7×450,000 + 19×684,000 = 16,146,000 (26 days).

The Fuel Price History table has a **Year** filter and an **Export to Excel** panel beside it (date range → .xlsx).

## Closing-day calculator ("Choose when you close for fuel")

Under the breakdown: pick the month and the payroll closing day. Days up to the closing day use the
official price in force each day; every day after it uses the closing-day price, even if a new table
comes out later. A bar shows the split, and the result is compared with the usual method. `GET /api/closing?month=2026-11&day=24`.

## Run it

**Docker (recommended)**
```bash
docker compose up --build        # → http://localhost:3000
```

**Without Docker** (Node 18+)
```bash
npm install
npm start                        # works without a database too
```
Set `DATABASE_URL` (see `.env.example`) to have new prices saved.

**Tests** `npm test` (add `TEST_DATABASE_URL=postgresql://…` to include the PostgreSQL test)

## Deploy on Vercel

1. Create a free Postgres on **Neon** and copy its connection string.
2. Push this folder to GitHub → *Import* it in Vercel (no build settings needed — `vercel.json` has them).
3. Add the environment variable `DATABASE_URL` = the Neon string → **Deploy**.

Tables are created automatically on first request.

## How prices stay current

- Page loads re-read IPT if the last read is older than 10 minutes. Each table is stored under its own date.
- IPT only shows its latest table, so tables it replaced are recovered from the search feeds of three news
  websites (`lib/backfill.js`). If they disagree, the price most of them give is used.
- Vercel runs `/api/refresh` twice a day, 08:00 and 13:00 UTC, after the morning table is published.
- **A database is required on Vercel** (Storage → Neon → connect → redeploy). Without it, prices read from IPT are
  forgotten whenever the server restarts. `/api/health` must say `"database":"configured"`.
- Built-in history: `lib/history.js` (Jun 29 → Dec 18, 2026) and `lib/history-archive.js` (Jan 2018 → Jun 2026).

## Administrator page

`/administrator`. The password is in **`administrator.config.js`**: edit it, commit, push. Everyone is signed out.
Keep the GitHub repository private, or set `ADMIN_PASSWORD` in Vercel, which is used instead of the file.

- **Update the website now**: reads IPT and the news websites, adds missing tables, saves, and reports each step.
- **Add or correct a price table**: typed prices win over IPT for that date.
- **Maintenance**: visitors see only your message; you can still see the website while signed in.
- **Page layout**: classic, mirrored, one column or compact, and which sections to show.

## Files

```
public/        index.html · style.css · app.js          the website
api/           summary · prices · rate · refresh · health   Vercel functions
lib/           rules (the maths) · ipt (reads IPT) · history · history-archive · db · service · http
server.js      Docker/local server — serves public/ and the same api/ files
db/schema.sql  tables for docker-compose
test/          rule, parser, API and PostgreSQL tests
```

API: `GET /api/summary?month=2026-10&days=26&employees=1` returns everything the page shows.

## Notes
- Petrol/diesel are quoted per 20 L; LPG per 10 kg cylinder.
- Prices are only used to set the rate; they are not meant for the payslip.

## "Get full access" ad & the no-ad link

- **Main link** `https://fuel-transport-lebanon.vercel.app` → the first time a visitor opens it, a 30-second clock
  starts. When it ends, a popup shows Rony's photo, WhatsApp (+961 70 953 864) and LinkedIn. It cannot be closed.
  Refreshes and new tabs use the same clock: after the 30 seconds the ad shows immediately on every load, in every tab.
  Clearing the browser data gives a fresh 30 seconds. Change the delay with `FIRST_DELAY_MS` at the top of
  `public/promo.js` (and bump the `?v=` number on the script tag in `index.html` so browsers fetch the new file).
- **Full-access link** (no ad) → currently `https://fuel-transport-lebanon.vercel.app/fullaccesstopage`.

### Change the full-access link (do this from time to time)

The link lives in **one place only: `vercel.json` → `rewrites`**. It is not written anywhere in the
page's code, so users can't discover it.

```json
"rewrites": [
  { "source": "/fullaccesstopage", "destination": "/index.html" }
]
```

1. Replace `/fullaccesstopage` with the new word, e.g. `/fullaccess`, `/mainentrance`, `/k7-nov26`.
2. Commit & push → Vercel redeploys in ~1 minute.
3. The old link now shows "Not found"; send the new link to paying users.

To keep several links working at once (e.g. a grace week for old users), add more lines:

```json
"rewrites": [
  { "source": "/mainentrance", "destination": "/index.html" },
  { "source": "/fullaccess",   "destination": "/index.html" }
]
```

The Docker/local server reads the same list from `vercel.json`, so nothing else needs changing.
Note: this hides an ad, it is not a password — anyone who is given the link can share it, which is
why rotating it regularly matters.