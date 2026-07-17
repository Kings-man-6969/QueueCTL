'use strict';

const chalk = require('chalk');
const Table = require('cli-table3');
const { getAllConfig, getConfig, setConfig, isValidKey, VALID_KEYS } = require('../../config/config');

const KEY_DESCRIPTIONS = {
  'max-retries':      'Maximum retry attempts for failed jobs (default: 3)',
  'backoff-base':     'Exponential backoff base (delay = base^attempts seconds, default: 2)',
  'poll-interval':    'Worker poll interval in milliseconds (default: 1000)',
  'dashboard-port':   'Web dashboard HTTP port (default: 3000)',
  'default-timeout':  'Default job timeout in seconds, 0 = disabled (default: 30)',
  'default-priority': 'Default job priority 1-10 (default: 5)',
};

function registerConfig(program) {
  const configCmd = program
    .command('config')
    .description('View and manage system configuration');

  // ── config get [key] ──────────────────────────────────────────────────────
  configCmd
    .command('get [key]')
    .description('Get a config value, or show all config if no key specified')
    .addHelpText('after', `
Valid keys:
  ${VALID_KEYS.map(k => `${k.padEnd(20)} — ${KEY_DESCRIPTIONS[k]}`).join('\n  ')}

Examples:
  $ queuectl config get
  $ queuectl config get max-retries
`)
    .action((key) => {
      if (key) {
        if (!isValidKey(key)) {
          console.error(chalk.red('✗ Unknown config key:'), key);
          console.error('  Valid keys:', VALID_KEYS.join(', '));
          process.exit(1);
        }
        const value = getConfig(key);
        console.log(`${chalk.cyan(key)} = ${chalk.white(value)}`);
        console.log(chalk.gray(`  ${KEY_DESCRIPTIONS[key]}`));
      } else {
        const config = getAllConfig();
        const table = new Table({
          head: [chalk.bold('Key'), chalk.bold('Value'), chalk.bold('Description')],
          colWidths: [22, 12, 55],
          wordWrap: true,
          style: { head: [], border: [] },
        });
        for (const k of VALID_KEYS) {
          table.push([chalk.cyan(k), chalk.white(config[k]), chalk.gray(KEY_DESCRIPTIONS[k])]);
        }
        console.log(chalk.bold('\nSystem Configuration:'));
        console.log(table.toString());
      }
    });

  // ── config set <key> <value> ──────────────────────────────────────────────
  configCmd
    .command('set <key> <value>')
    .description('Set a config value')
    .addHelpText('after', `
Examples:
  $ queuectl config set max-retries 5
  $ queuectl config set backoff-base 3
  $ queuectl config set poll-interval 500
  $ queuectl config set default-timeout 60
`)
    .action((key, value) => {
      if (!isValidKey(key)) {
        console.error(chalk.red('✗ Unknown config key:'), key);
        console.error('  Valid keys:', VALID_KEYS.join(', '));
        process.exit(1);
      }

      // Validate values
      const num = Number(value);
      if (isNaN(num) || num < 0) {
        console.error(chalk.red('✗ Value must be a non-negative number.'));
        process.exit(1);
      }

      // Additional specific validations
      if (key === 'default-priority' && (num < 1 || num > 10)) {
        console.error(chalk.red('✗ default-priority must be between 1 and 10.'));
        process.exit(1);
      }

      const oldValue = getConfig(key);
      setConfig(key, value);

      console.log(chalk.green('✓ Config updated'));
      console.log(`  ${chalk.cyan(key)}: ${chalk.gray(oldValue)} → ${chalk.white(value)}`);
      console.log(chalk.gray(`  ${KEY_DESCRIPTIONS[key]}`));

      if (key === 'poll-interval' || key === 'backoff-base') {
        console.log(chalk.yellow('  ⚠ Restart workers for this change to take effect.'));
      }
    });

  // ── config reset ──────────────────────────────────────────────────────────
  configCmd
    .command('reset')
    .description('Reset all config to default values')
    .action(() => {
      const { getDb } = require('../../db/database');
      const db = getDb();
      db.prepare('DELETE FROM config').run();
      // Re-initialize defaults
      db.exec(`
        INSERT OR IGNORE INTO config (key, value) VALUES
          ('max-retries',       '3'),
          ('backoff-base',      '2'),
          ('poll-interval',     '1000'),
          ('dashboard-port',    '3000'),
          ('default-timeout',   '30'),
          ('default-priority',  '5');
      `);
      console.log(chalk.green('✓ Configuration reset to defaults.'));
    });
}

module.exports = { registerConfig };
