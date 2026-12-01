/* =====================================================================
   service.js — ties it together: keep prices fresh, build the answers
   ===================================================================== */
"use strict";

const history = require("./history");
const { fetchIpt, SOURCE_NAME, SOURCE_URLS } = require("./ipt");
const { fetchBackfill } = require("./backfill");
const {
  RULE, addMonths, monthLabel, calculateMonth, calculatePeriod, calculateClosing, payslipLine, todayBeirut,
} = require("./rules");

const MAX_AGE_MS = 10 * 60 * 1000;       // normal page loads re-read IPT at most every 10 min
const FORCE_MIN_MS = 60 * 1000;          // the "Update from IPT" button: at most once a minute
const FAIL_BACKOFF_MS = 5 * 60 * 1000;   // don't hammer IPT while it is down
const FORCE_FAIL_BACKOFF_MS = 15 * 1000;
const LIVE_WINDOW_MS = 2 * 60 * 60 * 1000;
const BACKFILL_EVERY_MS = 3 * 60 * 60 * 1000; // news-feed sweep for tables IPT replaced before we read them

const FUELS = [
  { key: "unl95", name: "UNL 95", unit: "per 20 L", litres: 20 },
  { key: "unl98", name: "UNL 98", unit: "per 20 L", litres: 20 },
  { key: "diesel", name: "Diesel", unit: "per 20 L", litres: 20 },
  { key: "lpg", name: "Gas (LPG)", unit: "per 10 kg cylinder", litres: null },
];

let inflight = null;
let failAt = 0;
let lastError = null;
let backfillAt = 0;

/** Fills in any table we don't have from the news feed. Never throws. @returns {Promise<string[]>} dates added */
async function runBackfill() {
  backfillAt = Date.now();
  try {
    const today = todayBeirut();
    const added = [];
    for (const t of await fetchBackfill()) {
      if (t.date > today) continue;
      if (history.fill(t.date, t.prices, `${t.source} (backfill)`)) added.push(t.date);
    }
    for (const d of added) await history.persist(d);
    if (added.length) console.log("[fuel] backfilled missed tables:", added.join(", "));
    return added;
  } catch (e) {
    console.warn("[fuel] backfill failed:", e && e.message ? e.message : e);
    return [];
  }
}

/**
 * Reads IPT if the stored prices are older than the allowed age, and every few
 * hours (or on a forced refresh) sweeps the news feed for tables we missed.
 * Never throws.
 * @returns {Promise<{status: "updated"|"unchanged"|"throttled"|"failed", tableDate?: string, error?: string, backfilled?: string[]}>}
 */
async function refresh({ force = false } = {}) {
  await history.load();
  const now = Date.now();
  if (now - history.getCheckedAt() < (force ? FORCE_MIN_MS : MAX_AGE_MS)) return { status: "throttled" };
  if (now - failAt < (force ? FORCE_FAIL_BACKOFF_MS : FAIL_BACKOFF_MS)) return { status: "failed", error: lastError };
  if (inflight) return inflight;

  inflight = (async () => {
    // both run in parallel; the backfill only fills empty dates, the IPT reading is applied after it
    const sweep = force || now - backfillAt > BACKFILL_EVERY_MS ? runBackfill() : Promise.resolve([]);
    try {
      let parsed;
      try { parsed = await fetchIpt(); } catch (e) {
        const backfilled = await sweep;
        failAt = Date.now();
        lastError = e && e.message ? e.message : "IPT unreachable";
        console.warn("[fuel] IPT read failed:", lastError);
        return backfilled.length
          ? { status: "updated", tableDate: backfilled[0], error: lastError, backfilled }
          : { status: "failed", error: lastError };
      }
      const backfilled = await sweep;
      const today = todayBeirut();
      let date = parsed.date;
      if (!date) { // table without a readable date → "in force today", unless it matches the latest table
        const latest = history.all().filter((t) => t.date <= today).pop();
        date = latest && latest.unl95 === parsed.prices.unl95 ? latest.date : today;
      }
      if (date > today) date = today; // never record into the future
      const { write, changed } = history.record(date, parsed.prices, `${SOURCE_NAME} (live)`);
      if (write) await history.persist(date);
      await history.markChecked(date);
      failAt = 0; lastError = null;
      return { status: changed || backfilled.length ? "updated" : "unchanged", tableDate: date, backfilled };
    } catch (e) {
      failAt = Date.now();
      lastError = e && e.message ? e.message : "IPT unreachable";
      console.warn("[fuel] IPT read failed:", lastError);
      return { status: "failed", error: lastError };
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** The four products, each with its previous price for the ▲▼ change. */
function pricesSnapshot(today) {
  const tables = history.all().filter((t) => t.date <= today);
  const newest = tables[tables.length - 1];
  const checkedAt = history.getCheckedAt();
  const fuels = FUELS.map((f) => {
    const withValue = tables.filter((t) => t[f.key] != null);
    const last = withValue[withValue.length - 1];
    const prev = withValue[withValue.length - 2];
    return {
      key: f.key, name: f.name, unit: f.unit,
      price: last ? last[f.key] : null,
      perLitre: last && f.litres ? last[f.key] / f.litres : null,
      asOf: last ? last.date : null,
      change: last && prev ? last[f.key] - prev[f.key] : null,
    };
  });
  return {
    tableDate: newest ? newest.date : null,
    checkedAt: checkedAt ? new Date(checkedAt).toISOString() : null,
    live: checkedAt > 0 && Date.now() - checkedAt < LIVE_WINDOW_MS,
    source: SOURCE_NAME,
    sourceUrl: SOURCE_URLS[0],
    fuels,
  };
}

/** Month rows for the table / picker: first month on the new terms → the current month (no predictions). */
function monthList(tables, today) {
  const current = today.slice(0, 7);
  const first = RULE.newRuleMonth;
  const last = current < first ? first : current;
  const rows = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) {
    const c = calculateMonth(m, tables, today);
    rows.push({
      month: c.month, label: c.label, status: c.status,
      count: c.count, averagedFrom: c.averagedFrom, averagedTo: c.averagedTo,
      avgQuote20L: c.avgQuote20L, ratePerDay: c.ratePerDay, clamped: c.clamped, mixed: c.mixed, oldRatePerDay: c.oldRatePerDay,   // in monthList rows
    });
  }
  return rows;
}

/** Months the calculator can show: October 2026 → the current month. */
function calcMonths(today) {
  const current = today.slice(0, 7);
  const out = [];
  for (let m = RULE.newRuleMonth; m <= current; m = addMonths(m, 1)) out.push({ month: m, label: monthLabel(m) });
  return out.length ? out : [{ month: RULE.newRuleMonth, label: monthLabel(RULE.newRuleMonth) }];
}

/** The month to show: the one asked for, but never after the current month (future months are not predicted). */
function pickMonth(month, today) {
  const current = today.slice(0, 7);
  const latest = current < RULE.newRuleMonth ? RULE.newRuleMonth : current;
  return !month || month > latest ? latest : month;
}

function ruleInfo() {
  return {
    fuel: RULE.fuel, litresPerDay: RULE.litresPerDay, litresPerQuote: RULE.litresPerQuote,
    minPerDay: RULE.minPerDay, maxPerDay: RULE.maxPerDay, roundTo: RULE.roundTo,
    legacyPerDay: RULE.legacyPerDay, newRuleStart: RULE.newRuleStart, defaultDays: RULE.defaultDays,
  };
}

/** One call = everything the page needs. */
async function summary({ month, days, employees } = {}) {
  await refresh({ force: false });
  const today = todayBeirut();
  const tables = history.all();
  const chosen = pickMonth(month, today);
  const rate = calculateMonth(chosen, tables, today);
  return {
    today,
    generatedAt: new Date().toISOString(),
    rule: ruleInfo(),
    prices: pricesSnapshot(today),
    rate,
    payslip: payslipLine(rate.ratePerDay, days ?? RULE.defaultDays, employees ?? 1),
    months: monthList(tables, today),
    history: tables.filter((t) => t.date <= today).map((t) => ({
      date: t.date, unl95: t.unl95 ?? null, unl98: t.unl98 ?? null, diesel: t.diesel ?? null, lpg: t.lpg ?? null,
    })),
  };
}

async function prices() {
  await refresh({ force: false });
  return pricesSnapshot(todayBeirut());
}

async function rate({ month, days, employees } = {}) {
  await refresh({ force: false });
  const today = todayBeirut();
  const r = calculateMonth(pickMonth(month, today), history.all(), today);
  return { ...r, rule: ruleInfo(), payslip: payslipLine(r.ratePerDay, days ?? RULE.defaultDays, employees ?? 1) };
}

/** The monthly calculator (October 2026 onwards): every call first makes sure the newest IPT table is in. */
async function period({ from, mode, month } = {}) {
  await refresh({ force: false });
  const today = todayBeirut();
  const p = pricesSnapshot(today);
  return {
    today,
    ...calculatePeriod(from, history.all().filter((t) => t.date <= today), today, { newOnly: mode === "new", month }),
    rule: ruleInfo(),
    checkedAt: p.checkedAt, live: p.live, latestTable: p.tableDate,
    months: calcMonths(today),
  };
}

/** The closing-day calculator: the price on the closing day is carried to the end of the month. */
async function closing({ month, day } = {}) {
  await refresh({ force: false });
  const today = todayBeirut();
  const p = pricesSnapshot(today);
  return {
    today,
    ...calculateClosing(month, day ?? 24, history.all().filter((t) => t.date <= today), today),
    rule: ruleInfo(),
    checkedAt: p.checkedAt, live: p.live, latestTable: p.tableDate,
    months: calcMonths(today),
  };
}

/** The "Update from IPT" button and the daily cron. */
async function forceRefresh() {
  const result = await refresh({ force: true });
  const p = pricesSnapshot(todayBeirut());
  return { ...result, tableDate: p.tableDate, checkedAt: p.checkedAt, live: p.live };
}

module.exports = { summary, prices, rate, period, closing, forceRefresh, refresh, FUELS };