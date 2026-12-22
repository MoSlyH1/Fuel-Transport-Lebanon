/* =====================================================================
   site-settings.js — maintenance mode and page layout, changed on /administrator
   Saved in PostgreSQL (site_settings). Without a database the DEFAULTS in
   administrator.config.js are used.
   ===================================================================== */
"use strict";

const db = require("./db");
const config = require("../administrator.config");
const { HttpError } = require("./errors");

const LAYOUTS = ["classic", "mirrored", "single", "compact"];
const SECTIONS = ["closing", "trend", "updates", "actions", "average", "history", "about"];
const TTL_MS = 5_000;           // a change reaches every server within 5 seconds
const MAX_MESSAGE = 300;

function clean(s, base) {
  const out = { ...base };
  if (typeof s.maintenance === "boolean") out.maintenance = s.maintenance;
  if (typeof s.message === "string" && s.message.trim()) out.message = s.message.trim().slice(0, MAX_MESSAGE);
  if (LAYOUTS.includes(s.layout)) out.layout = s.layout;
  if (Array.isArray(s.hidden)) out.hidden = SECTIONS.filter((k) => s.hidden.includes(k));
  if (Number.isSafeInteger(s.rev) && s.rev >= 0) out.rev = s.rev;
  return out;
}

const DEFAULTS = clean(config.DEFAULTS || {}, {
  maintenance: false, message: "We are updating the website. Please come back in a few minutes.", layout: "classic", hidden: [], rev: 0,
});

let current = DEFAULTS;
let loadedAt = 0;

async function read() {
  await db.ensureSchema();
  const r = await db.query("SELECT value FROM site_settings WHERE key = 'site'");
  return clean(r.rows[0] ? r.rows[0].value : {}, DEFAULTS);
}

/** Never throws: if the database is down, the last known settings are used. */
async function get() {
  if (!db.enabled() || Date.now() - loadedAt < TTL_MS) return current;
  try { current = await read(); } catch (e) { console.warn("[site] settings not read:", e.message); }
  loadedAt = Date.now();
  return current;
}

/** Changes only the fields that are given. */
async function save(patch) {
  db.requireStorage();
  if (patch.layout !== undefined && !LAYOUTS.includes(patch.layout)) throw new HttpError(400, "Unknown layout.");
  if (!db.enabled()) { current = { ...clean(patch, current), rev: current.rev + 1 }; return current; }   // local run, memory only
  try {
    const base = await read();
    const next = { ...clean(patch, base), rev: base.rev + 1 };
    await db.query(
      `INSERT INTO site_settings (key, value, updated_at) VALUES ('site', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(next)]);
    current = next; loadedAt = Date.now();
    return current;
  } catch (e) {
    console.error("[site] settings not saved:", e.message);
    throw new HttpError(503, "The database did not answer, so nothing was changed. Try again.");
  }
}

/**
 * "Something changed": adds 1 to the version number. Pages ask for their data with that number
 * (?r=…), so the next request skips Vercel's 30-second cache, and open pages notice it and reload.
 */
async function bump() {
  try { await save({}); } catch (e) { console.warn("[site] version not changed:", e.message); }
}

module.exports = { get, save, bump, LAYOUTS, SECTIONS };