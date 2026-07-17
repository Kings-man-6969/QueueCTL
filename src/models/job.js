'use strict';

const { getDb } = require('../db/database');
const { v4: uuidv4 } = require('uuid');

function parseOptionalInteger(value, label) {
  if (value === undefined || value === null) return undefined;

  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new Error(`${label} must be an integer.`);
    }
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      throw new Error(`${label} must be an integer.`);
    }

    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed)) {
      throw new Error(`${label} must be an integer.`);
    }
    return parsed;
  }

  throw new Error(`${label} must be an integer.`);
}

function validateJobParams(params) {
  const { id, command, priority = 5, maxRetries = 3, timeout = null, runAt = null } = params;

  if (id !== undefined && id !== null && String(id).trim() === '') {
    throw new Error('Job ID cannot be empty.');
  }

  if (command === undefined || command === null || String(command).trim() === '') {
    throw new Error('A command is required.');
  }

  const normalizedPriority = parseOptionalInteger(priority, 'Priority');
  if (normalizedPriority !== undefined && (normalizedPriority < 1 || normalizedPriority > 10)) {
    throw new Error('Priority must be between 1 and 10.');
  }

  const normalizedMaxRetries = parseOptionalInteger(maxRetries, 'max retries');
  if (normalizedMaxRetries !== undefined && normalizedMaxRetries < 0) {
    throw new Error('max retries must be a non-negative integer.');
  }

  const normalizedTimeout = parseOptionalInteger(timeout, 'timeout');
  if (normalizedTimeout !== undefined && normalizedTimeout < 0) {
    throw new Error('timeout must be a non-negative integer.');
  }

  if (runAt !== undefined && runAt !== null && runAt !== '' && Number.isNaN(new Date(runAt).getTime())) {
    throw new Error('runAt must be a valid ISO datetime.');
  }

  return {
    id,
    command: String(command).trim(),
    priority: normalizedPriority ?? 5,
    maxRetries: normalizedMaxRetries ?? 3,
    timeout: normalizedTimeout ?? null,
    runAt,
  };
}

/**
 * Create a new job.
 */
function createJob(params) {
  const validated = validateJobParams(params);
  const db = getDb();
  const now = new Date().toISOString();
  const jobId = validated.id || uuidv4();
  const nextRunAt = validated.runAt ? new Date(validated.runAt).getTime() : null;

  try {
    db.prepare(`
      INSERT INTO jobs (id, command, state, priority, attempts, max_retries, timeout, run_at, next_run_at, created_at, updated_at)
      VALUES (?, ?, 'pending', ?, 0, ?, ?, ?, ?, ?, ?)
    `).run(jobId, validated.command, validated.priority, validated.maxRetries, validated.timeout, nextRunAt, nextRunAt, now, now);
  } catch (err) {
    if (err && /SQLITE_CONSTRAINT_(PRIMARYKEY|UNIQUE)/i.test(err.code || '') && /jobs\.id/i.test(err.message || '')) {
      throw new Error(`A job with ID "${jobId}" already exists.`);
    }
    throw err;
  }

  return getJob(jobId);
}

/**
 * Get a single job by ID.
 */
function getJob(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
}

/**
 * List jobs, optionally filtered by state.
 */
function listJobs({ state = null, limit = 100, offset = 0 } = {}) {
  const db = getDb();
  if (state) {
    return db.prepare(
      'SELECT * FROM jobs WHERE state = ? ORDER BY priority DESC, created_at ASC LIMIT ? OFFSET ?'
    ).all(state, limit, offset);
  }
  return db.prepare(
    'SELECT * FROM jobs ORDER BY priority DESC, created_at ASC LIMIT ? OFFSET ?'
  ).all(limit, offset);
}

/**
 * Get job counts grouped by state.
 */
function getJobStats() {
  const db = getDb();
  const rows = db.prepare('SELECT state, COUNT(*) as count FROM jobs GROUP BY state').all();
  const stats = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    dead: 0,
    total: 0,
  };
  for (const row of rows) {
    if (row.state in stats) stats[row.state] = row.count;
    stats.total += row.count;
  }
  return stats;
}

/**
 * Update job fields.
 */
function updateJob(id, fields) {
  const db = getDb();
  const now = new Date().toISOString();
  const allowed = [
    'state', 'attempts', 'output', 'error', 'next_run_at',
    'started_at', 'completed_at', 'worker_id',
  ];
  const setClauses = [];
  const values = [];
  for (const [key, val] of Object.entries(fields)) {
    if (allowed.includes(key)) {
      setClauses.push(`${key} = ?`);
      values.push(val);
    }
  }
  if (setClauses.length === 0) return;
  setClauses.push('updated_at = ?');
  values.push(now);
  values.push(id);
  db.prepare(`UPDATE jobs SET ${setClauses.join(', ')} WHERE id = ?`).run(...values);
}

/**
 * Delete a job by ID.
 */
function deleteJob(id) {
  const db = getDb();
  db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
}

module.exports = { createJob, getJob, listJobs, getJobStats, updateJob, deleteJob };
