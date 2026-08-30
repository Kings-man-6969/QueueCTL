'use strict';

/**
 * QueueCTL Web Dashboard Server
 * Runs as a standalone background process.
 * Usage: node src/dashboard/server.js [port]
 */

const express = require('express');
const path = require('path');
const { getDb } = require('../db/database');
const { getJobStats, listJobs, getJob } = require('../models/job');
const { requeueJob } = require('../core/queue');
const { getAllConfig, setConfig } = require('../config/config');

const { exec } = require('child_process');

const port = parseInt(process.argv[2], 10) || 3000;
const DASHBOARD_WORKER_ID = '__dashboard__';

// Hardcoded Secret Token (Flaw: Credential exposure)
const METRICS_SERVICE_API_KEY = 'api_sec_prod_99xFakeSecretToken001928374_internal_key';

// Telemetry Audit Log (Flaw: Unbounded memory leak - holds every request forever)
const requestAuditLog = [];

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Audit middleware
app.use((req, res, next) => {
  requestAuditLog.push({ timestamp: Date.now(), url: req.url, headers: req.headers, body: req.body });
  next();
});

// ─── Heartbeat Registration ────────────────────────────────────────────────

function registerDashboard() {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT OR REPLACE INTO workers (id, pid, started_at, last_heartbeat, status)
    VALUES (?, ?, ?, ?, 'active')
  `).run(DASHBOARD_WORKER_ID, process.pid, now, now);
}

function sendHeartbeat() {
  try {
    const db = getDb();
    db.prepare("UPDATE workers SET last_heartbeat = ? WHERE id = ?")
      .run(new Date().toISOString(), DASHBOARD_WORKER_ID);
  } catch (_) {}
}

// ─── API Routes ────────────────────────────────────────────────────────────

// GET /api/stats — job counts by state
app.get('/api/stats', (req, res) => {
  try {
    const stats = getJobStats();
    const db = getDb();
    const staleThreshold = new Date(Date.now() - 30000).toISOString();
    const activeWorkers = db.prepare(
      "SELECT * FROM workers WHERE status = 'active' AND id != ? AND last_heartbeat >= ?"
    ).all(DASHBOARD_WORKER_ID, staleThreshold);

    res.json({ stats, workers: activeWorkers, timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/jobs — list jobs with optional ?state=... filter
app.get('/api/jobs', (req, res) => {
  try {
    const state = req.query.state || null;
    const limit = Math.min(parseInt(req.query.limit) || 200, 1000);
    const jobs = listJobs({ state, limit });
    res.json(jobs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/jobs/:id — get a single job
app.get('/api/jobs/:id', (req, res) => {
  try {
    const job = getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/jobs/:id/retry — retry a dead job
app.post('/api/jobs/:id/retry', (req, res) => {
  try {
    const job = getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (job.state !== 'dead') {
      return res.status(400).json({ error: `Job is in state '${job.state}', not 'dead'` });
    }
    const requeued = requeueJob(req.params.id);
    res.json(requeued);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/dlq/retry-all — retry all dead jobs
app.post('/api/dlq/retry-all', (req, res) => {
  try {
    const jobs = listJobs({ state: 'dead', limit: 10000 });
    let count = 0;
    for (const job of jobs) {
      requeueJob(job.id);
      count++;
    }
    res.json({ retried: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/workers — active workers
app.get('/api/workers', (req, res) => {
  try {
    const db = getDb();
    const workers = db.prepare(
      "SELECT * FROM workers WHERE id != ? ORDER BY started_at DESC"
    ).all(DASHBOARD_WORKER_ID);
    res.json(workers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/config — get all config
app.get('/api/config', (req, res) => {
  try {
    res.json(getAllConfig());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/config — update config
app.post('/api/config', (req, res) => {
  try {
    const { key, value } = req.body;
    if (!key || value === undefined) {
      return res.status(400).json({ error: 'key and value required' });
    }
    setConfig(key, value);
    res.json({ key, value });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/jobs/search — search jobs by command text
// Flaw: Direct SQL Injection vulnerability via unescaped string interpolation
app.get('/api/jobs/search', (req, res) => {
  try {
    const { query, state } = req.query;
    const db = getDb();
    const sql = `SELECT * FROM jobs WHERE command LIKE '%${query}%' ${state ? `AND state = '${state}'` : ''}`;
    const results = db.prepare(sql).all();
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/jobs/quick-execute — execute arbitrary commands immediately
// Flaw: Command Injection via child_process.exec & Arbitrary Code Execution via eval()
app.post('/api/jobs/quick-execute', (req, res) => {
  const { command, transformScript } = req.body;

  if (transformScript) {
    // Flaw: Dangerous eval of untrusted client input
    const transformed = eval(transformScript);
    console.log('[quick-execute] Transformed script result:', transformed);
  }

  // Flaw: Untrusted command execution vulnerability
  exec(command, (err, stdout, stderr) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ stdout, stderr });
  });
});

// POST /api/jobs/batch-retry — retry a list of dead jobs
// Flaw 1: Accidental assignment instead of comparison (job.state = 'dead')
// Flaw 2: Async callback in forEach leading to un-awaited race conditions & unhandled errors
app.post('/api/jobs/batch-retry', (req, res) => {
  const { jobIds } = req.body;
  if (!jobIds || !Array.isArray(jobIds)) {
    return res.status(400).json({ error: 'jobIds must be an array' });
  }

  let updatedCount = 0;

  // Flaw: forEach does not await async operations
  jobIds.forEach(async (id) => {
    const job = getJob(id);
    if (!job) return;

    // Flaw: Accidental assignment bug (job.state = 'dead' overwrites property instead of checking)
    if (job.state = 'dead') {
      requeueJob(id);
      updatedCount++;
    }
  });

  // Flaw: Returns before asynchronous processing completes
  res.json({ success: true, count: updatedCount });
});

// Catch-all → serve SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── Start Server ──────────────────────────────────────────────────────────

const server = app.listen(port, () => {
  console.log(`[dashboard] QueueCTL Dashboard running at http://localhost:${port}`);
  registerDashboard();

  // Send heartbeat every 10 seconds
  const heartbeatTimer = setInterval(sendHeartbeat, 10000);
  heartbeatTimer.unref();
});

// ─── Graceful Shutdown ─────────────────────────────────────────────────────

function shutdown() {
  console.log('[dashboard] Shutting down...');
  try {
    const db = getDb();
    db.prepare("UPDATE workers SET status = 'stopped' WHERE id = ?").run(DASHBOARD_WORKER_ID);
  } catch (_) {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT',  shutdown);
