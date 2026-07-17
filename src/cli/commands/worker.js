'use strict';

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const chalk = require('chalk');
const Table = require('cli-table3');
const { getDb } = require('../../db/database');
const { getDataDir } = require('../../db/database');

const WORKER_SCRIPT = path.join(__dirname, '../../worker-process.js');

function registerWorker(program) {
  const workerCmd = program
    .command('worker')
    .description('Manage worker processes');

  // ── worker start ──────────────────────────────────────────────────────────
  workerCmd
    .command('start')
    .description('Start one or more worker processes')
    .option('-c, --count <n>', 'Number of workers to start', (value) => {
      const parsed = parseInt(value, 10);
      return Number.isNaN(parsed) ? 1 : parsed;
    }, 1)
    .addHelpText('after', `
Examples:
  $ queuectl worker start
  $ queuectl worker start --count 3
`)
    .action((opts) => {
      const count = Number.isInteger(opts.count) ? opts.count : 1;
      if (count < 1 || count > 50) {
        console.error(chalk.red('✗ Error:'), 'Worker count must be between 1 and 50.');
        process.exit(1);
      }

      const db = getDb();
      const existing = db.prepare("SELECT id FROM workers WHERE status = 'active'").all();
      const existingIds = new Set(existing.map(w => w.id));

      // Find next available worker IDs
      let started = 0;
      let nextNum = 1;
      const newWorkers = [];

      while (started < count) {
        const wId = `worker-${nextNum}`;
        if (!existingIds.has(wId)) {
          newWorkers.push(wId);
          started++;
        }
        nextNum++;
        if (nextNum > 1000) break; // safety
      }

      for (const workerId of newWorkers) {
        const child = spawn(process.execPath, [WORKER_SCRIPT, workerId], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });

        child.unref(); // allow parent to exit independently

        console.log(chalk.green(`✓ Started ${workerId}`), chalk.gray(`(PID: ${child.pid})`));
      }

      console.log('');
      console.log(chalk.bold(`${newWorkers.length} worker(s) started.`));
      console.log(chalk.gray('Run'), chalk.cyan('queuectl worker list'), chalk.gray('to see active workers.'));
    });

  // ── worker stop ───────────────────────────────────────────────────────────
  workerCmd
    .command('stop')
    .description('Stop all running workers gracefully')
    .option('--id <workerId>', 'Stop a specific worker by ID')
    .addHelpText('after', `
Examples:
  $ queuectl worker stop
  $ queuectl worker stop --id worker-2
`)
    .action((opts) => {
      const db = getDb();
      const query = opts.id
        ? "SELECT * FROM workers WHERE status = 'active' AND id = ?"
        : "SELECT * FROM workers WHERE status = 'active'";
      const args = opts.id ? [opts.id] : [];

      const workers = db.prepare(query).all(...args);

      if (workers.length === 0) {
        console.log(chalk.yellow('⚠ No active workers found.'));
        return;
      }

      let stopped = 0;
      for (const w of workers) {
        try {
          process.kill(w.pid, 'SIGTERM');
          console.log(chalk.green(`✓ Sent SIGTERM to ${w.id}`), chalk.gray(`(PID: ${w.pid})`));
          stopped++;
        } catch (err) {
          if (err.code === 'ESRCH') {
            // Process not found — mark it as stopped anyway
            db.prepare("UPDATE workers SET status = 'stopped' WHERE id = ?").run(w.id);
            console.log(chalk.yellow(`⚠ ${w.id} (PID: ${w.pid}) was not running — cleaned up.`));
          } else {
            console.error(chalk.red(`✗ Failed to stop ${w.id}:`), err.message);
          }
        }
      }

      console.log('');
      console.log(chalk.bold(`Signal sent to ${stopped} worker(s). They will finish their current job before stopping.`));
    });

  // ── worker list ───────────────────────────────────────────────────────────
  workerCmd
    .command('list')
    .description('List all active workers')
    .action(() => {
      const db = getDb();
      const workers = db.prepare(
        "SELECT * FROM workers ORDER BY started_at DESC"
      ).all();

      if (workers.length === 0) {
        console.log(chalk.yellow('No workers found.'));
        return;
      }

      const table = new Table({
        head: [
          chalk.bold('ID'),
          chalk.bold('PID'),
          chalk.bold('Status'),
          chalk.bold('Started'),
          chalk.bold('Last Heartbeat'),
        ],
        style: { head: [], border: [] },
      });

      const staleThreshold = new Date(Date.now() - 30000).toISOString();

      for (const w of workers) {
        const isStale = w.status === 'active' && w.last_heartbeat < staleThreshold;
        const statusLabel = isStale
          ? chalk.yellow('stale')
          : w.status === 'active'
            ? chalk.green('active')
            : w.status === 'stopped'
              ? chalk.gray('stopped')
              : chalk.red('crashed');

        const heartbeatAgo = timeSince(w.last_heartbeat);

        table.push([
          chalk.cyan(w.id),
          w.pid,
          statusLabel,
          formatTime(w.started_at),
          heartbeatAgo,
        ]);
      }

      console.log(table.toString());
    });
}

function formatTime(iso) {
  if (!iso) return chalk.gray('—');
  return new Date(iso).toLocaleString();
}

function timeSince(iso) {
  if (!iso) return chalk.gray('—');
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 5000) return chalk.green('just now');
  if (diffMs < 60000) return chalk.green(`${Math.floor(diffMs / 1000)}s ago`);
  if (diffMs < 3600000) return chalk.yellow(`${Math.floor(diffMs / 60000)}m ago`);
  return chalk.red(`${Math.floor(diffMs / 3600000)}h ago`);
}

module.exports = { registerWorker };
