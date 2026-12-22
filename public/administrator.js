/* administrator.js — the /administrator page. Everything goes through /api/admin. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const money = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));
  const day = (iso) => (iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "—");
  const FIELDS = { unl95: "pUnl95", unl98: "pUnl98", diesel: "pDiesel", lpg: "pLpg" };
  let state = null;

  /* ---------- server ---------- */
  async function call(body) {
    let res;
    try {
      res = await fetch("/api/admin", body
        ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : { cache: "no-store" });
    } catch { throw new Error("Couldn't reach the server. Check your connection and try again."); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && (!body || body.action !== "login")) { showLogin(Boolean(body)); throw new Error("Please sign in again."); }
    if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
    return data;
  }

  /** Runs one button: disables it, shows the result, refreshes the page's data. */
  async function run(btn, busyText, body, done) {
    const label = btn.textContent;
    btn.disabled = true;
    if (busyText) btn.textContent = busyText;
    let data = null, error = "";
    try { data = await call(body); } catch (e) { error = e.message; }
    btn.disabled = false;
    btn.textContent = label;
    if (data) { state = data; render(); }
    toast(error || (typeof done === "function" ? done(data) : done), Boolean(error));
    return data;
  }

  let toastTimer;
  function toast(text, bad) {
    if (!text) return;
    const t = $("toast");
    t.textContent = text; t.className = "toast" + (bad ? " bad" : ""); t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 7000 : 3500);
  }

  /* ---------- sign in ---------- */
  function showLogin(expired) {
    $("panel").hidden = true; $("login").hidden = false;
    loginError(expired ? "Your session ended. Please sign in again." : "");
    $("password").focus();
  }
  function loginError(text) { $("loginError").hidden = !text; $("loginError").textContent = text; }
  function open(data) {
    state = data;
    $("login").hidden = true; $("panel").hidden = false;
    $("password").value = "";
    fillSettings(); render();
  }

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("loginBtn");
    btn.disabled = true; loginError("");
    try { open(await call({ action: "login", password: $("password").value })); }
    catch (err) { loginError(err.message); $("password").select(); }
    btn.disabled = false;
  });
  $("showPw").addEventListener("click", () => {
    const show = $("password").type === "password";
    $("password").type = show ? "text" : "password";
    $("showPw").textContent = show ? "Hide" : "Show";
    $("showPw").setAttribute("aria-pressed", String(show));
  });
  $("logoutBtn").addEventListener("click", async () => {
    try { await call({ action: "logout" }); showLogin(false); } catch (e) { toast(e.message, true); }
  });

  /* ---------- show ---------- */
  function cell(tag, text, cls) { const c = document.createElement(tag); if (cls) c.className = cls; c.textContent = text; return c; }
  function button(text, label, onClick) {
    const b = cell("button", text, "btn");
    b.type = "button"; b.setAttribute("aria-label", label);
    b.addEventListener("click", () => onClick(b));
    return b;
  }

  function render() {
    const db = state.database;
    $("dbAlert").hidden = db.connected && !db.error;
    $("dbSteps").hidden = db.connected;
    $("dbAlertTitle").textContent = db.connected ? "The database is not answering" : "No database is connected";
    $("dbAlertText").textContent = db.connected
      ? `New prices and changes cannot be saved right now. The database says: ${db.error}`
      : "The website forgets new prices every time its server restarts, and nothing on this page can be saved. To fix it:";

    $("fTable").textContent = day(state.tableDate);
    $("fChecked").textContent = state.checkedAt ? new Date(state.checkedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "Not yet";
    $("fRate").textContent = `${money(state.ratePerDay)} L.L.`;
    $("pDate").max = state.today;

    $("gapsBox").hidden = !state.gaps.length;
    $("gaps").replaceChildren(...state.gaps.map((d) => button(day(d), `Fill in ${day(d)}`, () => edit({ date: d }))));

    $("tables").replaceChildren(...state.tables.map((t) => {
      const tr = document.createElement("tr");
      const last = document.createElement("td");
      last.append(button("Edit", `Edit ${day(t.date)}`, () => edit(t)));
      if (t.saved) last.append(button("Delete", `Delete ${day(t.date)}`, (b) => {
        if (confirm(`Delete the saved prices of ${day(t.date)}?\n\nIf the project already contains prices for that date, those are used again.`)) {
          run(b, "", { action: "deletePrice", date: t.date }, "Deleted");
        }
      }));
      tr.append(cell("td", day(t.date)), ...Object.keys(FIELDS).map((k) => cell("td", money(t[k]), "num")),
        cell("td", t.source.replace(/^(seed|archive): /, "Built in: "), "src"), last);
      return tr;
    }));

    const on = state.settings.maintenance;
    $("mState").textContent = on ? "Maintenance is on. Visitors cannot use the website." : "The website is open to everyone.";
    $("mState").className = "m-state" + (on ? " on" : "");
    $("mToggle").textContent = on ? "Turn maintenance off" : "Turn maintenance on";
    $("mToggle").classList.toggle("danger", !on);
  }

  // Only after signing in and after saving, so a price update never wipes a message being typed.
  function fillSettings() {
    const s = state.settings;
    $("mMessage").value = s.message;
    for (const r of document.getElementsByName("layout")) r.checked = r.value === s.layout;
    for (const c of document.querySelectorAll(".sections input")) c.checked = !s.hidden.includes(c.value);
  }

  /* ---------- prices ---------- */
  $("updateBtn").addEventListener("click", async () => {
    const data = await run($("updateBtn"), "Updating… (up to 20 seconds)", { action: "update" },
      (d) => (d.report.every((s) => s.ok) ? "Website updated" : "Finished. See the details under the button."));
    if (!data) return;
    $("report").hidden = false;
    $("report").replaceChildren(...data.report.map((s) => {
      const li = document.createElement("li");
      if (!s.ok) li.className = "bad";
      li.append(cell("b", s.name), cell("span", s.text));
      return li;
    }));
  });

  $("publishBtn").addEventListener("click", () => run($("publishBtn"), "", { action: "publish" }, "Done. Visitors get the latest within a minute."));

  function edit(t) {
    $("pDate").value = t.date;
    for (const [k, id] of Object.entries(FIELDS)) $(id).value = t[k] == null ? "" : money(t[k]);
    $("priceForm").scrollIntoView({ block: "center" });
    $("pUnl95").focus({ preventScroll: true });
  }
  for (const id of Object.values(FIELDS)) $(id).addEventListener("blur", (e) => {
    const digits = e.target.value.replace(/[\s,.]/g, "");
    if (/^\d+$/.test(digits)) e.target.value = money(digits);
  });
  $("priceForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = { action: "savePrice", date: $("pDate").value };
    for (const [k, id] of Object.entries(FIELDS)) body[k] = $(id).value;
    if (await run(e.submitter || $("priceForm").querySelector("button"), "Saving…", body, (d) => `Prices of ${day(d.saved)} saved`)) $("priceForm").reset();
  });

  /* ---------- maintenance + layout ---------- */
  $("mToggle").addEventListener("click", async () => {
    const on = !state.settings.maintenance;
    if (on && !confirm("Turn maintenance on? Visitors will only see your message.")) return;
    const data = await run($("mToggle"), "", { action: "settings", maintenance: on, message: $("mMessage").value }, on ? "Maintenance is on" : "The website is open again");
    if (data) $("mMessage").value = data.settings.message;
  });
  $("mSave").addEventListener("click", async () => {
    const data = await run($("mSave"), "", { action: "settings", message: $("mMessage").value }, "Message saved");
    if (data) $("mMessage").value = data.settings.message;
  });
  $("layoutForm").addEventListener("submit", (e) => {
    e.preventDefault();
    run(e.submitter || $("layoutForm").querySelector("button"), "Saving…", {
      action: "settings",
      layout: (document.querySelector('input[name="layout"]:checked') || {}).value,
      hidden: [...document.querySelectorAll(".sections input:not(:checked)")].map((c) => c.value),
    }, "Layout saved. Open the website to see it.");
  });

  call().then(open, (e) => { if ($("login").hidden) { showLogin(false); loginError(e.message); } });
})();