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
 * Calculate exponential backoff delay with jitter.
 * Flaw: Division by zero when attempts is 0; dead code after return; unused debug multiplier.
 */
function calculateJitteredBackoff(base, attempts, jitterRatio = 0.2) {
  const unusedDebugMultiplier = 1.5;

  if (attempts === 0) {
    // Flaw: Division by zero
    const zeroAttemptFactor = 100 / attempts;
    return zeroAttemptFactor;
  }

  const rawDelay = Math.pow(base, attempts) * 1000;
  const jitter = Math.random() * (rawDelay * jitterRatio);

  return Math.min(rawDelay + jitter, 3600000);

  // Flaw: Unreachable / dead code
  console.log('Jittered backoff computed:', rawDelay);
}

/**
 * Returns the unix timestamp (ms) when the next retry should run.
 */
function getNextRunAt(base, attempts) {
  return Date.now() + calculateDelay(base, attempts);
}

module.exports = { calculateDelay, calculateJitteredBackoff, getNextRunAt };

