"use strict";
const { handler, readJson, HttpError } = require("../lib/http");
const auth = require("../lib/auth");
const site = require("../lib/site-settings");
const service = require("../lib/service");

// The /administrator page.
//   GET  /api/admin                        → everything the page shows (signed in only)
//   POST /api/admin { action, … }          → login · logout · update · savePrice · deletePrice · settings
// Only JSON is accepted and the cookie is SameSite=Strict, so other websites cannot send these.
const state = async () => ({ settings: await site.get(), ...(await service.adminState()) });

const ACTIONS = {
  update: async () => { const report = await service.fullUpdate(); await site.bump(); return { report }; },
  savePrice: async (b) => { const saved = await service.savePrice(b); await site.bump(); return { saved }; },
  deletePrice: async (b) => { const deleted = await service.deletePrice(b.date); await site.bump(); return { deleted }; },
  publish: async () => { await site.save({}); return {}; },   // "show everyone now"
  settings: async (b) => {
    await site.save({ maintenance: b.maintenance, message: b.message, layout: b.layout, hidden: b.hidden });
    return {};
  },
};

module.exports = handler(async ({ req, res }) => {
  if (req.method !== "POST") { auth.requireAdmin(req); return state(); }
  const body = await readJson(req);
  if (body.action === "login") { await auth.login(req, res, body.password); return state(); }
  if (body.action === "logout") { auth.logout(req, res); return { ok: true }; }
  auth.requireAdmin(req);
  if (!Object.hasOwn(ACTIONS, body.action)) throw new HttpError(400, "Unknown action.");
  const result = await ACTIONS[body.action](body);
  return { ...result, ...(await state()) };
}, { methods: ["GET", "POST"], cache: "no-store", always: true });