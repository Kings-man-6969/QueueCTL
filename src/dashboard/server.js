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

const port = parseInt(process.argv[2], 10) || 3000;
const DASHBOARD_WORKER_ID = '__dashboard__';

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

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
