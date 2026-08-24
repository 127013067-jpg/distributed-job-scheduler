import request from 'supertest';
import crypto from 'crypto';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { Role, JobStatus, WorkerStatus, ExecutionStatus, RetryStrategy } from '../src/types/index.js';
import { registerAllHandlers } from '../worker/handlers/index.js';
import { RetryEngine } from '../src/modules/jobs/retry-engine.js';
import {
  classifyError,
  FailureClassification,
  PermanentError,
  ValidationError,
  TransientError,
  TimeoutError,
  WorkerCrashError,
} from '../src/modules/jobs/failure-classifier.js';
import { calculateRetryDelay, RetryPolicyConfig } from '../src/modules/retry-policies/retry-calculator.js';
import { ZombieReaper } from '../src/modules/workers/zombie-reaper.js';

async function runPhase6Tests() {
  console.log('\n=================================================================');
  console.log('STARTING PHASE 6 RELIABILITY, RETRIES, DLQ & RECOVERY TEST SUITE');
  console.log('=================================================================\n');

  const app = createApp();
  let passedCount = 0;
  let failedCount = 0;
  const failedTests: { name: string; error: string; stack?: string }[] = [];

  async function test(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`✅ [PASS] ${name}`);
      passedCount++;
    } catch (err: any) {
      console.error(`❌ [FAIL] ${name}`);
      console.error(`   Error: ${err.message}`);
      if (err.stack) console.error(`   Stack: ${err.stack}`);
      failedCount++;
      failedTests.push({ name, error: err.message, stack: err.stack });
    }
  }

  // Ensure standard worker handlers are registered
  registerAllHandlers();

  // Reset any active test state
  await prisma.job.updateMany({
    where: { status: { in: [JobStatus.QUEUED, JobStatus.CLAIMED, JobStatus.RUNNING] } },
    data: { status: JobStatus.CANCELLED },
  });

  // =========================================================================
  // 1. UNIT TESTS: FAILURE CLASSIFICATION
  // =========================================================================
  console.log('\n--- 1. UNIT TESTS: FAILURE CLASSIFICATION ---');

  await test('Unit: PermanentError and ValidationError classified as NON_RETRYABLE', async () => {
    const perm = classifyError(new PermanentError('Invalid business rule'));
    if (perm.isRetryable !== false || perm.classification !== FailureClassification.PERMANENT) {
      throw new Error(`Expected non-retryable permanent error, got: ${JSON.stringify(perm)}`);
    }

    const val = classifyError(new ValidationError('Payload missing field'));
    if (val.isRetryable !== false || val.classification !== FailureClassification.VALIDATION_ERROR) {
      throw new Error(`Expected non-retryable validation error, got: ${JSON.stringify(val)}`);
    }
  });

  await test('Unit: Timeout and WorkerCrash errors classified correctly', async () => {
    const timeout = classifyError(new TimeoutError('Job execution timed out after 30s'), { isTimeout: true });
    if (timeout.isRetryable !== true || timeout.classification !== FailureClassification.TIMEOUT) {
      throw new Error(`Expected transient timeout error, got: ${JSON.stringify(timeout)}`);
    }

    const crash = classifyError(new WorkerCrashError('Worker heartbeat lost'), { isCrash: true });
    if (crash.isRetryable !== true || crash.classification !== FailureClassification.WORKER_CRASH) {
      throw new Error(`Expected worker crash error, got: ${JSON.stringify(crash)}`);
    }
  });

  await test('Unit: Network and service errors classified as transient retryable', async () => {
    const netErr = classifyError(new Error('ECONNRESET connection reset by peer'));
    if (netErr.isRetryable !== true || netErr.classification !== FailureClassification.TRANSIENT) {
      throw new Error(`Expected transient network error, got: ${JSON.stringify(netErr)}`);
    }

    const unavailErr = classifyError(new Error('503 Service Unavailable downstream service down'));
    if (unavailErr.isRetryable !== true || unavailErr.classification !== FailureClassification.TRANSIENT) {
      throw new Error(`Expected service unavailable error, got: ${JSON.stringify(unavailErr)}`);
    }
  });

  // =========================================================================
  // 2. UNIT TESTS: RETRY POLICIES & BACKOFF MATHEMATICS
  // =========================================================================
  console.log('\n--- 2. UNIT TESTS: RETRY POLICIES & BACKOFF CALCULATIONS ---');

  await test('Unit: Fixed retry backoff calculates constant delays', async () => {
    const policy: RetryPolicyConfig = {
      strategy: RetryStrategy.FIXED,
      maxAttempts: 3,
      initialDelaySec: 10,
      maxDelaySec: 60,
      jitter: false,
    };

    const delay1 = calculateRetryDelay(policy, 1);
    const delay2 = calculateRetryDelay(policy, 2);
    const delay3 = calculateRetryDelay(policy, 3);

    if (delay1 !== 10000 || delay2 !== 10000 || delay3 !== 10000) {
      throw new Error(`Fixed backoff expected 10000ms each, got: ${delay1}, ${delay2}, ${delay3}`);
    }
  });

  await test('Unit: Linear retry backoff calculates linear progression (initial * attempt)', async () => {
    const policy: RetryPolicyConfig = {
      strategy: RetryStrategy.LINEAR,
      maxAttempts: 5,
      initialDelaySec: 2,
      maxDelaySec: 30,
      jitter: false,
    };

    const d1 = calculateRetryDelay(policy, 1); // 2 * 1 = 2s = 2000ms
    const d2 = calculateRetryDelay(policy, 2); // 2 * 2 = 4s = 4000ms
    const d3 = calculateRetryDelay(policy, 3); // 2 * 3 = 6s = 6000ms

    if (d1 !== 2000 || d2 !== 4000 || d3 !== 6000) {
      throw new Error(`Linear backoff incorrect: got ${d1}, ${d2}, ${d3}`);
    }
  });

  await test('Unit: Exponential retry backoff calculates powers of 2 (initial * 2^(attempt-1)) with cap', async () => {
    const policy: RetryPolicyConfig = {
      strategy: RetryStrategy.EXPONENTIAL,
      maxAttempts: 5,
      initialDelaySec: 1,
      maxDelaySec: 5, // 5 second cap
      jitter: false,
    };

    const d1 = calculateRetryDelay(policy, 1); // 1 * 2^0 = 1s = 1000ms
    const d2 = calculateRetryDelay(policy, 2); // 1 * 2^1 = 2s = 2000ms
    const d3 = calculateRetryDelay(policy, 3); // 1 * 2^2 = 4s = 4000ms
    const d4 = calculateRetryDelay(policy, 4); // 1 * 2^3 = 8s -> capped at 5000ms

    if (d1 !== 1000 || d2 !== 2000 || d3 !== 4000 || d4 !== 5000) {
      throw new Error(`Exponential backoff incorrect: got ${d1}, ${d2}, ${d3}, ${d4}`);
    }
  });

  await test('Unit: Full Jitter applies bounded factor [0.8, 1.2]', async () => {
    const policy: RetryPolicyConfig = {
      strategy: RetryStrategy.EXPONENTIAL,
      maxAttempts: 3,
      initialDelaySec: 4,
      maxDelaySec: 60,
      jitter: true,
    };

    // Base delay for attempt 2 is 4000 * 2^1 = 8000ms.
    // Jitter with factor 0.0 -> factor 0.8 * 8000 = 6400ms.
    // Jitter with factor 1.0 -> factor 1.2 * 8000 = 9600ms.
    // Jitter with factor 0.5 -> factor 1.0 * 8000 = 8000ms.
    const minDelay = calculateRetryDelay(policy, 2, { jitterFactor: 0.0 });
    const maxDelay = calculateRetryDelay(policy, 2, { jitterFactor: 1.0 });
    const midDelay = calculateRetryDelay(policy, 2, { jitterFactor: 0.5 });

    if (minDelay !== 6400 || maxDelay !== 9600 || midDelay !== 8000) {
      throw new Error(`Expected jittered delays [6400, 8000, 9600], got: [${minDelay}, ${midDelay}, ${maxDelay}]`);
    }
  });

  // =========================================================================
  // 3. INTEGRATION SETUP: USERS, ORGS, PROJECTS, QUEUES, RETRY POLICIES
  // =========================================================================
  console.log('\n--- 3. DATABASE SETUP FOR PHASE 6 INTEGRATION TESTS ---');

  const timestamp = Date.now();
  let ownerToken = '';
  let memberToken = '';
  let viewerToken = '';
  let orgId = '';
  let projectId = '';
  let testQueueId = '';
  let expRetryPolicyId = '';

  await test('Setup: Create test users and organization hierarchy', async () => {
    // 1. Owner
    const regOwner = await request(app).post('/api/auth/register').send({
      email: `p6-owner-${timestamp}@test.com`,
      password: 'Password123!',
      fullName: 'Phase 6 Owner',
      organizationName: `P6-Org-${timestamp}`,
    });
    ownerToken = regOwner.body.data.token;
    orgId = regOwner.body.data.organization.id;

    // 2. Member
    const memberEmail = `p6-member-${timestamp}@test.com`;
    const regMember = await request(app).post('/api/auth/register').send({
      email: memberEmail,
      password: 'Password123!',
      fullName: 'Phase 6 Member',
    });
    memberToken = regMember.body.data.token;

    // 3. Viewer
    const viewerEmail = `p6-viewer-${timestamp}@test.com`;
    const regViewer = await request(app).post('/api/auth/register').send({
      email: viewerEmail,
      password: 'Password123!',
      fullName: 'Phase 6 Viewer',
    });
    viewerToken = regViewer.body.data.token;

    // Add member and viewer to org
    await request(app)
      .post(`/api/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: 'MEMBER' });

    await request(app)
      .post(`/api/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: viewerEmail, role: 'VIEWER' });

    // Create Project
    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        organizationId: orgId,
        name: `Phase 6 Project ${timestamp}`,
      });
    projectId = projRes.body.data.id;

    // Create Exponential Retry Policy
    const policyRes = await request(app)
      .post('/api/retry-policies')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        projectId,
        name: 'Exp-3-Attempts',
        strategy: 'EXPONENTIAL',
        maxAttempts: 3,
        initialDelaySec: 2,
        maxDelaySec: 60,
        jitter: false,
      });
    expRetryPolicyId = policyRes.body.data.id;

    // Create Queue with retry policy
    const qRes = await request(app)
      .post('/api/queues')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        projectId,
        name: `p6-queue-${timestamp}`,
        retryPolicyId: expRetryPolicyId,
        concurrencyLimit: 5,
      });
    testQueueId = qRes.body.data.id;
  });

  // =========================================================================
  // 4. AUTOMATIC RETRY ENGINE & RETRY HISTORY TESTS
  // =========================================================================
  console.log('\n--- 4. AUTOMATIC RETRY ENGINE & HISTORY TESTS ---');

  let retryTestJobId = '';

  await test('Integration: Job failure triggers RetryEngine, schedules next attempt, records JobRetry', async () => {
    // Create a job in the queue
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        queueId: testQueueId,
        type: 'TEST_FAILURE',
        payload: { errorMessage: 'Transient connection timeout' },
        maxAttempts: 3,
      });

    retryTestJobId = createRes.body.data.id;

    // Create a worker in DB
    const worker = await prisma.worker.create({
      data: {
        id: crypto.randomUUID(),
        hostname: 'p6-test-worker-1',
        concurrency: 5,
        status: WorkerStatus.HEALTHY,
        lastHeartbeat: new Date(),
      },
    });

    // Simulate claim
    await prisma.job.update({
      where: { id: retryTestJobId },
      data: {
        status: JobStatus.CLAIMED,
        lockedByWorker: worker.id,
        attemptCount: 1,
        claimedAt: new Date(),
      },
    });

    const execution = await prisma.jobExecution.create({
      data: {
        jobId: retryTestJobId,
        workerId: worker.id,
        attemptNumber: 1,
        status: ExecutionStatus.RUNNING,
        startedAt: new Date(),
      },
    });

    // Handle failure via RetryEngine
    const result = await RetryEngine.handleJobFailure(
      retryTestJobId,
      execution.id,
      worker.id,
      new Error('Transient connection timeout'),
      { durationMs: 150 }
    );

    if (!result.canRetry) {
      throw new Error(`Expected retryable result, got canRetry: false`);
    }
    if (result.status !== JobStatus.SCHEDULED && result.status !== JobStatus.QUEUED) {
      throw new Error(`Expected SCHEDULED/QUEUED status, got: ${result.status}`);
    }
    if (result.delayMs < 1000) {
      throw new Error(`Expected delay > 1000ms for attempt 2, got: ${result.delayMs}ms`);
    }

    // Verify DB Job state
    const jobInDb = await prisma.job.findUnique({ where: { id: retryTestJobId } });
    if (!jobInDb || jobInDb.status !== result.status || jobInDb.lockedByWorker !== null) {
      throw new Error(`Job lock was not cleared or status mismatch`);
    }

    // Verify JobRetry table
    const retries = await prisma.jobRetry.findMany({ where: { jobId: retryTestJobId } });
    if (retries.length !== 1) {
      throw new Error(`Expected 1 JobRetry record, got: ${retries.length}`);
    }
    if (retries[0].attemptNumber !== 1 || retries[0].retryDelayMs !== result.delayMs) {
      throw new Error(`JobRetry record details incorrect: ${JSON.stringify(retries[0])}`);
    }

    // Verify execution status
    const execInDb = await prisma.jobExecution.findUnique({ where: { id: execution.id } });
    if (execInDb?.status !== ExecutionStatus.FAILED || execInDb.durationMs !== 150) {
      throw new Error(`JobExecution was not updated to FAILED: ${JSON.stringify(execInDb)}`);
    }
  });

  await test('Integration: GET /api/jobs/:id/retries returns accurate retry history', async () => {
    const res = await request(app)
      .get(`/api/jobs/${retryTestJobId}/retries`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`Failed to fetch job retries: ${JSON.stringify(res.body)}`);
    }

    const list = res.body.data;
    if (!Array.isArray(list) || list.length !== 1) {
      throw new Error(`Expected 1 retry record in API response, got: ${list.length}`);
    }
    if (list[0].attemptNumber !== 1 || !list[0].nextAttemptAt) {
      throw new Error(`Retry record missing attemptNumber or nextAttemptAt`);
    }
  });

  await test('Integration: Non-retryable PermanentError transitions immediately to DLQ', async () => {
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        queueId: testQueueId,
        type: 'TEST_FAILURE',
        payload: { errorType: 'PERMANENT', errorMessage: 'Fatal unrecoverable schema validation error' },
        maxAttempts: 5,
      });

    const permJobId = createRes.body.data.id;

    // Simulate worker failure with permanent error
    const result = await RetryEngine.handleJobFailure(
      permJobId,
      null,
      'test-worker-perm',
      new PermanentError('Fatal unrecoverable schema validation error')
    );

    if (result.canRetry !== false || result.dlq !== true || result.status !== JobStatus.DLQ) {
      throw new Error(`Permanent error should have transitioned directly to DLQ, got: ${JSON.stringify(result)}`);
    }

    // Verify DLQ entry in database
    const dlqEntry = await prisma.deadLetterQueueEntry.findUnique({
      where: { jobId: permJobId },
    });

    if (!dlqEntry) {
      throw new Error('DLQ entry was not created for permanent error');
    }
    if (dlqEntry.reason !== FailureClassification.PERMANENT) {
      throw new Error(`DLQ reason mismatch: ${dlqEntry.reason}`);
    }
  });

  await test('Integration: Job exhaustion on final attempt moves job to DLQ', async () => {
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        queueId: testQueueId,
        type: 'TEST_FAILURE',
        payload: { errorMessage: 'Flaky network error' },
        maxAttempts: 2,
      });

    const exhaustJobId = createRes.body.data.id;

    // Attempt 1 (attemptCount = 1 -> retry allowed)
    await prisma.job.update({
      where: { id: exhaustJobId },
      data: { attemptCount: 1 },
    });
    const res1 = await RetryEngine.handleJobFailure(
      exhaustJobId,
      null,
      'test-worker-1',
      new Error('Flaky network error')
    );
    if (!res1.canRetry) {
      throw new Error('Attempt 1 of 2 should be retryable');
    }

    // Attempt 2 (attemptCount = 2 -> reaches maxAttempts of 2 -> DLQ)
    await prisma.job.update({
      where: { id: exhaustJobId },
      data: { attemptCount: 2 },
    });
    const res2 = await RetryEngine.handleJobFailure(
      exhaustJobId,
      null,
      'test-worker-1',
      new Error('Flaky network error')
    );

    if (res2.canRetry !== false || res2.dlq !== true || res2.status !== JobStatus.DLQ) {
      throw new Error(`Expected DLQ upon retry exhaustion, got: ${JSON.stringify(res2)}`);
    }

    // Verify DLQ Entry created
    const dlq = await prisma.deadLetterQueueEntry.findUnique({
      where: { jobId: exhaustJobId },
    });
    if (!dlq || dlq.attemptCount !== 2) {
      throw new Error(`Expected DLQ entry with attemptCount: 2, got: ${JSON.stringify(dlq)}`);
    }
  });

  // =========================================================================
  // 5. DEAD LETTER QUEUE (DLQ) API & LIFECYCLE TESTS
  // =========================================================================
  console.log('\n--- 5. DEAD LETTER QUEUE (DLQ) API & LIFECYCLE TESTS ---');

  let dlqTestEntryId = '';
  let dlqJobId = '';

  await test('Integration: GET /api/dlq lists DLQ entries with pagination and filtering', async () => {
    const res = await request(app)
      .get(`/api/dlq?projectId=${projectId}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`GET /api/dlq failed: ${JSON.stringify(res.body)}`);
    }

    const items = res.body.data;
    const total = res.body.meta?.total;
    if (!Array.isArray(items) || items.length === 0 || !total) {
      throw new Error(`Expected non-empty DLQ items list, got items: ${JSON.stringify(items)}, meta: ${JSON.stringify(res.body.meta)}`);
    }

    dlqTestEntryId = items[0].id;
    dlqJobId = items[0].job.id;
  });

  await test('Integration: GET /api/dlq/:id returns full DLQ entry details with job info', async () => {
    const res = await request(app)
      .get(`/api/dlq/${dlqTestEntryId}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`GET /api/dlq/:id failed: ${JSON.stringify(res.body)}`);
    }

    const entry = res.body.data;
    if (entry.id !== dlqTestEntryId || !entry.job || !entry.queue) {
      throw new Error(`DLQ entry payload missing required job/queue relations`);
    }
  });

  await test('Integration: RBAC enforcement on DLQ management (VIEWER forbidden from retry/delete)', async () => {
    // VIEWER retry -> 403
    const viewerRetryRes = await request(app)
      .post(`/api/dlq/${dlqTestEntryId}/retry`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ resetAttempts: true });

    if (viewerRetryRes.status !== 403) {
      throw new Error(`Expected 403 for VIEWER role on DLQ retry, got: ${viewerRetryRes.status}`);
    }

    // VIEWER delete -> 403
    const viewerDelRes = await request(app)
      .delete(`/api/dlq/${dlqTestEntryId}`)
      .set('Authorization', `Bearer ${viewerToken}`);

    if (viewerDelRes.status !== 403) {
      throw new Error(`Expected 403 for VIEWER role on DLQ delete, got: ${viewerDelRes.status}`);
    }
  });

  await test('Integration: POST /api/dlq/:id/retry re-queues job and deletes DLQ entry', async () => {
    const res = await request(app)
      .post(`/api/dlq/${dlqTestEntryId}/retry`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ resetAttempts: true, delayMs: 0 });

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`DLQ retry request failed: ${JSON.stringify(res.body)}`);
    }

    // Verify job is back in QUEUED state with reset attempt count
    const jobInDb = await prisma.job.findUnique({ where: { id: dlqJobId } });
    if (!jobInDb || jobInDb.status !== JobStatus.QUEUED || jobInDb.attemptCount !== 0) {
      throw new Error(`Job was not re-queued cleanly: ${JSON.stringify(jobInDb)}`);
    }

    // Verify DLQ entry is deleted
    const dlqInDb = await prisma.deadLetterQueueEntry.findUnique({ where: { id: dlqTestEntryId } });
    if (dlqInDb !== null) {
      throw new Error(`DLQ entry should have been removed after retry, but still exists`);
    }
  });

  await test('Integration: DELETE /api/dlq/:id removes DLQ entry and cancels job', async () => {
    // Create another DLQ entry to test deletion
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        queueId: testQueueId,
        type: 'TEST_FAILURE',
        payload: { errorType: 'PERMANENT', errorMessage: 'Obsolete job to be deleted' },
        maxAttempts: 1,
      });

    const delJobId = createRes.body.data.id;
    await RetryEngine.handleJobFailure(delJobId, null, 'worker-del', new PermanentError('Obsolete job'));

    const dlqEntry = await prisma.deadLetterQueueEntry.findUnique({ where: { jobId: delJobId } });
    if (!dlqEntry) throw new Error('Failed to create DLQ entry for deletion test');

    const res = await request(app)
      .delete(`/api/dlq/${dlqEntry.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`DELETE /api/dlq/:id failed: ${JSON.stringify(res.body)}`);
    }

    // Check job is CANCELLED
    const job = await prisma.job.findUnique({ where: { id: delJobId } });
    if (job?.status !== JobStatus.CANCELLED) {
      throw new Error(`Job status expected CANCELLED, got: ${job?.status}`);
    }

    // Check DLQ entry removed
    const dlqRemoved = await prisma.deadLetterQueueEntry.findUnique({ where: { id: dlqEntry.id } });
    if (dlqRemoved !== null) {
      throw new Error('DLQ entry was not deleted');
    }
  });

  // =========================================================================
  // 6. ZOMBIE WORKER DETECTION & ABANDONED JOB RECOVERY TESTS
  // =========================================================================
  console.log('\n--- 6. ZOMBIE WORKER DETECTION & ABANDONED JOB RECOVERY TESTS ---');

  await test('Integration: ZombieReaper marks unresponsive workers UNHEALTHY', async () => {
    // Create a dead worker whose heartbeat was 30 seconds ago
    const staleHeartbeat = new Date(Date.now() - 30000);
    const zombieWorker = await prisma.worker.create({
      data: {
        id: crypto.randomUUID(),
        hostname: 'zombie-node-1',
        concurrency: 5,
        status: WorkerStatus.HEALTHY,
        lastHeartbeat: staleHeartbeat,
      },
    });

    // Run reap with 15s threshold
    const reapResult = await ZombieReaper.reap({ heartbeatTimeoutMs: 15000 });

    if (!reapResult.zombieWorkerIds.includes(zombieWorker.id)) {
      throw new Error(`Zombie worker ${zombieWorker.id} was not identified by reaper`);
    }

    // Verify worker in DB is UNHEALTHY
    const workerInDb = await prisma.worker.findUnique({ where: { id: zombieWorker.id } });
    if (workerInDb?.status !== WorkerStatus.UNHEALTHY) {
      throw new Error(`Worker status expected UNHEALTHY, got: ${workerInDb?.status}`);
    }
  });

  await test('Integration: ZombieReaper recovers abandoned jobs and re-queues them via RetryEngine', async () => {
    // Create dead worker
    const staleHeartbeat = new Date(Date.now() - 25000);
    const deadWorker = await prisma.worker.create({
      data: {
        id: crypto.randomUUID(),
        hostname: 'crashed-worker-recovery-test',
        concurrency: 5,
        status: WorkerStatus.HEALTHY,
        lastHeartbeat: staleHeartbeat,
        activeJobs: 1,
      },
    });

    // Create job assigned to this dead worker in RUNNING status
    const abandonedJob = await prisma.job.create({
      data: {
        queueId: testQueueId,
        type: 'TEST_SUCCESS',
        payload: { task: 'critical-report' },
        status: JobStatus.RUNNING,
        lockedByWorker: deadWorker.id,
        attemptCount: 1,
        maxAttempts: 3,
        scheduledAt: new Date(),
        claimedAt: new Date(Date.now() - 20000),
        startedAt: new Date(Date.now() - 20000),
      },
    });

    const abandonedExec = await prisma.jobExecution.create({
      data: {
        jobId: abandonedJob.id,
        workerId: deadWorker.id,
        attemptNumber: 1,
        status: ExecutionStatus.RUNNING,
        startedAt: new Date(Date.now() - 20000),
      },
    });

    // Run reaper
    const reapResult = await ZombieReaper.reap({ heartbeatTimeoutMs: 15000 });

    if (!reapResult.recoveredJobIds.includes(abandonedJob.id)) {
      throw new Error(`Abandoned job ${abandonedJob.id} was not recovered`);
    }

    // Verify job is re-scheduled or re-queued and no longer locked by dead worker
    const recoveredJob = await prisma.job.findUnique({ where: { id: abandonedJob.id } });
    if (!recoveredJob) throw new Error('Recovered job not found');
    if (recoveredJob.lockedByWorker !== null) {
      throw new Error(`Job still locked by worker: ${recoveredJob.lockedByWorker}`);
    }
    if (recoveredJob.status !== JobStatus.SCHEDULED && recoveredJob.status !== JobStatus.QUEUED) {
      throw new Error(`Job status expected SCHEDULED/QUEUED, got: ${recoveredJob.status}`);
    }

    // Verify execution marked FAILED due to worker crash
    const execInDb = await prisma.jobExecution.findUnique({ where: { id: abandonedExec.id } });
    if (execInDb?.status !== ExecutionStatus.FAILED || !execInDb.errorMessage?.includes('heartbeat')) {
      throw new Error(`Execution not marked failed with crash message: ${JSON.stringify(execInDb)}`);
    }

    // Verify dead worker activeJobs decremented
    const workerInDb = await prisma.worker.findUnique({ where: { id: deadWorker.id } });
    if (workerInDb?.activeJobs !== 0) {
      throw new Error(`Worker activeJobs expected 0, got: ${workerInDb?.activeJobs}`);
    }
  });

  await test('Integration: Concurrent ZombieReaper execution executes safely without race conditions', async () => {
    // Create dead worker
    const deadWorker = await prisma.worker.create({
      data: {
        id: crypto.randomUUID(),
        hostname: 'concurrent-crash-worker',
        concurrency: 5,
        status: WorkerStatus.HEALTHY,
        lastHeartbeat: new Date(Date.now() - 30000),
        activeJobs: 3,
      },
    });

    // Create 3 abandoned jobs
    const jobs = await Promise.all([1, 2, 3].map((i) =>
      prisma.job.create({
        data: {
          queueId: testQueueId,
          type: 'TEST_SUCCESS',
          payload: { batchItem: i },
          status: JobStatus.RUNNING,
          lockedByWorker: deadWorker.id,
          attemptCount: 1,
          maxAttempts: 3,
          scheduledAt: new Date(),
        },
      })
    ));

    // Run 3 reapers in parallel
    const results = await Promise.all([
      ZombieReaper.reap({ heartbeatTimeoutMs: 15000 }),
      ZombieReaper.reap({ heartbeatTimeoutMs: 15000 }),
      ZombieReaper.reap({ heartbeatTimeoutMs: 15000 }),
    ]);

    const totalRecoveredAcrossAllReapers = results.reduce((sum, r) => sum + r.recoveredJobsCount, 0);
    if (totalRecoveredAcrossAllReapers !== 3) {
      throw new Error(`Expected exactly 3 total recoveries across reapers, got: ${totalRecoveredAcrossAllReapers}`);
    }

    // Verify each job is now unlocked
    for (const j of jobs) {
      const check = await prisma.job.findUnique({ where: { id: j.id } });
      if (check?.lockedByWorker !== null) {
        throw new Error(`Job ${j.id} was not unlocked`);
      }
    }
  });

  // =========================================================================
  // 7. RELIABILITY METRICS API TESTS
  // =========================================================================
  console.log('\n--- 7. RELIABILITY METRICS API TESTS ---');

  await test('Integration: GET /api/metrics/reliability returns complete reliability telemetry', async () => {
    const res = await request(app)
      .get('/api/metrics/reliability')
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200 || !res.body.success) {
      throw new Error(`GET /api/metrics/reliability failed: ${JSON.stringify(res.body)}`);
    }

    const m = res.body.data;
    if (typeof m.retryCount !== 'number' || typeof m.dlqCount !== 'number') {
      throw new Error(`Metrics response missing retryCount or dlqCount: ${JSON.stringify(m)}`);
    }
    if (typeof m.retrySuccessRate !== 'number' || typeof m.retryFailureRate !== 'number') {
      throw new Error(`Metrics response missing retrySuccessRate or retryFailureRate`);
    }
    if (typeof m.workerFailuresCount !== 'number' || typeof m.abandonedJobsCount !== 'number') {
      throw new Error(`Metrics response missing worker/abandoned stats`);
    }
    if (typeof m.averageAttemptsPerCompletedJob !== 'number') {
      throw new Error(`Metrics response missing averageAttemptsPerCompletedJob`);
    }

    console.log('   Metrics payload sample:', {
      retryCount: m.retryCount,
      dlqCount: m.dlqCount,
      workerFailures: m.workerFailuresCount,
      recoveredJobs: m.recoveredJobsCount,
      avgAttempts: m.averageAttemptsPerCompletedJob,
    });
  });

  // =========================================================================
  // TEST SUMMARY
  // =========================================================================
  console.log('\n========================================');
  console.log(`PHASE 6 TEST RESULTS: ${passedCount} PASSED, ${failedCount} FAILED`);
  console.log('========================================\n');

  if (failedCount > 0) {
    console.error('Failed test details:');
    failedTests.forEach((f) => {
      console.error(`- ${f.name}: ${f.error}`);
    });
    process.exit(1);
  }
}

runPhase6Tests()
  .then(() => {
    console.log('Phase 6 Test suite execution finished successfully.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Fatal unhandled error during Phase 6 tests:', err);
    process.exit(1);
  });
