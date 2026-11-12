"use strict";
/**
 * Per-request tenant context, carried with AsyncLocalStorage.
 *
 * The router resolves a request's host to a tenant and runs the rest of the
 * request inside runWith({ sequelize, models }). Anything that reads the
 * default connection through db.js (every route, every service it calls) then
 * sees that tenant's models for the life of the request, with no change to the
 * call sites. Outside a request (jobs, the migrate chain, schedulers) there is
 * no store, so the default connection is used exactly as before.
 *
 * This is deliberately additive: until a host is mapped to a tenant in the
 * control registry, no store is ever set and the app behaves as it does today.
 */
const { AsyncLocalStorage } = require("async_hooks");

const als = new AsyncLocalStorage();

/** Run fn with the given tenant store in scope for the whole async chain. */
function runWith(store, fn) {
  return als.run(store, fn);
}

/** The current request's tenant store, or null outside a tenant request. */
function current() {
  return als.getStore() || null;
}

module.exports = { als, runWith, current };
