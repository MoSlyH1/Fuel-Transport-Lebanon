"use strict";
/** An error whose message is safe to show to the visitor. */
class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
module.exports = { HttpError };