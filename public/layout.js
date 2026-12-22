/* =====================================================================
   layout.js — applies what the administrator chose on /administrator:
   the page layout, the hidden sections, and maintenance mode.
   Loaded in <head>, so the last known layout is there before the first paint.
   ===================================================================== */
(function () {
  "use strict";
  var root = document.documentElement;
  var KEY = "site.layout";
  var screen = null, timer = null;
  var rev = null;                                      // the version number of the settings (see lib/site-settings.js)
  var firstDone;
  window.siteReady = new Promise(function (r) { firstDone = r; });   // resolves once the version number is known
  window.siteRev = 0;

  function applyLayout(s) {
    root.dataset.layout = s.layout || "classic";
    root.dataset.hide = (s.hidden || []).join(" ");
  }

  function check() {
    return fetch("/api/site", { headers: { Accept: "application/json" }, cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s) return;
        if (rev !== null && s.rev !== rev) window.dispatchEvent(new CustomEvent("site-changed"));  // app.js reloads its data
        rev = s.rev; window.siteRev = s.rev || 0;
        applyLayout(s);
        try { localStorage.setItem(KEY, JSON.stringify({ layout: s.layout, hidden: s.hidden })); } catch (e) {}
        if (s.maintenance && !s.preview) show(s.message);
        else if (screen) location.reload();           // maintenance is over
        ready(function () { note(s.maintenance && s.preview); });
      })
      .catch(function () {})                           // offline: app.js shows the error
      .then(firstDone);
  }

  function ready(fn) {
    if (document.body) fn(); else document.addEventListener("DOMContentLoaded", fn, { once: true });
  }

  function show(message) {
    ready(function () {
      if (!screen) {
        screen = document.createElement("div");
        screen.className = "maint";
        screen.setAttribute("role", "alert");
        screen.innerHTML = '<div class="maint-card"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5L15 12l-3-3z"/></svg><h1>Under maintenance</h1><p></p></div>';
        document.body.append(screen);
        root.classList.add("in-maintenance");
        timer = timer || setInterval(check, 30000);
      }
      screen.querySelector("p").textContent = message || "Please come back in a few minutes.";
    });
  }

  function note(on) {
    var el = document.querySelector(".maint-note");
    if (!on) { if (el) el.remove(); return; }
    if (el) return;
    el = document.createElement("a");
    el.className = "maint-note"; el.href = "/administrator";
    el.textContent = "Maintenance is on. Only you can see this page. Open administrator";
    document.body.prepend(el);
  }

  try { applyLayout(JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) { applyLayout({}); }
  // An open page looks again every minute, and when you come back to its tab.
  setInterval(function () { if (document.visibilityState === "visible" && !timer) check(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") check(); });
  window.siteMaintenance = show;                       // app.js calls it if maintenance starts while the page is open
  check();
})();