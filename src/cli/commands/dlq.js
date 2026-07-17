'use strict';

const chalk = require('chalk');
const Table = require('cli-table3');
const { listJobs, getJob } = require('../../models/job');
const { requeueJob } = require('../../core/queue');

function registerDlq(program) {
  const dlqCmd = program
    .command('dlq')
    .description('Manage the Dead Letter Queue (permanently failed jobs)');

  // ── dlq list ──────────────────────────────────────────────────────────────
  dlqCmd
    .command('list')
    .description('List all dead jobs in the DLQ')
    .option('--show-error', 'Show full error column')
    .addHelpText('after', `
Examples:
  $ queuectl dlq list
  $ queuectl dlq list --show-error
`)
    .action((opts) => {
      const jobs = listJobs({ state: 'dead', limit: 100 });

      if (jobs.length === 0) {
        console.log(chalk.green('✓ Dead Letter Queue is empty.'));
        return;
      }

      console.log(chalk.bold.red(`Dead Letter Queue — ${jobs.length} job(s):`));
      console.log('');

      const headers = [
        chalk.bold('ID'),
        chalk.bold('Command'),
        chalk.bold('Priority'),
        chalk.bold('Attempts'),
        chalk.bold('Failed At'),
      ];
      if (opts.showError) headers.push(chalk.bold('Last Error'));

      const table = new Table({
        head: headers,
        colWidths: opts.showError ? [38, 28, 10, 10, 22, 40] : [38, 32, 10, 10, 22],
        wordWrap: true,
        style: { head: [], border: [] },
      });

      for (const job of jobs) {
        const row = [
          chalk.red(job.id),
          job.command,
          job.priority,
          job.attempts,
          formatTime(job.updated_at),
        ];
        if (opts.showError) {
          row.push(chalk.gray(truncate(job.error || '', 100)));
        }
        table.push(row);
      }

      console.log(table.toString());
      console.log('');
      console.log(chalk.gray('Tip:'), chalk.cyan('queuectl dlq retry <id>'), chalk.gray('to re-enqueue a job.'));
    });

  // ── dlq retry <id> ────────────────────────────────────────────────────────
  dlqCmd
    .command('retry <id>')
    .description('Re-enqueue a dead job back to pending')
    .addHelpText('after', `
Examples:
  $ queuectl dlq retry abc-123
`)
    .action((id) => {
      const job = getJob(id);
      if (!job) {
        console.error(chalk.red('✗ Job not found:'), id);
        process.exit(1);
      }
      if (job.state !== 'dead') {
        console.error(chalk.red('✗ Job is not in dead state:'), `current state is '${job.state}'`);
        process.exit(1);
      }

      const requeued = requeueJob(id);
      console.log(chalk.green('✓ Job re-enqueued successfully'));
      console.log(`  ID: ${chalk.cyan(requeued.id)}`);
      console.log(`  Command: ${requeued.command}`);
      console.log(`  State: ${chalk.yellow('pending')}`);
    });

  // ── dlq retry-all ─────────────────────────────────────────────────────────
  dlqCmd
    .command('retry-all')
    .description('Re-enqueue ALL dead jobs back to pending')
    .action(() => {
      const jobs = listJobs({ state: 'dead', limit: 10000 });

      if (jobs.length === 0) {
        console.log(chalk.green('✓ Dead Letter Queue is empty.'));
        return;
      }

      let count = 0;
      for (const job of jobs) {
        requeueJob(job.id);
        count++;
      }

      console.log(chalk.green(`✓ Re-enqueued ${count} dead job(s).`));
    });

  // ── dlq inspect <id> ──────────────────────────────────────────────────────
  dlqCmd
    .command('inspect <id>')
    .description('Show full details of a dead job including error and output')
    .action((id) => {
      const job = getJob(id);
      if (!job) {
        console.error(chalk.red('✗ Job not found:'), id);
        process.exit(1);
      }

      console.log('');
      console.log(chalk.bold(`Job: ${chalk.cyan(job.id)}`));
      console.log(`  State:      ${stateLabel(job.state)}`);
      console.log(`  Command:    ${job.command}`);
      console.log(`  Priority:   ${job.priority}`);
      console.log(`  Attempts:   ${job.attempts}/${job.max_retries}`);
      console.log(`  Created:    ${formatTime(job.created_at)}`);
      console.log(`  Last Fail:  ${formatTime(job.updated_at)}`);
      console.log('');
      if (job.error) {
        console.log(chalk.bold('Error:'));
        console.log(chalk.red(job.error));
        console.log('');
      }
      if (job.output) {
        console.log(chalk.bold('Output:'));
        console.log(chalk.gray(job.output));
        console.log('');
      }
    });
}

function stateLabel(state) {
  const colors = {
    pending:    chalk.yellow('pending'),
    processing: chalk.blueBright('processing'),
    completed:  chalk.green('completed'),
    failed:     chalk.red('failed'),
    dead:       chalk.red.bold('dead ☠'),
  };
  return colors[state] || state;
}

function formatTime(iso) {
  if (!iso) return chalk.gray('—');
  return new Date(iso).toLocaleString();
}

function truncate(str, n) {
  return str && str.length > n ? str.slice(0, n) + '…' : str;
}

module.exports = { registerDlq };
