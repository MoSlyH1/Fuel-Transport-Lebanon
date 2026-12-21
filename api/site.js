"use strict";
const { handler } = require("../lib/http");
const site = require("../lib/site-settings");
const auth = require("../lib/auth");

// GET /api/site — layout and maintenance state, read by every page load.
// preview = a signed-in administrator, who can still see the site during maintenance.
module.exports = handler(async ({ req }) => ({ ...(await site.get()), preview: auth.isAdmin(req) }),
  { cache: "no-store", always: true });