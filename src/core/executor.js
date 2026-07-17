'use strict';

const { spawn } = require('child_process');

/**
 * Execute a shell command and capture its output.
 *
 * @param {string} command - Shell command to execute
 * @param {number|null} timeoutSecs - Timeout in seconds (null = no timeout)
 * @returns {Promise<{ success: boolean, output: string, error: string, exitCode: number|null }>}
 */
function executeCommand(command, timeoutSecs = null) {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const shell = isWindows ? 'cmd' : '/bin/sh';
    const shellFlag = isWindows ? '/c' : '-c';

    const child = spawn(shell, [shellFlag, command], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let killed = false;
    let timer = null;
    let resolved = false;

    function settle(result) {
      if (resolved) return;
      resolved = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    }

    // Set timeout if specified
    if (timeoutSecs && timeoutSecs > 0) {
      timer = setTimeout(() => {
        killed = true;
        try {
          process.kill(child.pid, 'SIGTERM');
          // Force kill after 5s grace period
          setTimeout(() => {
            try { process.kill(child.pid, 'SIGKILL'); } catch (_) {}
          }, 5000);
        } catch (_) {}
      }, timeoutSecs * 1000);
    }

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    // Silently ignore Windows pipe-closure errors (ERROR_NO_DATA 0x800700E8)
    // that fire when a short-lived process closes its pipes before Node.js
    // finishes attaching. The 'close' event below still fires with the real exit code.
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});

    child.on('close', (code, signal) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      const success = !killed && code === 0;
      const errorMsg = killed
        ? `Command timed out after ${timeoutSecs}s`
        : code !== 0
          ? `Process exited with code ${code}${signal ? ` (signal: ${signal})` : ''}${stderr ? `\n${stderr.trim()}` : ''}`
          : null;

      settle({
        success,
        output: output || '',
        error: errorMsg || '',
        exitCode: code,
      });
    });

    // Handles cases where the shell itself cannot be spawned (e.g. missing binary).
    // Windows pipe errors (0x800700E8) are handled via the stream .on('error') above.
    child.on('error', (err) => {
      settle({
        success: false,
        output: '',
        error: `Failed to start process: ${err.message}`,
        exitCode: null,
      });
    });
  });
}

module.exports = { executeCommand };
