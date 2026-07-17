'use strict';

const { createJob } = require('../../models/job');
const { getConfigInt } = require('../../config/config');
const chalk = require('chalk');

function registerEnqueue(program) {
  program
    .command('enqueue [json]')
    .description('Add a new job to the queue')
    .option('-c, --command <cmd>',        'Shell command to execute')
    .option('-i, --id <id>',              'Custom job ID (defaults to UUID)')
    .option('-p, --priority <n>',         'Priority 1-10 (default: 5, higher = sooner)', parseInt)
    .option('-r, --max-retries <n>',      'Maximum retry attempts (default: 3)', parseInt)
    .option('-t, --timeout <secs>',       'Timeout in seconds (0 = no timeout)', parseInt)
    .option('--run-at <datetime>',        'Schedule job for a future ISO datetime')
    .option('--stdin',                    'Read job JSON from stdin')
    .addHelpText('after', `
Examples:
  Bash/macOS:
  $ queuectl enqueue '{"id":"job1","command":"sleep 2"}'

  PowerShell (Windows):
  $ queuectl enqueue --command "sleep 2" --id "job1"
  $ '{"command":"echo hi","priority":8}' | node bin/queuectl.js enqueue
  $ queuectl enqueue --command "echo hello" --priority 8 --timeout 10

  With flags:
  $ queuectl enqueue --command "npm test" --max-retries 5 --run-at 2025-12-01T00:00:00Z
`)
    .action(async (json, opts) => {
      try {
        let params = {};

        // Explicitly opt-in to stdin with --stdin flag (avoids blocking in PowerShell)
        if (!json && opts.stdin) {
          json = await new Promise((resolve) => {
            let data = '';
            process.stdin.on('data', (chunk) => data += chunk);
            process.stdin.on('end', () => resolve(data.trim()));
          });
        }

        // Parse JSON argument if provided
        if (json) {
          try {
            params = JSON.parse(json);
          } catch (e) {
            console.error(chalk.red('✗ Invalid JSON:'), e.message);
            process.exit(1);
          }
        }

        // CLI flags override JSON values
        if (opts.command)    params.command    = opts.command;
        if (opts.id)         params.id         = opts.id;
        if (opts.priority !== undefined) params.priority = opts.priority;
        if (opts.maxRetries !== undefined) params.maxRetries = opts.maxRetries;
        if (opts.timeout !== undefined) params.timeout = opts.timeout === 0 ? null : opts.timeout;
        if (opts.runAt)      params.runAt      = opts.runAt;

        // Apply defaults from config
        if (!params.command) {
          params.command = undefined;
        }
        if (params.priority === undefined) params.priority = getConfigInt('default-priority');
        if (params.maxRetries === undefined) params.maxRetries = getConfigInt('max-retries');
        if (params.timeout === undefined) params.timeout = null; // use global default at runtime

        const job = createJob(params);

        console.log(chalk.green('✓ Job enqueued successfully'));
        console.log('');
        console.log(chalk.bold('Job Details:'));
        console.log(`  ${chalk.cyan('ID:')}         ${job.id}`);
        console.log(`  ${chalk.cyan('Command:')}    ${job.command}`);
        console.log(`  ${chalk.cyan('Priority:')}   ${job.priority}`);
        console.log(`  ${chalk.cyan('Max Retries:')} ${job.max_retries}`);
        console.log(`  ${chalk.cyan('Timeout:')}    ${job.timeout ? `${job.timeout}s` : 'global default'}`);
        console.log(`  ${chalk.cyan('State:')}      ${chalk.yellow('pending')}`);
        if (job.run_at) {
          console.log(`  ${chalk.cyan('Run At:')}     ${new Date(job.run_at).toISOString()}`);
        }
      } catch (err) {
        console.error(chalk.red('✗ Error:'), err.message);
        process.exit(1);
      }
    });
}

module.exports = { registerEnqueue };
