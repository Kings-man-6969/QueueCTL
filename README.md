# ⚡ QueueCTL

> A production-grade CLI background job queue system with workers, exponential backoff, Dead Letter Queue, priority queues, and a real-time web dashboard.

[![Node.js](https://img.shields.io/badge/Node.js-≥18-green)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

---

## 📋 Table of Contents

- [Features](#features)
- [Setup Instructions](#setup-instructions)
- [Usage Examples](#usage-examples)
- [Architecture Overview](#architecture-overview)
- [Design Notes](#design-notes)
- [Web Dashboard](#web-dashboard)
- [Configuration Reference](#configuration-reference)
- [Assumptions & Trade-offs](#assumptions--trade-offs)
- [Testing Instructions](#testing-instructions)

---

## ✨ Features

| Feature | Details |
|---|---|
| **Background Jobs** | Enqueue shell commands as jobs with ID, priority, timeout, and retry config |
| **Worker Processes** | Spawn multiple parallel workers as detached background processes |
| **Exponential Backoff** | Auto-retry failed jobs: `delay = base ^ attempts` seconds |
| **Dead Letter Queue** | Jobs exhausting retries move to DLQ; retry them individually or all at once |
| **Persistence** | SQLite database in `~/.queuectl/queuectl.db` — jobs survive restarts |
| **Priority Queues** | Jobs with higher priority (1–10) are processed first (FIFO within same priority) |
| **Job Timeouts** | Per-job or global configurable timeout with graceful process termination |
| **Web Dashboard** | Beautiful real-time SPA with job monitoring, worker status, and DLQ management |
| **Configuration** | All retries, backoff, polling, and timeouts configurable via CLI |

---

## 🔧 Setup Instructions

### Prerequisites
- **Node.js** ≥ 18 (download at https://nodejs.org)
- **npm** (included with Node.js)
- Windows, macOS, or Linux

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/YOUR_USERNAME/queuectl.git
cd queuectl

# 2. Install dependencies
npm install

# 3. Link the CLI globally (optional but recommended)
npm link

# 4. Verify installation
queuectl --version
queuectl --help
```

> **Without `npm link`**, replace `queuectl` with `node bin/queuectl.js` in all commands below.

---

## 💻 Usage Examples

### Enqueuing Jobs

```bash
# Enqueue with JSON input
queuectl enqueue '{"command":"echo Hello World"}'

# Enqueue with flags
queuectl enqueue --command "npm test"

# With priority (1–10, higher runs first)
queuectl enqueue --command "critical-task.sh" --priority 9

# With custom retry count and timeout
queuectl enqueue --command "curl https://api.example.com" --max-retries 5 --timeout 30

# With custom ID
queuectl enqueue --command "backup.sh" --id "daily-backup-2025"

# Scheduled for the future
queuectl enqueue --command "report.sh" --run-at "2025-12-25T00:00:00Z"

# Combined JSON + flags (flags override JSON)
queuectl enqueue '{"command":"echo test","priority":3}' --priority 8
```

**Example output:**
```
✓ Job enqueued successfully

Job Details:
  ID:          a1b2c3d4-e5f6-...
  Command:     echo Hello World
  Priority:    5
  Max Retries: 3
  Timeout:     global default
  State:       pending
```

---

### Managing Workers

```bash
# Start 1 worker (default)
queuectl worker start

# Start 3 parallel workers
queuectl worker start --count 3

# List active workers
queuectl worker list

# Stop all workers gracefully
queuectl worker stop

# Stop a specific worker
queuectl worker stop --id worker-2
```

**Example `worker list` output:**
```
┌────────────┬───────┬────────┬─────────────────────┬───────────────┐
│ ID         │ PID   │ Status │ Started             │ Last Heartbeat│
├────────────┼───────┼────────┼─────────────────────┼───────────────┤
│ worker-1   │ 12345 │ active │ 7/17/2025, 3:00 PM  │ just now      │
│ worker-2   │ 12346 │ active │ 7/17/2025, 3:00 PM  │ 2s ago        │
│ worker-3   │ 12347 │ active │ 7/17/2025, 3:00 PM  │ 3s ago        │
└────────────┴───────┴────────┴─────────────────────┴───────────────┘
```

---

### Checking Status

```bash
queuectl status
```

**Example output:**
```
  ╔══════════════════════════════════╗
  ║       QueueCTL — Status          ║
  ╚══════════════════════════════════╝

  Job Summary:
  Total:          42
  Pending:        5
  Processing:     3
  Completed:      30
  Failed:         2
  Dead (DLQ):     2

  Active Workers:
  ● worker-1  PID: 12345  heartbeat: just now
  ● worker-2  PID: 12346  heartbeat: 2s ago

  Configuration:
  Max Retries:       3
  Backoff Base:      2
  Poll Interval:     1000ms
  Default Timeout:   30s
  Dashboard Port:    3000
```

---

### Listing Jobs

```bash
# List all jobs
queuectl list

# Filter by state
queuectl list --state pending
queuectl list --state failed
queuectl list --state completed

# Show output/error column
queuectl list --state failed --show-output

# Limit results
queuectl list --limit 20
```

---

### Dead Letter Queue (DLQ)

```bash
# View all dead jobs
queuectl dlq list

# Show with error details
queuectl dlq list --show-error

# Inspect a specific dead job (full output + error)
queuectl dlq inspect <job-id>

# Retry a single dead job
queuectl dlq retry <job-id>

# Retry ALL dead jobs at once
queuectl dlq retry-all
```

---

### Configuration

```bash
# Show all config
queuectl config get

# Get specific key
queuectl config get max-retries

# Update config
queuectl config set max-retries 5
queuectl config set backoff-base 3
queuectl config set poll-interval 500
queuectl config set default-timeout 60
queuectl config set default-priority 7

# Reset to defaults
queuectl config reset
```

**Available config keys:**

| Key | Default | Description |
|---|---|---|
| `max-retries` | `3` | Maximum retry attempts for failed jobs |
| `backoff-base` | `2` | Exponential backoff base (delay = base^attempts seconds) |
| `poll-interval` | `1000` | Worker poll interval in milliseconds |
| `dashboard-port` | `3000` | Web dashboard HTTP port |
| `default-timeout` | `30` | Default job timeout in seconds (0 = disabled) |
| `default-priority` | `5` | Default job priority (1–10) |

---

### Web Dashboard

```bash
# Start dashboard on default port (3000)
queuectl dashboard start

# Start on custom port
queuectl dashboard start --port 8080

# Check status
queuectl dashboard status

# Stop dashboard
queuectl dashboard stop
```

Then open http://localhost:3000 in your browser.

---

## 🏗️ Architecture Overview

QueueCTL uses a SQLite-backed job store, detached worker processes, and a small CLI surface to provide a reliable background job queue without external infrastructure. For a more detailed explanation, see [architecture.md](architecture.md) and [design.md](design.md).

### Project Structure

```
queuectl/
├── bin/
│   └── queuectl.js              ← CLI entry point (Commander.js)
├── src/
│   ├── db/
│   │   └── database.js          ← SQLite connection, WAL mode, schema
│   ├── config/
│   │   └── config.js            ← Config read/write from DB
│   ├── models/
│   │   └── job.js               ← Job CRUD operations
│   ├── core/
│   │   ├── backoff.js           ← Exponential backoff calculation
│   │   ├── executor.js          ← Shell command execution + timeout
│   │   └── queue.js             ← Atomic job claim/complete/fail logic
│   ├── worker-process.js        ← Standalone worker (background process)
│   ├── cli/commands/
│   │   ├── enqueue.js           ← queuectl enqueue
│   │   ├── worker.js            ← queuectl worker start|stop|list
│   │   ├── status.js            ← queuectl status
│   │   ├── list.js              ← queuectl list
│   │   ├── dlq.js               ← queuectl dlq *
│   │   ├── config.js            ← queuectl config *
│   │   └── dashboard.js         ← queuectl dashboard *
│   └── dashboard/
│       ├── server.js            ← Express REST API server
│       └── public/index.html    ← Real-time SPA dashboard
├── test/
│   └── test.js                  ← Integration test suite
└── README.md
```

### Job Lifecycle

```
                    ┌──────────┐
                    │  pending  │  ◄── created / DLQ-retried
                    └────┬─────┘
                         │  (worker claims job)
                         ▼
                    ┌────────────┐
                    │ processing │  (worker executing command)
                    └──────┬─────┘
               ┌───────────┴───────────┐
               │ success               │ failure
               ▼                       ▼
          ┌───────────┐          ┌─────────┐
          │ completed │          │  failed │  (attempts < max_retries)
          └───────────┘          └────┬────┘
                                      │  (backoff delay elapsed)
                                      │  ┌──────────────────────────────┐
                                      └──► back to pending (retry loop) │
                                         └──────────────────────────────┘
                                               │ (attempts >= max_retries)
                                               ▼
                                          ┌─────────┐
                                          │  dead   │  ← Dead Letter Queue
                                          └────┬────┘
                                               │  (dlq retry)
                                               └──► back to pending
```

### Concurrency & Locking

Workers run as **separate OS processes** (via `child_process.spawn` with `detached: true`). Race conditions are prevented using **SQLite exclusive transactions**:

```sql
BEGIN EXCLUSIVE;
  SELECT * FROM jobs WHERE state IN ('pending','failed') AND next_run_at <= ? 
  ORDER BY priority DESC, created_at ASC LIMIT 1;
  UPDATE jobs SET state='processing', worker_id=? ...;
COMMIT;
```

`BEGIN EXCLUSIVE` guarantees only one writer at a time, so two workers will never claim the same job. SQLite's **WAL mode** allows concurrent readers (CLI, dashboard) while writers work.

### Worker Heartbeat & Recovery

Each worker sends a heartbeat to the `workers` DB table every **5 seconds**. If a worker crashes without graceful shutdown, its heartbeat becomes stale (>30s old). The next active worker will detect this and reset the orphaned `processing` jobs back to `failed` for retry.

### Data Storage

All data lives in `~/.queuectl/queuectl.db` (SQLite). Two main tables:

**`jobs`** — stores all job data including state, command, output, error, retry metadata.

**`workers`** — tracks running worker processes with PID, status, and heartbeat timestamps.

**`config`** — key/value store for system configuration.

### Retry & Backoff

```
delay = backoff-base ^ attempts  (seconds)

Base=2, Attempt 1: 2^1 = 2s
Base=2, Attempt 2: 2^2 = 4s
Base=2, Attempt 3: 2^3 = 8s  → DLQ (if max-retries=3)
```

After max retries are exhausted, the job state transitions to `dead` and is accessible via `queuectl dlq list`.

---

## 🧠 Design Notes

The implementation follows a modular design centered around a durable job store and a small number of focused runtime components:

- The CLI layer in [bin/queuectl.js](bin/queuectl.js) and [src/cli/commands](src/cli/commands) exposes queue operations.
- The shared model in [src/models/job.js](src/models/job.js) validates input and persists jobs consistently.
- The queue core in [src/core/queue.js](src/core/queue.js) manages claim, completion, failure, recovery, and DLQ transitions.
- Workers in [src/worker-process.js](src/worker-process.js) poll for jobs, execute commands, and update heartbeat state.

For a deeper walkthrough of the architecture and design decisions, see [architecture.md](architecture.md) and [design.md](design.md).

---

## 🎨 Web Dashboard

The dashboard is a real-time SPA that auto-refreshes every **3 seconds**. Features:

- **Overview** — animated stat counters for all job states, active workers grid, recent jobs feed
- **All Jobs** — filterable table by state with job detail modal (click any ID)
- **Workers** — live heartbeat tracking with stale detection
- **DLQ** — view, inspect, and retry dead jobs
- **Configuration** — edit all config keys directly from the UI

---

## ⚙️ Assumptions & Trade-offs

| Decision | Rationale |
|---|---|
| **SQLite over file JSON** | WAL mode allows concurrent multi-worker reads + writes without corruption. ACID guarantees prevent duplicate processing. Much faster than JSON parsing on every poll. |
| **Separate OS processes for workers** | True parallelism for CPU-bound shell commands. Workers survive CLI exits. Simple spawn/kill management. Alternative (worker threads) would share memory but complicate I/O. |
| **Polling over push** | Workers poll the DB every ~1s. This avoids inter-process messaging complexity and is sufficiently low-latency for background jobs. Could add IPC signals as optimization. |
| **No job queue broker** | Using SQLite as the queue store (vs. Redis/RabbitMQ) keeps setup zero-dependency. Trade-off: max throughput ~100s of jobs/sec vs millions with Redis. Appropriate for this use case. |
| **`BEGIN EXCLUSIVE` transactions** | Prevents all duplicate processing. Slight write contention when many workers compete for few jobs. Alternative: row-level locking, but SQLite doesn't support it natively. |
| **Heartbeat-based stale detection** | 30s threshold gives ample time for workers under load. Jobs in `processing` state for workers with stale heartbeats are recovered on next worker's poll cycle. |
| **1-hour backoff cap** | `Math.pow(2, 100)` would be astronomical. Capped at 1 hour to keep jobs recoverable. |
| **Global config vs per-job** | `backoff-base` and `max-retries` can be set globally or per-job at enqueue time. This provides flexibility without over-complicating the schema. |

---

## 🧪 Testing Instructions

### Run the Test Suite

```bash
# Install dependencies first
npm install

# Run integration tests
npm test
# or
node test/test.js
```

**Test sections:**
1. Database & Job Model (createJob, getJob, listJobs, getJobStats)
2. Exponential Backoff (calculateDelay with various bases/attempts)
3. Queue Operations (claim, complete, fail, requeue)
4. Command Executor (success, failure, timeout, stdout capture)
5. Priority Queue (higher priority job claimed first)
6. Configuration (read/write/defaults)
7. Persistence (jobs survive module context)
8. Full Job Lifecycle (end-to-end: enqueue → claim → execute → DLQ → retry)

### Manual Validation Script

```bash
# Terminal 1: Start workers
queuectl worker start --count 2

# Terminal 2: Watch status live
watch -n 1 queuectl status    # (Linux/Mac)
# Windows: queuectl status (run repeatedly)

# Terminal 3: Enqueue test jobs
queuectl enqueue --command "echo Hello"
queuectl enqueue --command "echo Priority" --priority 9
queuectl enqueue --command "this-will-fail-xyz" --max-retries 2
queuectl enqueue --command "sleep 5" --timeout 2  # will timeout

# Watch jobs process
queuectl list

# Check DLQ after retries
queuectl dlq list --show-error

# Retry a dead job
queuectl dlq retry-all

# Start web dashboard
queuectl dashboard start
# Open: http://localhost:3000
```

### Validating Core Test Scenarios

| Scenario | How to Test |
|---|---|
| Basic job completes | `queuectl enqueue --command "echo ok"` → check `queuectl list --state completed` |
| Failed job retries with backoff | Enqueue invalid command, watch `attempts` increment in `queuectl list --state failed` |
| Move to DLQ | Set `max-retries 2`, enqueue invalid command, wait for it to reach `dead` |
| Multiple workers no overlap | Start 3 workers, enqueue 10 jobs, each job appears once in `completed` |
| Data persists after restart | Stop all workers, restart terminal, run `queuectl list` — jobs are still there |
| DLQ retry | `queuectl dlq retry <id>` moves job back to `pending` |

---

## 📹 Demo

> Record a short CLI demo and upload to Google Drive. Include the link here:
>
> **Demo Video:** [https://drive.google.com/file/d/1vSiodoTwJEVXePL3yeq2B3qSa7y8iMSp/view?usp=sharing]

---

## 📄 License

MIT © 2025 QueueCTL
