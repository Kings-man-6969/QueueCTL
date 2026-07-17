
const _ogExit = process.exit;
process.exit = function(code) {
  require('fs').appendFileSync('exit-trace.log', 'EXIT CALLED with code ' + code + '\n' + new Error().stack + '\n');
  _ogExit(code);
};

'use strict';

/**
 * Worker Process — runs as a standalone background process.
 *
 * Usage: node src/worker-process.js <workerId>
 *
 * Lifecycle:
 *   1. Registers itself in the workers table
 *   2. Polls for available jobs every poll-interval ms
 *   3. Claims & executes jobs atomically
 *   4. Sends heartbeat every 5 seconds
 *   5. On SIGTERM: finishes current job then exits gracefully
 */

const { getDb } = require('./db/database');
const { getConfigInt } = require('./config/config');
const { claimNextJob, completeJob, failJob, recoverStaleJobs } = require('./core/queue');
const { executeCommand } = require('./core/executor');

const workerId = process.argv[2];

if (!workerId) {
  console.error('[worker] No worker ID provided. Usage: node worker-process.js <workerId>');
  process.exit(1);
}

let shuttingDown = false;
let currentJobId = null;
let heartbeatInterval = null;
let pollInterval = null;

// ─── Registration ─────────────────────────────────────────────────────────────

function registerWorker() {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT OR REPLACE INTO workers (id, pid, started_at, last_heartbeat, status)
    VALUES (?, ?, ?, ?, 'active')
  `).run(workerId, process.pid, now, now);
  log(`Registered. PID=${process.pid}`);
}

function deregisterWorker() {
  try {
    const db = getDb();
    db.prepare("UPDATE workers SET status = 'stopped' WHERE id = ?").run(workerId);
    log('Deregistered (stopped).');
  } catch (e) {
    // ignore errors during shutdown
  }
}

// ─── Heartbeat ────────────────────────────────────────────────────────────────

function startHeartbeat() {
  heartbeatInterval = setInterval(() => {
    try {
      const db = getDb();
      db.prepare("UPDATE workers SET last_heartbeat = ? WHERE id = ?")
        .run(new Date().toISOString(), workerId);
    } catch (_) {}
  }, 5000);
  heartbeatInterval.unref(); // don't keep process alive just for heartbeat
}

// ─── Job Processing ───────────────────────────────────────────────────────────

async function processNextJob() {
  if (shuttingDown) return;

  // Recover any stale jobs from crashed workers (only occasionally)
  if (Math.random() < 0.1) {
    try { recoverStaleJobs(); } catch (_) {}
  }

  const job = claimNextJob(workerId);
  if (!job) return; // Nothing to do

  currentJobId = job.id;
  log(`Claimed job ${job.id} | cmd="${job.command}" | priority=${job.priority} | attempt=${job.attempts + 1}/${job.max_retries}`);

  // Determine effective timeout
  const defaultTimeout = getConfigInt('default-timeout');
  const timeoutSecs = job.timeout !== null ? job.timeout : defaultTimeout;

  try {
    const result = await executeCommand(job.command, timeoutSecs > 0 ? timeoutSecs : null);

    if (result.success) {
      completeJob(job.id, result.output);
      log(`✓ Job ${job.id} completed. Output: ${result.output.slice(0, 100)}`);
    } else {
      failJob(job.id, result.error, result.output);
      log(`✗ Job ${job.id} failed. Error: ${result.error.slice(0, 200)}`);
    }
  } catch (err) {
    failJob(job.id, `Unexpected error: ${err.message}`, '');
    log(`✗ Job ${job.id} threw unexpectedly: ${err.message}`);
  }

  currentJobId = null;
}

// ─── Main Poll Loop ───────────────────────────────────────────────────────────

let isProcessing = false;

async function poll() {
  if (isProcessing || shuttingDown) return;
  isProcessing = true;
  try {
    await processNextJob();
  } finally {
    isProcessing = false;
  }
}

function startPolling() {
  const interval = getConfigInt('poll-interval') || 1000;
  pollInterval = setInterval(poll, interval);
}

// ─── Graceful Shutdown ────────────────────────────────────────────────────────

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`Received ${signal}. Shutting down gracefully...`);

  // Stop accepting new jobs
  if (pollInterval) clearInterval(pollInterval);
  if (heartbeatInterval) clearInterval(heartbeatInterval);

  // Wait for current job to finish (up to 30s)
  if (currentJobId) {
    log(`Waiting for job ${currentJobId} to finish...`);
    const deadline = Date.now() + 30000;
    while (currentJobId && Date.now() < deadline) {
      await sleep(200);
    }
  }

  deregisterWorker();
  log('Goodbye.');
  process.exit(0);
}

// ─── Utilities ────────────────────────────────────────────────────────────────

function log(msg) {
  require('fs').appendFileSync('worker-trace.log', '[' + new Date().toISOString() + '] [' + workerId + '] ' + msg + '\n');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── Entry Point ──────────────────────────────────────────────────────────────

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  log(`Uncaught exception: ${err.message}\n${err.stack}`);
  // Don't crash the worker on uncaught exceptions
});
process.on('unhandledRejection', (reason) => {
  log(`Unhandled rejection: ${reason}`);
});

// Start the worker
registerWorker();
startHeartbeat();
startPolling();

// Run once immediately
setImmediate(poll);

log(`Worker started. poll-interval=${getConfigInt('poll-interval')}ms`);
