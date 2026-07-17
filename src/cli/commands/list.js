'use strict';

const chalk = require('chalk');
const Table = require('cli-table3');
const { listJobs } = require('../../models/job');

const VALID_STATES = ['pending', 'processing', 'completed', 'failed', 'dead'];

function registerList(program) {
  program
    .command('list')
    .description('List jobs, optionally filtered by state')
    .option('-s, --state <state>',   `Filter by state (${VALID_STATES.join('|')})`)
    .option('-n, --limit <n>',       'Max number of jobs to show', parseInt, 50)
    .option('--show-output',         'Show captured output/error column')
    .addHelpText('after', `
Examples:
  $ queuectl list
  $ queuectl list --state pending
  $ queuectl list --state failed --show-output
  $ queuectl list --limit 20
`)
    .action((opts) => {
      if (opts.state && !VALID_STATES.includes(opts.state)) {
        console.error(chalk.red('✗ Invalid state:'), opts.state);
        console.error('  Valid states:', VALID_STATES.join(', '));
        process.exit(1);
      }

      const jobs = listJobs({ state: opts.state || null, limit: opts.limit || 50 });

      if (jobs.length === 0) {
        console.log(chalk.yellow('No jobs found') + (opts.state ? ` with state '${opts.state}'.` : '.'));
        return;
      }

      const headers = [
        chalk.bold('ID'),
        chalk.bold('Command'),
        chalk.bold('State'),
        chalk.bold('Priority'),
        chalk.bold('Attempts'),
        chalk.bold('Created'),
      ];

      if (opts.showOutput) {
        headers.push(chalk.bold('Output/Error'));
      }

      const table = new Table({
        head: headers,
        colWidths: opts.showOutput
          ? [38, 28, 12, 10, 10, 22, 35]
          : [38, 32, 12, 10, 10, 22],
        wordWrap: true,
        style: { head: [], border: [] },
      });

      for (const job of jobs) {
        const row = [
          chalk.cyan(job.id),
          job.command,
          stateLabel(job.state),
          priorityLabel(job.priority),
          `${job.attempts}/${job.max_retries}`,
          formatTime(job.created_at),
        ];

        if (opts.showOutput) {
          const out = job.error || job.output || '';
          row.push(chalk.gray(truncate(out, 80)));
        }

        table.push(row);
      }

      const stateFilter = opts.state ? ` [${opts.state}]` : '';
      console.log(chalk.bold(`Jobs${stateFilter} (${jobs.length} shown):`));
      console.log(table.toString());
    });
}

function stateLabel(state) {
  const colors = {
    pending:    chalk.yellow('pending'),
    processing: chalk.blueBright('processing'),
    completed:  chalk.green('completed'),
    failed:     chalk.red('failed'),
    dead:       chalk.red.bold('dead'),
  };
  return colors[state] || state;
}

function priorityLabel(p) {
  if (p >= 8) return chalk.red.bold(p);
  if (p >= 5) return chalk.yellow(p);
  return chalk.gray(p);
}

function formatTime(iso) {
  if (!iso) return chalk.gray('—');
  return new Date(iso).toLocaleString();
}

function truncate(str, n) {
  if (!str) return '';
  return str.length > n ? str.slice(0, n) + '…' : str;
}

module.exports = { registerList };
