"use strict";
const { handler } = require("../lib/http");
const site = require("../lib/site-settings");
const auth = require("../lib/auth");

// GET /api/site — layout, maintenance state and the version number (rev), read by every page and
// again every minute. A change on /administrator adds 1 to rev, which makes pages skip the cache.
// preview = a signed-in administrator, who can still see the site during maintenance.
module.exports = handler(async ({ req }) => ({ ...(await site.get()), preview: auth.isAdmin(req) }),
  { cache: "no-store", always: true });