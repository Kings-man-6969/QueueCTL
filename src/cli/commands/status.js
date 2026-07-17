'use strict';

const chalk = require('chalk');
const { getJobStats } = require('../../models/job');
const { getDb } = require('../../db/database');
const { getAllConfig } = require('../../config/config');

function registerStatus(program) {
  program
    .command('status')
    .description('Show a summary of all job states and active workers')
    .action(() => {
      const stats = getJobStats();
      const db = getDb();
      const staleThreshold = new Date(Date.now() - 30000).toISOString();
      const activeWorkers = db.prepare(
        "SELECT * FROM workers WHERE status = 'active' AND last_heartbeat >= ?"
      ).all(staleThreshold);

      const config = getAllConfig();

      console.log('');
      console.log(chalk.bold.cyan('  ╔══════════════════════════════════╗'));
      console.log(chalk.bold.cyan('  ║       QueueCTL — Status          ║'));
      console.log(chalk.bold.cyan('  ╚══════════════════════════════════╝'));
      console.log('');

      // ── Job Summary ──
      console.log(chalk.bold('  Job Summary:'));
      console.log(`  ${'Total:'.padEnd(14)} ${chalk.white(stats.total)}`);
      console.log(`  ${'Pending:'.padEnd(14)} ${stats.pending > 0 ? chalk.yellow(stats.pending) : chalk.gray(stats.pending)}`);
      console.log(`  ${'Processing:'.padEnd(14)} ${stats.processing > 0 ? chalk.blueBright(stats.processing) : chalk.gray(stats.processing)}`);
      console.log(`  ${'Completed:'.padEnd(14)} ${stats.completed > 0 ? chalk.green(stats.completed) : chalk.gray(stats.completed)}`);
      console.log(`  ${'Failed:'.padEnd(14)} ${stats.failed > 0 ? chalk.red(stats.failed) : chalk.gray(stats.failed)}`);
      console.log(`  ${'Dead (DLQ):'.padEnd(14)} ${stats.dead > 0 ? chalk.red.bold(stats.dead) : chalk.gray(stats.dead)}`);
      console.log('');

      // ── Workers ──
      console.log(chalk.bold('  Active Workers:'));
      if (activeWorkers.length === 0) {
        console.log(chalk.gray('  None — run: queuectl worker start --count 2'));
      } else {
        for (const w of activeWorkers) {
          const ago = timeSince(w.last_heartbeat);
          console.log(`  ${chalk.green('●')} ${chalk.cyan(w.id)}  PID: ${w.pid}  heartbeat: ${ago}`);
        }
      }
      console.log('');

      // ── Config ──
      console.log(chalk.bold('  Configuration:'));
      console.log(`  ${'Max Retries:'.padEnd(18)} ${config['max-retries']}`);
      console.log(`  ${'Backoff Base:'.padEnd(18)} ${config['backoff-base']}`);
      console.log(`  ${'Poll Interval:'.padEnd(18)} ${config['poll-interval']}ms`);
      console.log(`  ${'Default Timeout:'.padEnd(18)} ${config['default-timeout']}s`);
      console.log(`  ${'Dashboard Port:'.padEnd(18)} ${config['dashboard-port']}`);
      console.log('');
    });
}

function timeSince(iso) {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 5000)  return chalk.green('just now');
  if (diffMs < 60000) return chalk.green(`${Math.floor(diffMs / 1000)}s ago`);
  return chalk.yellow(`${Math.floor(diffMs / 60000)}m ago`);
}

module.exports = { registerStatus };
