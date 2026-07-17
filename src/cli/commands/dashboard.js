'use strict';

const path = require('path');
const { spawn } = require('child_process');
const chalk = require('chalk');
const { getDb } = require('../../db/database');
const { getConfigInt } = require('../../config/config');

const DASHBOARD_SCRIPT = path.join(__dirname, '../../dashboard/server.js');
const DASHBOARD_WORKER_ID = '__dashboard__';

function registerDashboard(program) {
  const dashCmd = program
    .command('dashboard')
    .description('Manage the real-time web dashboard');

  // ── dashboard start ───────────────────────────────────────────────────────
  dashCmd
    .command('start')
    .description('Start the web dashboard server')
    .option('-p, --port <n>', 'HTTP port to listen on', parseInt)
    .addHelpText('after', `
Examples:
  $ queuectl dashboard start
  $ queuectl dashboard start --port 8080
`)
    .action((opts) => {
      const port = opts.port || getConfigInt('dashboard-port') || 3000;

      // Check if dashboard is already running
      const db = getDb();
      const existing = db.prepare(
        "SELECT * FROM workers WHERE id = ? AND status = 'active'"
      ).get(DASHBOARD_WORKER_ID);

      if (existing) {
        const staleThreshold = new Date(Date.now() - 15000).toISOString();
        const isAlive = existing.last_heartbeat >= staleThreshold;
        if (isAlive) {
          console.log(chalk.yellow('⚠ Dashboard is already running.'));
          console.log(`  Open: ${chalk.cyan(`http://localhost:${port}`)}`);
          return;
        }
        // Stale entry — clean it up
        db.prepare("UPDATE workers SET status = 'stopped' WHERE id = ?").run(DASHBOARD_WORKER_ID);
      }

      const child = spawn(process.execPath, [DASHBOARD_SCRIPT, String(port)], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });

      child.unref();

      // Brief wait to let the server start
      setTimeout(() => {
        console.log(chalk.green('✓ Dashboard started'));
        console.log(`  URL:  ${chalk.cyan(`http://localhost:${port}`)}`);
        console.log(`  PID:  ${child.pid}`);
        console.log('');
        console.log(chalk.gray('Run'), chalk.cyan('queuectl dashboard stop'), chalk.gray('to stop it.'));
      }, 500);
    });

  // ── dashboard stop ────────────────────────────────────────────────────────
  dashCmd
    .command('stop')
    .description('Stop the web dashboard server')
    .action(() => {
      const db = getDb();
      const dashboard = db.prepare(
        "SELECT * FROM workers WHERE id = ?"
      ).get(DASHBOARD_WORKER_ID);

      if (!dashboard || dashboard.status !== 'active') {
        console.log(chalk.yellow('⚠ Dashboard is not running.'));
        return;
      }

      try {
        process.kill(dashboard.pid, 'SIGTERM');
        // Immediately mark stopped in DB so rapid start/stop/start works correctly.
        // The dashboard server also updates this on SIGTERM, but we do it here
        // too so the CLI reflects the change without waiting for the server.
        db.prepare("UPDATE workers SET status = 'stopped' WHERE id = ?").run(DASHBOARD_WORKER_ID);
        console.log(chalk.green('✓ Dashboard stopped.'));
      } catch (err) {
        if (err.code === 'ESRCH') {
          db.prepare("UPDATE workers SET status = 'stopped' WHERE id = ?").run(DASHBOARD_WORKER_ID);
          console.log(chalk.yellow('⚠ Dashboard process was already gone — cleaned up.'));
        } else {
          console.error(chalk.red('✗ Error:'), err.message);
        }
      }
    });

  // ── dashboard status ──────────────────────────────────────────────────────
  dashCmd
    .command('status')
    .description('Check if the dashboard is running')
    .action(() => {
      const db = getDb();
      const port = getConfigInt('dashboard-port') || 3000;
      const dashboard = db.prepare(
        "SELECT * FROM workers WHERE id = ?"
      ).get(DASHBOARD_WORKER_ID);

      if (!dashboard) {
        console.log(chalk.gray('Dashboard: not started'));
        return;
      }

      const staleThreshold = new Date(Date.now() - 15000).toISOString();
      const isAlive = dashboard.status === 'active' && dashboard.last_heartbeat >= staleThreshold;

      if (isAlive) {
        console.log(chalk.green('● Dashboard is running'));
        console.log(`  URL: ${chalk.cyan(`http://localhost:${port}`)}`);
        console.log(`  PID: ${dashboard.pid}`);
      } else {
        console.log(chalk.gray('● Dashboard is stopped'));
      }
    });
}

module.exports = { registerDashboard };
