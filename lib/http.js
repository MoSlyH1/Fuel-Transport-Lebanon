/* =====================================================================
   http.js — tiny wrapper so the SAME handler files run on Vercel
   (api/*.js) and inside the Docker server (server.js).
   Uses only plain Node req/res, nothing Vercel- or Express-specific.
   ===================================================================== */
"use strict";

const { isMonth, isIsoDate } = require("./rules");
const { HttpError } = require("./errors");
const site = require("./site-settings");
const auth = require("./auth");

function send(req, res, status, body, headers = {}) {
  const json = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(req.method === "HEAD" ? undefined : json);
}

/**
 * @param {(ctx:{req, res, query:Object}) => Promise<object>} fn
 * @param {{methods?: string[], cache?: string, always?: boolean}} [opts]
 *   always = keep answering during maintenance
 */
function handler(fn, { methods = ["GET", "HEAD"], cache = "public, max-age=0, s-maxage=30", always = false } = {}) {
  return async (req, res) => {
    try {
      if (!methods.includes(req.method)) {
        res.setHeader("Allow", methods.join(", "));
        return send(req, res, 405, { error: "Method not allowed" });
      }
      let cacheControl = cache;
      if (!always) {
        const s = await site.get();
        if (s.maintenance) {
          if (!auth.isAdmin(req)) throw new HttpError(503, s.message, { maintenance: true });
          cacheControl = "no-store";     // the administrator's preview must never be cached for visitors
        }
      }
      const url = new URL(req.url, "http://localhost");
      const data = await fn({ req, res, query: Object.fromEntries(url.searchParams) });
      return send(req, res, 200, data, { "Cache-Control": cacheControl });
    } catch (e) {
      if (e instanceof HttpError) return send(req, res, e.status, { error: e.message, ...e.extra }, { "Cache-Control": "no-store" });
      console.error("[api] error:", e);
      return send(req, res, 500, { error: "Something went wrong. Please try again." });
    }
  };
}

/** The JSON body of a POST (Vercel parses it into req.body; Docker's server gives the raw stream). */
async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) throw new HttpError(415, "Send JSON.");
  let body;
  try {
    body = req.body;
    if (body === undefined) {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 20_000) throw new HttpError(413, "Too much data.");
        chunks.push(c);
      }
      body = Buffer.concat(chunks).toString("utf8");
    }
    if (typeof body === "string" || Buffer.isBuffer(body)) body = JSON.parse(String(body));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "The data could not be read.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "The data could not be read.");
  return body;
}

/** ?month=2026-10&days=26&employees=3 → validated numbers (all optional). */
function parseQuery(q) {
  const out = {};
  if (q.month != null && q.month !== "") {
    if (!isMonth(q.month)) throw new HttpError(400, "month must look like 2026-10");
    out.month = q.month;
  }
  if (q.from != null && q.from !== "") {
    if (!isIsoDate(q.from)) throw new HttpError(400, "from must look like 2026-10-09");
    out.from = q.from;
  }
  if (q.mode != null && q.mode !== "") {
    if (q.mode !== "new") throw new HttpError(400, "mode must be new");
    out.mode = q.mode;
  }
  if (q.days != null && q.days !== "") {
    if (!/^\d{1,2}$/.test(q.days) || Number(q.days) > 31) throw new HttpError(400, "days must be a whole number from 0 to 31");
    out.days = Number(q.days);
  }
  if (q.day != null && q.day !== "") {
    if (!/^\d{1,2}$/.test(q.day) || Number(q.day) < 1 || Number(q.day) > 31) throw new HttpError(400, "day must be a whole number from 1 to 31");
    out.day = Number(q.day);
  }
  if (q.employees != null && q.employees !== "") {
    if (!/^\d{1,5}$/.test(q.employees) || Number(q.employees) < 1) throw new HttpError(400, "employees must be a whole number from 1 to 99999");
    out.employees = Number(q.employees);
  }
  return out;
}

module.exports = { handler, parseQuery, readJson, HttpError };