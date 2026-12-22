"use strict";
// The /administrator page: sign-in, prices, maintenance, layout, full update.
// Runs without a database, and again with one if TEST_DATABASE_URL is set.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawn } = require("node:child_process");
const path = require("node:path");

const PASSWORD = "test-password-1";
const listen = (fn) => new Promise((r) => { const s = http.createServer(fn).listen(0, "127.0.0.1", () => r(s)); });
const urlOf = (s) => `http://127.0.0.1:${s.address().port}/`;

async function start(env) {
  const port = 4200 + Math.floor(Math.random() * 1500);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), ADMIN_PASSWORD: PASSWORD, DATABASE_URL: "", POSTGRES_URL: "", ...env }, stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const post = async (body, cookie = "", headers = {}) => {
    const r = await fetch(`${base}/api/admin`, { method: "POST", headers: { "Content-Type": "application/json", cookie, ...headers }, body: JSON.stringify(body) });
    return { status: r.status, j: await r.json(), cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw: r.headers.get("set-cookie") };
  };
  const get = async (p, cookie = "") => { const r = await fetch(base + p, { headers: { cookie } }); return { status: r.status, cache: r.headers.get("cache-control"), j: await r.json().catch(() => null) }; };
  return { base, post, get, stop: () => new Promise((r) => { child.once("exit", r); child.kill(); }) };
}

const rss = (rows) => `<rss><channel>${rows.map(([d, a, b, c, g]) => `<item><link>https://x</link><pubDate>${d} 07:30:00 +0000</pubDate><content:encoded><![CDATA[بنزين 95 أوكتان: ${a} ليرة. بنزين 98 أوكتان: ${b} ليرة. المازوت: ${c} ليرة. الغاز: ${g} ليرة.]]></content:encoded></item>`).join("")}</channel></rss>`;
const iptPage = `<h3>Weekly Fuel Prices</h3> 29 / 12 / 2026 <p>UNL 95 2,200,000 L.L.</p><p>UNL 98 2,218,000 L.L.</p><p>Diesel 2,000,000 L.L.</p><p>Gas (LPG) 1,600,000 L.L.</p>`;

for (const DB of [null, process.env.TEST_DATABASE_URL || undefined]) {
  test(`administrator ${DB ? "with PostgreSQL" : "without a database"}`, { skip: DB === undefined && "set TEST_DATABASE_URL" }, async () => {
    if (DB) {
      const pg = new (require("pg").Client)({ connectionString: DB });
      await pg.connect(); await pg.query("DROP TABLE IF EXISTS fuel_price_history, fuel_sync, site_settings"); await pg.end();
    }
    const ipt = await listen((q, s) => s.end(iptPage));
    // the 22 and 25 Dec tables came and went without anybody reading IPT
    const feed = await listen((q, s) => s.end(rss([["Fri, 25 Dec 2026", "2,190,000", "2,208,000", "2,005,000", "1,600,000"], ["Tue, 22 Dec 2026", "2,150,000", "2,168,000", "2,010,000", "1,600,000"]])));
    const env = { FUEL_TODAY: "2026-12-30", IPT_URL: urlOf(ipt), BACKFILL_FEEDS: urlOf(feed), DATABASE_URL: DB || "" };
    let s = await start(env);
    try {
      // sign-in
      assert.equal((await fetch(`${s.base}/administrator`)).status, 200);
      assert.equal((await fetch(`${s.base}/administrator.config.js`)).status, 404);
      assert.equal((await s.get("/api/admin")).status, 401);
      for (const action of ["update", "savePrice", "deletePrice", "settings"]) assert.equal((await s.post({ action })).status, 401, action);
      assert.equal((await s.post({ action: "login", password: "wrong" })).status, 401);
      const { status, cookie, raw } = await s.post({ action: "login", password: PASSWORD });
      assert.equal(status, 200);
      assert.match(raw, /HttpOnly; SameSite=Strict/);
      const [exp, sig] = cookie.split("=")[1].split(".");
      assert.equal((await s.get("/api/admin", `fuel_admin=${Number(exp) + 1}.${sig}`)).status, 401);
      assert.equal((await s.post({ action: "settings" }, cookie, { "Content-Type": "text/plain" })).status, 415);
      assert.equal((await s.post({ action: "constructor" }, cookie)).status, 400);

      // full update: IPT's table and the two it had already replaced
      const u = await s.post({ action: "update" }, cookie);
      assert.deepEqual(u.j.report.map((x) => x.ok), [true, true, Boolean(DB)], JSON.stringify(u.j.report));
      assert.deepEqual(u.j.tables.slice(0, 3).map((t) => [t.date, t.unl95]), [["2026-12-29", 2_200_000], ["2026-12-25", 2_190_000], ["2026-12-22", 2_150_000]]);

      // typed table wins over IPT, bad input is refused
      assert.equal((await s.post({ action: "savePrice", date: "2027-01-05", unl95: "2,000,000" }, cookie)).status, 400);
      assert.equal((await s.post({ action: "savePrice", date: "2026-12-29", unl95: "12" }, cookie)).status, 400);
      assert.equal((await s.post({ action: "savePrice", date: "2026-12-29", unl95: "2,201,000" }, cookie)).status, 200);
      await s.post({ action: "update" }, cookie);
      assert.equal((await s.get("/api/prices")).j.fuels[0].price, 2_201_000);

      // every change adds 1 to the version number that pages use to skip the cache
      const r0 = (await s.get("/api/site")).j.rev;
      await s.post({ action: "publish" }, cookie);
      assert.equal((await s.get("/api/site")).j.rev, r0 + 1);
      await s.post({ action: "savePrice", date: "2026-12-29", unl95: "2,202,000" }, cookie);
      assert.equal((await s.get("/api/site")).j.rev, r0 + 2);

      // maintenance
      await s.post({ action: "settings", maintenance: true, message: "Back at 5" }, cookie);
      for (const p of ["summary", "prices", "rate", "period", "closing"]) {
        const r = await s.get(`/api/${p}`);
        assert.deepEqual([r.status, r.j.maintenance, r.j.error, r.cache], [503, true, "Back at 5", "no-store"], p);
      }
      const seen = await s.get("/api/summary", cookie);
      assert.deepEqual([seen.status, seen.cache], [200, "no-store"]);
      assert.equal((await s.get("/api/health")).status, 200);
      assert.equal((await s.get("/api/refresh")).status, 200);

      // layout
      assert.equal((await s.post({ action: "settings", layout: "nope" }, cookie)).status, 400);
      await s.post({ action: "settings", layout: "compact", hidden: ["about", "x"] }, cookie);

      if (DB) { // everything survives a restart, even if IPT and the news sites are down
        await s.stop();
        s = await start({ ...env, IPT_URL: "http://127.0.0.1:1/", BACKFILL_FEEDS: "http://127.0.0.1:1/" });
        const site = (await s.get("/api/site", cookie)).j;
        assert.equal(typeof site.rev, "number");
        assert.deepEqual({ ...site, rev: 0 }, { maintenance: true, message: "Back at 5", layout: "compact", hidden: ["about"], rev: 0, preview: true });
        const a = (await s.get("/api/admin", cookie)).j;
        assert.deepEqual(a.tables.slice(0, 3).map((t) => t.unl95), [2_202_000, 2_190_000, 2_150_000]);
        const d = await s.post({ action: "deletePrice", date: "2026-12-29" }, cookie);
        assert.equal(d.j.tables[0].date, "2026-12-25");
      }
      await s.post({ action: "settings", maintenance: false }, cookie);
      assert.equal((await s.get("/api/summary")).status, 200);

      // a new password signs everybody out
      await s.stop();
      s = await start({ ...env, ADMIN_PASSWORD: "another" });
      assert.equal((await s.get("/api/admin", cookie)).status, 401);
      for (let i = 0; i < 8; i++) await s.post({ action: "login", password: "x" });
      assert.equal((await s.post({ action: "login", password: "another" })).status, 429);
    } finally { await s.stop(); ipt.close(); feed.close(); }
  });
}

test("on Vercel without a database nothing pretends to be saved", async () => {
  const s = await start({ VERCEL: "1", IPT_URL: "http://127.0.0.1:1/", BACKFILL_FEEDS: "http://127.0.0.1:1/" });
  try {
    const { cookie } = await s.post({ action: "login", password: PASSWORD });
    assert.equal((await s.post({ action: "settings", maintenance: true }, cookie)).status, 409);
    assert.equal((await s.post({ action: "savePrice", date: "2026-12-18", unl95: "2,000,000" }, cookie)).status, 409);
    assert.equal((await s.get("/api/summary")).status, 200);
  } finally { await s.stop(); }
});