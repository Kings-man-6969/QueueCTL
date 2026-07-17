'use strict';

const Database = require('better-sqlite3');
const path = require('path');
const os = require('os');
const fs = require('fs');

const DATA_DIR = path.join(os.homedir(), '.queuectl');

function getDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  return DATA_DIR;
}

let _db = null;

function getDb() {
  if (_db) return _db;

  const dbPath = path.join(getDataDir(), 'queuectl.db');
  const db = new Database(dbPath);

  // WAL mode: allows concurrent readers + one writer — perfect for multi-worker access
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000'); // wait up to 5s if DB is locked

  initSchema(db);

  _db = db;
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id            TEXT    PRIMARY KEY,
      command       TEXT    NOT NULL,
      state         TEXT    NOT NULL DEFAULT 'pending',
      priority      INTEGER NOT NULL DEFAULT 5,
      attempts      INTEGER NOT NULL DEFAULT 0,
      max_retries   INTEGER NOT NULL DEFAULT 3,
      timeout       INTEGER,
      run_at        INTEGER,
      next_run_at   INTEGER,
      output        TEXT,
      error         TEXT,
      created_at    TEXT    NOT NULL,
      updated_at    TEXT    NOT NULL,
      started_at    TEXT,
      completed_at  TEXT,
      worker_id     TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state);
    CREATE INDEX IF NOT EXISTS idx_jobs_next_run ON jobs(next_run_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_priority ON jobs(priority DESC);

    CREATE TABLE IF NOT EXISTS workers (
      id             TEXT    PRIMARY KEY,
      pid            INTEGER NOT NULL,
      started_at     TEXT    NOT NULL,
      last_heartbeat TEXT    NOT NULL,
      status         TEXT    NOT NULL DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS config (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT OR IGNORE INTO config (key, value) VALUES
      ('max-retries',       '3'),
      ('backoff-base',      '2'),
      ('poll-interval',     '1000'),
      ('dashboard-port',    '3000'),
      ('default-timeout',   '30'),
      ('default-priority',  '5');
  `);
}

module.exports = { getDb, getDataDir };
