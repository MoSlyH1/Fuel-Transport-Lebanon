/* =====================================================================
   backfill.js — catches price tables that IPT replaced before we read them
   =====================================================================
   IPT only ever shows the LATEST table. If no read succeeds between two
   tables (IPT down, a cold server, a missed cron), the older one is gone
   from IPT for good — that is how 13/17/20 Nov and 27 Nov were lost.

   Lebanese news sites publish every ministry table the morning it comes
   out. Beirut24's search feed (RSS) lists them newest first, e.g.
       pubDate  Fri, 27 Nov 2026 07:44:35 +0000
       بنزين 95 أوكتان: 2,158,000 ليرة.
       بنزين 98 أوكتان: 2,176,000 ليرة.
       المازوت: 2,295,000 ليرة.
       الغاز: 1,625,000 ليرة.
   The day it was published (Beirut time) is the day the table took effect.

   These rows only FILL dates we don't have — they never overwrite an IPT
   reading or a seed row, and a live IPT read of the same date replaces them.

   BACKFILL_FEEDS (optional, comma-separated) overrides the feed list.
   ===================================================================== */
"use strict";

const FEEDS = process.env.BACKFILL_FEEDS
  ? process.env.BACKFILL_FEEDS.split(",").map((s) => s.trim()).filter(Boolean)
  : ["https://www.beirut24.org/?s=%D8%A7%D9%84%D9%85%D8%AD%D8%B1%D9%88%D9%82%D8%A7%D8%AA&orderby=date&order=DESC&feed=rss2"];
const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 5000;

// "label : number". The colon is required, so prose such as
// "ارتفع سعر قارورة الغاز 51,000 ليرة" (a change, not a price) is not read.
const NUM = "([0-9][0-9.,،٬]{3,12}[0-9])";
const LABEL = {
  unl95: "(?:ال)?بنزين\\s*(?:عيار\\s*)?95\\s*[اأإآ]?وكتان",
  unl98: "(?:ال)?بنزين\\s*(?:عيار\\s*)?98\\s*[اأإآ]?وكتان",
  diesel: "(?:ال)?(?:مازوت|ديزل)(?:\\s*\\([^)]{0,20}\\))?",
  lpg: "(?:ال)?غاز",
};
const RE = Object.fromEntries(Object.entries(LABEL).map(([k, l]) => [k, new RegExp(`${l}\\s*[:：]\\s*${NUM}`, "u")]));

const toNumber = (s) => Number(String(s).replace(/[^\d]/g, ""));
const okQuote = (n) => Number.isFinite(n) && n >= 200_000 && n <= 50_000_000;

function textOf(xmlFragment) {
  return String(xmlFragment)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))   // Arabic-Indic digits
    .replace(/[‎‏‪-‮]/g, "")                   // direction marks
    .replace(/\s+/g, " ");
}

const beirutDay = (d) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Beirut", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};

/** Reads one article's text → prices, or null if it isn't a full, sane price table. */
function readTable(text) {
  const prices = {};
  for (const [k, re] of Object.entries(RE)) {
    const m = text.match(re);
    if (m) prices[k] = toNumber(m[1]);
  }
  if (!okQuote(prices.unl95) || !okQuote(prices.unl98)) return null;
  const gap = prices.unl98 - prices.unl95;           // 98 is always a little dearer (≈18,000)
  if (gap < 0 || gap > 100_000) return null;
  if (!okQuote(prices.diesel)) delete prices.diesel;
  if (!okQuote(prices.lpg)) delete prices.lpg;
  return prices;
}

/** RSS XML → [{date, prices, link}], one per date (newest article wins), newest first. */
function parseFeed(xml) {
  const out = new Map();
  for (const item of String(xml).match(/<item\b[\s\S]*?<\/item>/gi) || []) {
    const pub = (item.match(/<pubDate>([^<]+)<\/pubDate>/i) || [])[1];
    const when = pub ? new Date(pub.trim()) : null;
    if (!when || Number.isNaN(when.getTime())) continue;
    const content = (item.match(/<content:encoded>([\s\S]*?)<\/content:encoded>/i) || [])[1] || "";
    const desc = (item.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || "";
    const prices = readTable(textOf(content)) || readTable(textOf(desc));
    if (!prices) continue;
    const date = beirutDay(when);
    if (!out.has(date)) out.set(date, { date, prices, link: textOf((item.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || "").trim() });
  }
  return [...out.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

async function fetchFeed(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "follow",
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; FuelTransportCalculator/1.0)",
      Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
    },
  });
  if (!res.ok) throw new Error(`feed responded ${res.status}`);
  const xml = await res.text();
  if (xml.length > MAX_BYTES) throw new Error("feed unexpectedly large");
  return xml;
}

/** Every table found in the feeds: [{date, prices, source}]. Throws only if every feed failed. */
async function fetchBackfill() {
  const found = [];
  let ok = 0, lastErr;
  await Promise.all(FEEDS.map(async (url) => {
    try {
      const host = new URL(url).hostname.replace(/^www\./, "");
      for (const t of parseFeed(await fetchFeed(url))) found.push({ ...t, source: host });
      ok++;
    } catch (e) { lastErr = e; }
  }));
  if (!ok && lastErr) throw lastErr;
  return found;
}

module.exports = { fetchBackfill, parseFeed, readTable, FEEDS };