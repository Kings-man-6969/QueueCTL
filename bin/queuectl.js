#!/usr/bin/env node
'use strict';

const { Command } = require('commander');
const chalk = require('chalk');
const { version } = require('../package.json');

const { registerEnqueue }   = require('../src/cli/commands/enqueue');
const { registerWorker }    = require('../src/cli/commands/worker');
const { registerStatus }    = require('../src/cli/commands/status');
const { registerList }      = require('../src/cli/commands/list');
const { registerDlq }       = require('../src/cli/commands/dlq');
const { registerConfig }    = require('../src/cli/commands/config');
const { registerDashboard } = require('../src/cli/commands/dashboard');

const program = new Command();

program
  .name('queuectl')
  .description(
    chalk.cyan('QueueCTL') + ' — CLI-based background job queue system\n' +
    chalk.gray('  Manage background jobs with workers, retries, priority queues, and a web dashboard.')
  )
  .version(version, '-v, --version', 'Output version number')
  .addHelpText('after', `
${chalk.bold('Quick Start:')}
  $ queuectl enqueue --command "echo hello"         Add a job
  $ queuectl worker start --count 2                 Start 2 workers
  $ queuectl status                                 Check system status
  $ queuectl list --state completed                 View completed jobs
  $ queuectl dlq list                               View failed jobs in DLQ
  $ queuectl dashboard start                        Open web dashboard

${chalk.bold('Documentation:')}
  ${chalk.cyan('https://github.com/Kings-man-6969/queuectl')}
`);

// Register all commands
registerEnqueue(program);
registerWorker(program);
registerStatus(program);
registerList(program);
registerDlq(program);
registerConfig(program);
registerDashboard(program);

// Show help if no command given
if (process.argv.length <= 2) {
  program.help();
}

program.parse(process.argv);
