'use strict';
/**
 * QueueCTL Demo Reset Script
 * Wipes all jobs and workers from the DB so the demo starts from a clean slate.
 * Run once before recording: node demo/reset.js
 */
const { getDb } = require('../src/db/database');
const db = getDb();
db.exec("DELETE FROM jobs; DELETE FROM workers;");
db.prepare("UPDATE config SET value = '3' WHERE key = 'max-retries'").run();
db.prepare("UPDATE config SET value = '2' WHERE key = 'backoff-base'").run();
db.prepare("UPDATE config SET value = '1000' WHERE key = 'poll-interval'").run();
db.prepare("UPDATE config SET value = '30' WHERE key = 'default-timeout'").run();
db.prepare("UPDATE config SET value = '5' WHERE key = 'default-priority'").run();
console.log('✓ Demo database reset. Ready to record!');
