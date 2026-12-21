/* =====================================================================
   administrator.config.js — the settings of the /administrator page
   =====================================================================
   CHANGE THE PASSWORD: edit the text between the quotes on the PASSWORD
   line, save, commit and push. Everyone who was signed in is signed out.

   This file stays on the server; visitors cannot open it. But anyone who
   can read the GitHub repository can read it, so keep the repository
   private (or set ADMIN_PASSWORD in Vercel — if set, it is used instead).
   ===================================================================== */
"use strict";

const PASSWORD = "FuelFuel#0";

module.exports = {
  PASSWORD: process.env.ADMIN_PASSWORD || PASSWORD,

  // sign in again after this many hours
  SESSION_HOURS: 8,

  // What the website uses until something is saved from the administrator page.
  DEFAULTS: {
    maintenance: false,
    message: "We are updating the website. Please come back in a few minutes.",
    layout: "classic",   // classic · mirrored · single · compact
    hidden: [],          // e.g. ["closing", "about"]
  },
};