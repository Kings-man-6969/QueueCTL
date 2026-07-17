'use strict';

const { getDb } = require('../db/database');
const { getNextRunAt } = require('./backoff');
const { getConfigInt } = require('../config/config');

/**
 * Atomically claim the next available job for a worker.
 * Uses BEGIN EXCLUSIVE to prevent two workers claiming the same job.
 *
 * @param {string} workerId - ID of the claiming worker
 * @returns {Object|null} The claimed job, or null if none available
 */
function claimNextJob(workerId) {
  const db = getDb();
  const now = Date.now();
  const nowIso = new Date().toISOString();

  const claim = db.transaction(() => {
    // Find the highest-priority available job (pending or failed-and-due)
    const job = db.prepare(`
      SELECT * FROM jobs
      WHERE (state = 'pending' AND (run_at IS NULL OR run_at <= ?))
         OR (state = 'failed'  AND next_run_at <= ?)
      ORDER BY priority DESC, created_at ASC
      LIMIT 1
    `).get(now, now);

    if (!job) return null;

    db.prepare(`
      UPDATE jobs
      SET state = 'processing', worker_id = ?, started_at = ?, updated_at = ?
      WHERE id = ?
    `).run(workerId, nowIso, nowIso, job.id);

    return db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.id);
  });

  return claim();
}

/**
 * Mark a job as successfully completed.
 */
function completeJob(id, output) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE jobs
    SET state = 'completed', output = ?, completed_at = ?, updated_at = ?, worker_id = NULL
    WHERE id = ?
  `).run(output || '', now, now, id);
}

/**
 * Handle a job failure — either schedule a retry or move to DLQ.
 */
function failJob(id, errorMessage, output) {
  const db = getDb();
  const now = new Date().toISOString();
  const backoffBase = getConfigInt('backoff-base');

  const failTx = db.transaction(() => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    if (!job) return;

    const newAttempts = job.attempts + 1;

    if (newAttempts >= job.max_retries) {
      // Exhausted retries → Dead Letter Queue
      db.prepare(`
        UPDATE jobs
        SET state = 'dead', attempts = ?, error = ?, output = ?, updated_at = ?, worker_id = NULL
        WHERE id = ?
      `).run(newAttempts, errorMessage, output || '', now, id);
    } else {
      // Schedule retry with exponential backoff
      const nextRunAt = getNextRunAt(backoffBase, newAttempts);
      db.prepare(`
        UPDATE jobs
        SET state = 'failed', attempts = ?, error = ?, output = ?, next_run_at = ?, updated_at = ?, worker_id = NULL
        WHERE id = ?
      `).run(newAttempts, errorMessage, output || '', nextRunAt, now, id);
    }
  });

  failTx();
}

/**
 * Re-enqueue a dead job back to pending (DLQ retry).
 */
function requeueJob(id) {
  const db = getDb();
  const now = new Date().toISOString();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!job) return null;

  db.prepare(`
    UPDATE jobs
    SET state = 'pending', attempts = 0, error = NULL, output = NULL,
        next_run_at = NULL, run_at = NULL, started_at = NULL, completed_at = NULL,
        worker_id = NULL, updated_at = ?
    WHERE id = ?
  `).run(now, id);

  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
}

/**
 * Recover stale processing jobs — reset jobs that have been processing
 * for too long (worker likely crashed) back to failed state.
 */
function recoverStaleJobs() {
  const db = getDb();
  const now = new Date().toISOString();
  const backoffBase = getConfigInt('backoff-base');
  const STALE_THRESHOLD_MS = 60 * 1000; // 1 minute with no heartbeat = stale
  const staleTime = new Date(Date.now() - STALE_THRESHOLD_MS).toISOString();

  // Find stale active workers
  const staleWorkers = db.prepare(`
    SELECT id FROM workers
    WHERE status = 'active' AND last_heartbeat < ?
  `).all(staleTime);

  if (staleWorkers.length === 0) return 0;

  const staleWorkerIds = staleWorkers.map(w => w.id);

  const recover = db.transaction(() => {
    let recovered = 0;
    for (const workerId of staleWorkerIds) {
      // Mark worker as dead
      db.prepare("UPDATE workers SET status = 'crashed' WHERE id = ?").run(workerId);

      // Recover its jobs
      const staleJobs = db.prepare(
        "SELECT * FROM jobs WHERE state = 'processing' AND worker_id = ?"
      ).all(workerId);

      for (const job of staleJobs) {
        const newAttempts = job.attempts + 1;
        const nextRunAt = newAttempts >= job.max_retries
          ? null
          : getNextRunAt(backoffBase, newAttempts);
        const newState = newAttempts >= job.max_retries ? 'dead' : 'failed';

        db.prepare(`
          UPDATE jobs
          SET state = ?, attempts = ?, error = 'Worker crashed or was killed',
              next_run_at = ?, updated_at = ?, worker_id = NULL
          WHERE id = ?
        `).run(newState, newAttempts, nextRunAt, now, job.id);

        recovered++;
      }
    }
    return recovered;
  });

  return recover();
}

module.exports = { claimNextJob, completeJob, failJob, requeueJob, recoverStaleJobs };
