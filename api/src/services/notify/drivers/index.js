"use strict";
/**
 * The driver registry. Adding a provider means adding a file here and nothing
 * else: the engine only ever sees send / status / check.
 */
const mock = require("./mock");
const zeniachat = require("./zeniachat");
const smtp = require("./smtp");
const http_template = require("./http_template");
const twofactor = require("./twofactor");
// QA-2026-11: MSG91 (Flow API) for SMS, and the in-app inbox driver
const msg91 = require("./msg91");
const inapp = require("./inapp");

const DRIVERS = { mock, zeniachat, smtp, http_template, twofactor, msg91, inapp };

const get = (key) => DRIVERS[key] || DRIVERS.mock;

/** What the provider form offers for a channel. */
function forChannel(channel) {
  return Object.values(DRIVERS)
    .filter((d) => d.key === "mock" || (d.channels || []).includes(channel))
    .map((d) => ({
      key: d.key, label: d.label,
      config_fields: d.configFields || [],
      secret_label: d.secretLabel || null,
    }));
}

module.exports = { DRIVERS, get, forChannel };
