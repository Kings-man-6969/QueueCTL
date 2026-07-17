# QueueCTL Architecture

## Overview

QueueCTL is a CLI-first background job queue built around a SQLite-backed job store and multiple detached worker processes. The system is designed for local or single-host deployments where simplicity, persistence, and low operational overhead matter more than distributed throughput.

## High-Level Components

- CLI layer: command handlers for enqueue, worker management, status, listing, DLQ operations, and configuration.
- Job model layer: shared logic for creating, reading, listing, and updating jobs.
- Queue core: atomic claim/complete/fail/requeue operations that coordinate worker access to jobs.
- Executor: shell command runner with timeout handling and captured output/error streams.
- Worker runtime: detached process that polls the queue, claims jobs, and executes them.
- Persistence layer: SQLite database with WAL mode and schema initialization.
- Dashboard: lightweight Express server and browser UI for monitoring queue health.

## Runtime Flow

1. A user submits a job through the CLI.
2. The job is persisted in SQLite with an initial state of pending.
3. One of the running workers claims the job inside an exclusive transaction.
4. The worker executes the shell command and captures stdout/stderr.
5. The worker marks the job as completed or schedules a retry/failure transition.
6. Failed jobs may move to the DLQ after exhausting their retry budget.

## Module Responsibilities

### CLI

The CLI entry point in bin/queuectl.js wires Commander commands to the handlers in src/cli/commands.

### Job Model

The job model in src/models/job.js is the shared contract for input validation and job persistence.

### Queue and Execution

- src/core/queue.js handles atomic state transitions and stale-job recovery.
- src/core/executor.js executes commands with timeouts.
- src/core/backoff.js computes retry delays.

### Workers

Workers are launched from src/cli/commands/worker.js and run the standalone runtime in src/worker-process.js. Each worker periodically polls the queue and updates heartbeats in the database.

### Storage

The database module in src/db/database.js creates the SQLite file in the user profile directory and initializes the schema for jobs, workers, and config.

## Data Model

### jobs

Stores job identity, command, lifecycle state, retry metadata, timestamps, output, error, and worker ownership.

### workers

Tracks active, stale, stopped, or crashed workers with PIDs and heartbeat timestamps.

### config

Stores runtime configuration values such as max retries, backoff base, poll interval, dashboard port, and default timeout.

## Concurrency Model

QueueCTL uses SQLite transactions to guard against duplicate processing:

- Jobs are claimed using an exclusive write transaction.
- Only one worker can claim a job at a time.
- WAL mode allows readers and the dashboard to remain responsive while writes happen.

## Failure and Recovery

- A failed command marks the job as failed and schedules a retry.
- Retry timing uses exponential backoff.
- Once retries are exhausted, the job becomes dead and is visible in the DLQ.
- Workers with stale heartbeats cause orphaned processing jobs to be recovered and retried.

## Extensibility Notes

The current architecture is intentionally modular so future work can add:

- a remote queue backend such as Redis or Postgres,
- richer observability and metrics,
- job scheduling and delayed execution,
- a more complete dashboard API.
