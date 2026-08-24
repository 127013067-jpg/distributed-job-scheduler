# Distributed Job Scheduler

A production-grade distributed asynchronous job scheduling and execution platform built on Node.js, Express, TypeScript, PostgreSQL, and React.

## System Overview

- **Storage & Locking Engine**: PostgreSQL 15+ with Prisma ORM using transactional `SELECT ... FOR UPDATE SKIP LOCKED` for atomic job claiming across distributed worker processes.
- **Worker System**: Standalone worker process model with local task concurrency semaphores, periodic heartbeats, modular handler registry, and graceful shutdown.
- **Reliability & Resilience**: Exponential/linear backoff retries with jitter, Dead Letter Queue (DLQ), Zombie Worker Reaper for crash recovery, and DAG workflow dependency validation.
- **Real-Time Observability**: WebSocket event stream (Socket.IO) powering live dashboard metrics, queue depth indicators, throughput charts, and execution log streams.

---

## Database Architecture & Setup

### Prerequisites
- PostgreSQL 14+ running locally or in a cloud instance (e.g. Supabase, Neon, Cloud SQL, Docker).
- Node.js 20+ and npm / bun.

### 1. Environment Configuration
Copy `.env.example` to `.env` and set your PostgreSQL connection string:

```bash
cp .env.example .env
```

Example `DATABASE_URL`:
```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/distributed_scheduler?schema=public"
```

### 2. Generate Prisma Client
```bash
npx prisma generate
# or
npm run db:generate
```

### 3. Run Database Migrations
Apply the initial migration schema:
```bash
npx prisma migrate dev --name init
# or
npm run db:migrate
```

For production deployments:
```bash
npx prisma migrate deploy
# or
npm run db:deploy
```

### 4. Seed Development Database
Populate the database with realistic organizations, projects, queues, workers, jobs, executions, and DAG dependencies:
```bash
npm run db:seed
```

### Default Seed Credentials
| Email | Password | Role | Description |
| :--- | :--- | :--- | :--- |
| `admin@distrib-scheduler.io` | `AdminPassword123!` | `OWNER` / `ADMIN` | Organization owner with full access |
| `engineer@distrib-scheduler.io` | `MemberPassword123!` | `MEMBER` | Team member with job submission access |

---

## Strategic Database Indexes

| Index Name / Fields | Purpose |
| :--- | :--- |
| `idx_jobs_poller_claim` `(queue_id, status, priority, scheduled_at)` | High-throughput `SELECT ... FOR UPDATE SKIP LOCKED` atomic job claiming. |
| `idx_jobs_scheduled_promotion` `(status, scheduled_at)` | Cron/Scheduler promotion of scheduled/delayed jobs to `QUEUED`. |
| `jobs_locked_by_worker_status_idx` `(locked_by_worker, status)` | Zombie Worker Reaper recovery of abandoned in-flight jobs. |
| `jobs_queue_id_idempotency_key_key` `(queue_id, idempotency_key)` | Deduplication preventing double-submission of sensitive tasks. |
| `workers_status_last_heartbeat_idx` `(status, last_heartbeat)` | Heartbeat monitoring and automated `HEALTHY` / `UNHEALTHY` / `OFFLINE` status detection. |
| `dead_letter_queue_entries_queue_id_created_at_idx` `(queue_id, created_at)` | DLQ triage, inspection, and pagination. |

---

## Available Scripts

- `npm run dev`: Launch development web application and live dashboard on port 3000.
- `npm run dev:server`: Launch Express API server backend with tsx.
- `npm run worker`: Start the standalone distributed worker node.
- `npm run worker:dev`: Start worker node in live watch mode.
- `npm run db:generate`: Generate Prisma Client types.
- `npm run db:migrate`: Run Prisma database migrations.
- `npm run db:seed`: Execute database seed script.
- `npm run db:studio`: Launch Prisma Studio visual database editor.
- `npm run build`: Compile frontend bundle and server.
- `npm run lint`: Check TypeScript types across backend, worker, and frontend.
