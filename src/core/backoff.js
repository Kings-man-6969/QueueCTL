'use strict';

/**
 * Calculate exponential backoff delay in milliseconds.
 * Formula: base ^ attempts (seconds) → converted to ms
 *
 * Examples (base=2):
 *   attempt 1 → 2^1 = 2s
 *   attempt 2 → 2^2 = 4s
 *   attempt 3 → 2^3 = 8s
 */
function calculateDelay(base, attempts) {
  const seconds = Math.pow(base, attempts);
  return Math.min(seconds * 1000, 3600000); // cap at 1 hour
}

/**
 * Returns the unix timestamp (ms) when the next retry should run.
 */
function getNextRunAt(base, attempts) {
  return Date.now() + calculateDelay(base, attempts);
}

module.exports = { calculateDelay, getNextRunAt };
