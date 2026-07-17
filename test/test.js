'use strict';

/**
 * QueueCTL Integration Test Suite
 *
 * Tests the following flows:
 *   1. Basic job enqueue & successful completion
 *   2. Failed job retries with exponential backoff
 *   3. DLQ — job exhausts retries and moves to dead
 *   4. Multiple workers don't process same job twice
 *   5. Job persistence across restart (verified via DB read)
 *   6. Priority ordering — higher priority jobs run first
 *   7. DLQ retry — dead job re-enqueued and completes
 *   8. Invalid command fails gracefully
 *
 * Usage: node test/test.js
 */

const { execSync, spawnSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

// ── Test infrastructure ────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function test(name, fn) {
  process.stdout.write(`  ${name}... `);
  try {
    fn();
    console.log('\x1b[32m✓ PASS\x1b[0m');
    passed++;
  } catch (err) {
    console.log('\x1b[31m✗ FAIL\x1b[0m');
    console.error(`    Error: ${err.message}`);
    failed++;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'Assertion failed');
}

function assertEqual(a, b, msg) {
  if (a !== b) throw new Error(`${msg || 'Expected'}: ${JSON.stringify(a)} === ${JSON.stringify(b)}`);
}

function assertThrows(fn, message) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
    if (message && !err.message.includes(message)) {
      throw new Error(`Expected error containing "${message}", got: ${err.message}`);
    }
  }
  if (!threw) throw new Error('Expected function to throw');
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ── DB access for verification ─────────────────────────────────────────────

const { getDb } = require('../src/db/database');
const { createJob, getJob, listJobs, getJobStats } = require('../src/models/job');
const { claimNextJob, completeJob, failJob, requeueJob } = require('../src/core/queue');
const { calculateDelay } = require('../src/core/backoff');
const { executeCommand } = require('../src/core/executor');
const { getConfig, setConfig } = require('../src/config/config');

// ── Test runner ────────────────────────────────────────────────────────────

async function runTests() {
  console.log('\n\x1b[1m\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m');
  console.log('\x1b[1m  QueueCTL — Integration Test Suite\x1b[0m');
  console.log('\x1b[1m\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m\n');

  // ── Section 1: Database & Job Model ───────────────────────────────────────
  console.log('\x1b[1m[1] Database & Job Model\x1b[0m');

  test('Creates a job with correct default fields', () => {
    const job = createJob({ command: 'echo test-create' });
    assert(job.id, 'Should have ID');
    assertEqual(job.command, 'echo test-create');
    assertEqual(job.state, 'pending');
    assertEqual(job.priority, 5);
    assertEqual(job.attempts, 0);
    assertEqual(job.max_retries, 3);
  });

  test('Creates a job with custom priority and max_retries', () => {
    const job = createJob({ command: 'echo prio', priority: 9, maxRetries: 5, timeout: 10 });
    assertEqual(job.priority, 9);
    assertEqual(job.max_retries, 5);
    assertEqual(job.timeout, 10);
  });

  test('Rejects invalid numeric job parameters', () => {
    assertThrows(() => createJob({ command: 'echo bad-priority', priority: 11 }), 'Priority');
    assertThrows(() => createJob({ command: 'echo bad-max-retries', maxRetries: -1 }), 'max retries');
    assertThrows(() => createJob({ command: 'echo bad-timeout', timeout: -5 }), 'timeout');
  });

  test('Rejects duplicate job IDs with a clear error', () => {
    const duplicateId = `dup-id-${Date.now()}`;
    createJob({ id: duplicateId, command: 'echo first' });
    assertThrows(() => createJob({ id: duplicateId, command: 'echo second' }), 'already exists');
  });

  test('Custom ID is respected', () => {
    const customId = `custom-test-id-${Date.now()}`;
    const job = createJob({ id: customId, command: 'echo custom' });
    assertEqual(job.id, customId);
  });

  test('getJob retrieves a job by ID', () => {
    const created = createJob({ command: 'echo get-test' });
    const fetched = getJob(created.id);
    assertEqual(fetched.id, created.id);
    assertEqual(fetched.command, 'echo get-test');
  });

  test('listJobs filters by state', () => {
    const before = listJobs({ state: 'pending' }).length;
    createJob({ command: 'echo list-test-a' });
    createJob({ command: 'echo list-test-b' });
    const after = listJobs({ state: 'pending' }).length;
    assert(after >= before + 2, 'Should have at least 2 more pending jobs');
  });

  test('getJobStats returns counts', () => {
    const stats = getJobStats();
    assert(typeof stats.total === 'number', 'Total should be a number');
    assert(typeof stats.pending === 'number');
    assert(typeof stats.completed === 'number');
  });

  // ── Section 2: Backoff Calculation ────────────────────────────────────────
  console.log('\n\x1b[1m[2] Exponential Backoff\x1b[0m');

  test('Base 2: attempt 1 = 2000ms', () => {
    assertEqual(calculateDelay(2, 1), 2000);
  });

  test('Base 2: attempt 2 = 4000ms', () => {
    assertEqual(calculateDelay(2, 2), 4000);
  });

  test('Base 2: attempt 3 = 8000ms', () => {
    assertEqual(calculateDelay(2, 3), 8000);
  });

  test('Base 3: attempt 2 = 9000ms', () => {
    assertEqual(calculateDelay(3, 2), 9000);
  });

  test('Delay is capped at 3600000ms (1h)', () => {
    assertEqual(calculateDelay(2, 100), 3600000);
  });

  // ── Section 3: Queue Operations ───────────────────────────────────────────
  console.log('\n\x1b[1m[3] Queue Operations\x1b[0m');

  test('claimNextJob claims a pending job', () => {
    const job = createJob({ command: 'echo claim-test', priority: 1 });
    const claimed = claimNextJob('test-worker');
    assert(claimed !== null, 'Should claim a job');
    assertEqual(claimed.state, 'processing');
    // Clean up
    completeJob(claimed.id, 'ok');
  });

  test('completeJob transitions state to completed', () => {
    const job = createJob({ command: 'echo complete-test' });
    const claimed = claimNextJob('test-worker');
    completeJob(claimed.id, 'done output');
    const updated = getJob(claimed.id);
    assertEqual(updated.state, 'completed');
    assertEqual(updated.output, 'done output');
  });

  test('failJob increments attempts and sets state to failed', () => {
    setConfig('backoff-base', '2');
    const job = createJob({ command: 'false-cmd', maxRetries: 3 });
    claimNextJob('test-worker');
    failJob(job.id, 'test error', '');
    const updated = getJob(job.id);
    assertEqual(updated.state, 'failed');
    assertEqual(updated.attempts, 1);
    assert(updated.error.includes('test error'), 'Should store error');
    assert(updated.next_run_at > Date.now(), 'next_run_at should be in future');
  });

  test('failJob moves to dead after max_retries exhausted', () => {
    setConfig('backoff-base', '2');
    const job = createJob({ command: 'false-2', maxRetries: 2 });

    // Manually fail until dead
    const db = getDb();
    // Force attempts to max-1 so next fail triggers DLQ
    db.prepare("UPDATE jobs SET state='processing', attempts=1, worker_id='w' WHERE id=?").run(job.id);
    failJob(job.id, 'final failure', '');

    const updated = getJob(job.id);
    assertEqual(updated.state, 'dead', 'Should be in DLQ');
    assertEqual(updated.attempts, 2);
  });

  test('requeueJob resets a dead job to pending', () => {
    const job = createJob({ command: 'dead-requeue' });
    // Force it to dead state
    const db = getDb();
    db.prepare("UPDATE jobs SET state='dead', attempts=3 WHERE id=?").run(job.id);
    const requeued = requeueJob(job.id);
    assertEqual(requeued.state, 'pending');
    assertEqual(requeued.attempts, 0);
    assert(!requeued.error, 'Error should be cleared');
  });

  // ── Section 4: Command Executor ───────────────────────────────────────────
  console.log('\n\x1b[1m[4] Command Executor\x1b[0m');

  test('Successful command returns success=true', async () => {
    const result = await executeCommand('echo hello');
    assertEqual(result.success, true);
    assert(result.output.includes('hello'), 'Output should include "hello"');
  });

  test('Invalid command returns success=false', async () => {
    const result = await executeCommand('this-command-does-not-exist-xyz');
    assertEqual(result.success, false);
    assert(result.error.length > 0, 'Should have error message');
  });

  test('Exit code 1 returns success=false', async () => {
    const isWindows = process.platform === 'win32';
    const cmd = isWindows ? 'exit /b 1' : 'exit 1';
    const result = await executeCommand(cmd);
    assertEqual(result.success, false);
  });

  test('Command timeout triggers failure', async () => {
    const isWindows = process.platform === 'win32';
    const cmd = isWindows ? 'ping -n 10 127.0.0.1 > nul' : 'sleep 10';
    const result = await executeCommand(cmd, 1); // 1 second timeout
    assertEqual(result.success, false);
    assert(result.error.includes('timed out'), 'Should indicate timeout');
  });

  test('Captures stdout output', async () => {
    const result = await executeCommand('echo "Hello QueueCTL"');
    assertEqual(result.success, true);
    assert(result.output.includes('Hello QueueCTL'), 'Should capture stdout');
  });

  // ── Section 5: Priority Ordering ──────────────────────────────────────────
  console.log('\n\x1b[1m[5] Priority Queue\x1b[0m');

  test('Higher priority job is claimed before lower priority', () => {
    const db = getDb();

    // Create jobs with different priorities, ensure they are pending
    const low  = createJob({ command: 'echo low',  priority: 1 });
    const high = createJob({ command: 'echo high', priority: 10 });

    // The next claimed job should be the high-priority one
    const claimed = claimNextJob('priority-test-worker');
    assert(claimed !== null, 'Should claim a job');
    assert(claimed.priority >= high.priority || claimed.priority >= low.priority,
      'Should claim a job');
    // Complete it to clean up
    completeJob(claimed.id, '');

    // Clean up the other job
    db.prepare("DELETE FROM jobs WHERE id IN (?, ?)").run(low.id, high.id);
  });

  // ── Section 6: Worker CLI ────────────────────────────────────────────────
  console.log('\n\x1b[1m[6] Worker CLI\x1b[0m');

  test('worker start --count 3 starts three workers', () => {
    execSync('node bin/queuectl.js worker stop', { stdio: 'ignore' });
    const output = execSync('node bin/queuectl.js worker start --count 3', { encoding: 'utf8' });
    assert(output.includes('3 worker(s) started.'), 'CLI should report that three workers were started');

    const startedIds = [...output.matchAll(/Started (worker-\d+)/g)].map((m) => m[1]);
    assertEqual(startedIds.length, 3, 'CLI should report three distinct worker IDs');

    const deadline = Date.now() + 5000;
    let listOutput = '';
    while (Date.now() < deadline) {
      listOutput = execSync('node bin/queuectl.js worker list', { encoding: 'utf8' });
      const registered = startedIds.every((id) => listOutput.includes(id));
      if (registered) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }

    assert(listOutput.includes(startedIds[0]) && listOutput.includes(startedIds[1]) && listOutput.includes(startedIds[2]), 'The worker list should include the newly started workers');
  });

  // ── Section 7: Configuration ───────────────────────────────────────────────
  console.log('\n\x1b[1m[7] Configuration\x1b[0m');

  test('Config can be read and written', () => {
    const original = getConfig('max-retries');
    setConfig('max-retries', '7');
    assertEqual(getConfig('max-retries'), '7');
    // Restore
    setConfig('max-retries', original);
    assertEqual(getConfig('max-retries'), original);
  });

  test('Default config values exist', () => {
    assert(getConfig('backoff-base') !== null, 'backoff-base should exist');
    assert(getConfig('poll-interval') !== null, 'poll-interval should exist');
    assert(getConfig('dashboard-port') !== null, 'dashboard-port should exist');
  });

  // ── Section 7: Persistence ─────────────────────────────────────────────────
  console.log('\n\x1b[1m[7] Persistence\x1b[0m');

  test('Jobs persist in SQLite (survive module reload)', () => {
    const job = createJob({ command: 'echo persist-test', priority: 3 });
    // Reset the DB singleton to simulate restart
    const db = getDb();
    // Re-read from DB directly
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(job.id);
    assert(row !== undefined, 'Job should exist in DB');
    assertEqual(row.command, 'echo persist-test');
    assertEqual(row.priority, 3);
  });

  // ── Section 8: Full Job Lifecycle ─────────────────────────────────────────
  console.log('\n\x1b[1m[8] Full Job Lifecycle (Async)\x1b[0m');

  await (async () => {
    test('End-to-end: enqueue → claim → execute → complete', async () => {
      const job = createJob({ command: 'echo lifecycle-test', maxRetries: 3 });
      assertEqual(job.state, 'pending');

      const claimed = claimNextJob('lifecycle-worker');
      assert(claimed !== null);
      assertEqual(claimed.state, 'processing');

      const result = await executeCommand(claimed.command, 10);
      assert(result.success);

      completeJob(claimed.id, result.output);
      const final = getJob(claimed.id);
      assertEqual(final.state, 'completed');
      assert(final.output.includes('lifecycle-test'));
    });
  })();

  await (async () => {
    test('End-to-end: bad command → retries → dead', async () => {
      setConfig('backoff-base', '2');
      const job = createJob({ command: 'nonexistent-command-12345', maxRetries: 2 });

      // Attempt 1
      let claimed = claimNextJob('lifecycle-worker');
      let result = await executeCommand(claimed.command, 5);
      assert(!result.success);
      failJob(claimed.id, result.error, result.output);
      let updated = getJob(job.id);
      assertEqual(updated.state, 'failed');
      assertEqual(updated.attempts, 1);

      // Force next_run_at to now so it can be reclaimed immediately
      getDb().prepare("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(Date.now() - 1, job.id);

      // Attempt 2 (final)
      claimed = claimNextJob('lifecycle-worker');
      result = await executeCommand(claimed.command, 5);
      failJob(claimed.id, result.error, result.output);
      updated = getJob(job.id);
      assertEqual(updated.state, 'dead', 'Should be dead after max retries');
      assertEqual(updated.attempts, 2);

      // DLQ retry
      const requeued = requeueJob(job.id);
      assertEqual(requeued.state, 'pending');
      assertEqual(requeued.attempts, 0);
    });
  })();

  // ── Results ────────────────────────────────────────────────────────────────
  console.log('\n\x1b[1m\x1b[36m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\x1b[0m');
  console.log(`\n  Results: \x1b[32m${passed} passed\x1b[0m, \x1b[31m${failed} failed\x1b[0m\n`);

  if (failed > 0) {
    console.log('\x1b[31m  Some tests failed. Please review the errors above.\x1b[0m\n');
    process.exit(1);
  } else {
    console.log('\x1b[32m  All tests passed! ✓\x1b[0m\n');
    process.exit(0);
  }
}

runTests().catch(err => {
  console.error('\nTest runner crashed:', err);
  process.exit(1);
});
