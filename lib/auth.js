/* =====================================================================
   auth.js — sign-in for /administrator
   The password lives in administrator.config.js. After a correct sign-in
   the browser gets a signed, HttpOnly cookie. The signing key is derived
   from the password, so changing the password signs everybody out.
   ===================================================================== */
"use strict";

const crypto = require("node:crypto");
const config = require("../administrator.config");
const { HttpError } = require("./errors");

const COOKIE = "fuel_admin";
const SESSION_MS = Math.max(1, Number(config.SESSION_HOURS) || 8) * 3_600_000;
const MAX_TRIES = 8;                    // wrong passwords per address …
const LOCK_MS = 15 * 60_000;            // … before a 15-minute wait

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

let key = null;
const signingKey = () => (key ??= crypto.scryptSync(String(config.PASSWORD), "transport-lebanon-admin", 32));
const sign = (text) => crypto.createHmac("sha256", signingKey()).update(text).digest("base64url");

function readCookie(req) {
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return "";
}

function isAdmin(req) {
  if (!config.PASSWORD) return false;
  const [expires, signature] = readCookie(req).split(".");
  if (!/^\d+$/.test(expires || "") || !signature) return false;
  return Number(expires) > Date.now() && same(signature, sign(expires));
}

function requireAdmin(req) {
  if (!isAdmin(req)) throw new HttpError(401, "Please sign in.");
}

function cookie(req, value, maxAge) {
  const https = Boolean(process.env.VERCEL) || req.headers["x-forwarded-proto"] === "https";
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${https ? "; Secure" : ""}`;
}

/* ---------------- wrong-password limit (per server instance) ---------------- */
const tries = new Map(); // address → { count, until }
function address(req) {
  // Vercel sets this header itself; elsewhere a visitor could fake it, so use the connection
  if (process.env.VERCEL) return String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "?").split(",")[0].trim();
  return (req.socket && req.socket.remoteAddress) || "?";
}

async function login(req, res, password) {
  if (!config.PASSWORD) throw new HttpError(500, "No password is set in administrator.config.js.");
  const who = address(req);
  const now = Date.now();
  if (tries.size > 5000) tries.clear();
  const t = tries.get(who);
  if (t && t.until > now && t.count >= MAX_TRIES) {
    throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil((t.until - now) / 60_000)} minutes.`);
  }
  if (typeof password !== "string" || !same(password, config.PASSWORD)) {
    tries.set(who, { count: t && t.until > now ? t.count + 1 : 1, until: now + LOCK_MS });
    await new Promise((r) => setTimeout(r, 500));
    throw new HttpError(401, "Wrong password.");
  }
  tries.delete(who);
  const expires = String(now + SESSION_MS);
  res.setHeader("Set-Cookie", cookie(req, `${expires}.${sign(expires)}`, Math.floor(SESSION_MS / 1000)));
}

function logout(req, res) {
  res.setHeader("Set-Cookie", cookie(req, "", 0));
}

module.exports = { isAdmin, requireAdmin, login, logout };