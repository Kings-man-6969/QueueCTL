# QueueCTL Design Notes

## Goals

QueueCTL is designed to be:

- simple to run locally,
- reliable for single-host background jobs,
- easy to inspect and debug via the CLI and dashboard,
- resilient to worker crashes and transient command failures.

## Design Principles

1. Keep the queue state in a single durable store.
2. Make worker coordination deterministic with database transactions.
3. Prefer clear CLI feedback over hidden background behavior.
4. Keep modules focused and composable.

## Key Design Decisions

### SQLite as the queue store

SQLite was chosen because it provides ACID transactions, persistence, and no external dependency. That makes QueueCTL easy to install and run while still supporting safe multi-worker claiming.

### Detached worker processes

Workers are launched as separate processes so they can run independently of the parent CLI. This makes them suitable for background execution and allows the dashboard and CLI to continue operating while jobs are worked.

### Explicit state transitions

Jobs move through a small, explicit lifecycle:

pending → processing → completed
pending → processing → failed → pending (retry)
pending → processing → dead

This state model makes the queue behavior predictable and easy to reason about.

### Validation at the shared model layer

Input validation is centralized in the job model rather than repeated in each client command. This ensures consistent behavior for direct model calls, the CLI, and future integrations.

## Flow Details

### Job Enqueue

A job is created with default values where needed, validated, and written to the database. If the caller provides a custom ID, that ID is used as the primary identifier.

### Job Claim

A worker claims a job only if it is pending or retry-ready. The claim operation updates the job transactionally so that no two workers can process the same job.

### Job Completion and Failure

After a command finishes, the worker updates the job state. On success, the job becomes completed. On failure, the worker increments attempts and either schedules a retry or moves the job to the DLQ.

### Recovery

If a worker crashes while processing a job, the job is recovered by later workers based on stale heartbeat detection.

## UX and Observability

The CLI surfaces job status and worker health clearly. The dashboard provides a visual overview of queue state and DLQ contents. The design favors simple, understandable output over a highly optimized architecture.

## Future Improvements

Possible next steps include:

- adding a remote broker for higher throughput,
- introducing scheduled jobs and cron-style triggers,
- expanding the dashboard with job detail graphs and search,
- supporting job dependencies and chaining.
