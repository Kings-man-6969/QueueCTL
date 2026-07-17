'use strict';

const { getDb } = require('../db/database');

const DEFAULTS = {
  'max-retries':      '3',
  'backoff-base':     '2',
  'poll-interval':    '1000',
  'dashboard-port':   '3000',
  'default-timeout':  '30',
  'default-priority': '5',
};

/**
 * Get a config value (returns string). Falls back to hard-coded defaults.
 */
function getConfig(key) {
  const db = getDb();
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key);
  if (row) return row.value;
  return DEFAULTS[key] ?? null;
}

/**
 * Get a config value as a number.
 */
function getConfigInt(key) {
  return parseInt(getConfig(key), 10);
}

/**
 * Set a config value.
 */
function setConfig(key, value) {
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').run(key, String(value));
}

/**
 * Get all config key-value pairs.
 */
function getAllConfig() {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM config ORDER BY key').all();
  const result = { ...DEFAULTS };
  for (const row of rows) {
    result[row.key] = row.value;
  }
  return result;
}

const VALID_KEYS = Object.keys(DEFAULTS);

function isValidKey(key) {
  return VALID_KEYS.includes(key);
}

module.exports = { getConfig, getConfigInt, setConfig, getAllConfig, isValidKey, VALID_KEYS };
