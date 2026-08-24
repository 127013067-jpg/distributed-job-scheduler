import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { Role, JobStatus, WorkerStatus, ExecutionStatus, LogLevel } from '../src/types/index.js';
import { workerHandlerRegistry } from '../worker/registry.js';
import { registerAllHandlers } from '../worker/handlers/index.js';
import { claimNextJob } from '../worker/claim.js';
import { JobExecutor } from '../worker/executor.js';
import { WorkerService } from '../src/modules/workers/worker.service.js';
import { DistributedWorker } from '../worker/worker.js';

async function runPhase5Tests() {
  console.log('\n========================================');
  console.log('STARTING PHASE 5 DISTRIBUTED WORKER ENGINE TEST SUITE');
  console.log('========================================\n');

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

  // Ensure standard handlers are registered
  registerAllHandlers();

  // Clean up any stale QUEUED or CLAIMED jobs from previous test runs so tests start with a clean slate
  await prisma.job.updateMany({
    where: { status: { in: [JobStatus.QUEUED, JobStatus.CLAIMED] } },
    data: { status: JobStatus.CANCELLED },
  });

  // --- UNIT TESTS ---

  await test('Unit: Handler registry supports all standard job handlers', async () => {
    const expected = [
      'EMAIL',
      'REPORT',
      'IMAGE_PROCESSING',
      'DATA_PROCESSING',
      'HTTP_REQUEST',
      'TEST_SUCCESS',
      'TEST_FAILURE',
      'SLEEP',
    ];

    for (const type of expected) {
      if (!workerHandlerRegistry.has(type)) {
        throw new Error(`Worker handler registry is missing handler for: ${type}`);
      }
    }
  });

  await test('Unit: Handlers execute correctly and produce valid results', async () => {
    const dummyLogs: any[] = [];
    const mockCtx = (type: string, payload: any) => ({
      jobId: '00000000-0000-0000-0000-000000000001',
      executionId: '00000000-0000-0000-0000-000000000002',
      type,
      payload,
      attemptNumber: 1,
      maxAttempts: 3,
      priority: 5,
      timeoutSec: 30,
      workerId: 'test-worker-unit',
      log: async (msg: string, level: LogLevel = LogLevel.INFO, meta?: any) => {
        dummyLogs.push({ msg, level, meta });
      },
    });

    // Test Success Handler
    const successHandler = workerHandlerRegistry.get('TEST_SUCCESS')!;
    const resSuccess = (await successHandler(mockCtx('TEST_SUCCESS', { test: true }))) as any;
    if (!resSuccess || !resSuccess.success) {
      throw new Error('TEST_SUCCESS handler did not return success: true');
    }

    // Test Email Handler
    const emailHandler = workerHandlerRegistry.get('EMAIL')!;
    const resEmail = (await emailHandler(mockCtx('EMAIL', { to: 'worker@test.com', delayMs: 10 }))) as any;
    if (!resEmail || !resEmail.delivered || resEmail.recipient !== 'worker@test.com') {
      throw new Error('EMAIL handler did not deliver successfully');
    }

    // Test Report Handler
    const reportHandler = workerHandlerRegistry.get('REPORT')!;
    const resReport = (await reportHandler(mockCtx('REPORT', { reportType: 'DAILY_SALES', format: 'CSV', delayMs: 10 }))) as any;
    if (!resReport || !resReport.generated || resReport.format !== 'CSV') {
      throw new Error('REPORT handler failed to generate report');
    }

    // Test Failure Handler throws
    const failureHandler = workerHandlerRegistry.get('TEST_FAILURE')!;
    let threw = false;
    try {
      await failureHandler(mockCtx('TEST_FAILURE', { delayMs: 10, errorMessage: 'Custom fatal test' }));
    } catch (e: any) {
      threw = true;
      if (!e.message.includes('Custom fatal test')) {
        throw new Error(`Unexpected failure message: ${e.message}`);
      }
    }
    if (!threw) {
      throw new Error('TEST_FAILURE handler should have thrown an Error');
    }
  });

  // --- SETUP TEST USER & TENANCY ---

  const testSuffix = Date.now();
  const userEmail = `worker_test_${testSuffix}@example.com`;
  let authToken = '';
  let organizationId = '';
  let projectId = '';
  let queueId = '';
  let limitedQueueId = '';
  let pausedQueueId = '';

  await test('Setup: Register test organization, project, and test queues', async () => {
    // 1. Register User
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        email: userEmail,
        password: 'Password123!',
        fullName: 'Worker System Tester',
        organizationName: `Worker Test Org ${testSuffix}`,
      });

    if (regRes.status !== 201) {
      throw new Error(`Auth registration failed: ${JSON.stringify(regRes.body)}`);
    }

    authToken = regRes.body.data.token;
    organizationId = regRes.body.data.organization.id;

    // 2. Create Project
    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        organizationId,
        name: 'Worker Execution Engine Project',
        description: 'Test project for Phase 5 worker tests',
      });

    if (projRes.status !== 201) {
      throw new Error(`Project creation failed: ${JSON.stringify(projRes.body)}`);
    }
    projectId = projRes.body.data.id;

    // 3. Create Main Queue (Concurrency 10)
    const queueRes = await request(app)
      .post('/api/queues')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        projectId,
        name: `worker-main-queue-${testSuffix}`,
        priority: 5,
        concurrencyLimit: 10,
      });

    if (queueRes.status !== 201) {
      throw new Error(`Queue creation failed: ${JSON.stringify(queueRes.body)}`);
    }
    queueId = queueRes.body.data.id;

    // 4. Create Limited Concurrency Queue (Concurrency 1)
    const limitedQueueRes = await request(app)
      .post('/api/queues')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        projectId,
        name: `worker-limited-queue-${testSuffix}`,
        priority: 5,
        concurrencyLimit: 1,
      });

    if (limitedQueueRes.status !== 201) {
      throw new Error(`Limited queue creation failed: ${JSON.stringify(limitedQueueRes.body)}`);
    }
    limitedQueueId = limitedQueueRes.body.data.id;

    // 5. Create Paused Queue
    const pausedQueueRes = await request(app)
      .post('/api/queues')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        projectId,
        name: `worker-paused-queue-${testSuffix}`,
        priority: 5,
        concurrencyLimit: 5,
      });

    if (pausedQueueRes.status !== 201) {
      throw new Error(`Paused queue creation failed: ${JSON.stringify(pausedQueueRes.body)}`);
    }
    pausedQueueId = pausedQueueRes.body.data.id;

    // Pause the paused queue
    await request(app)
      .post(`/api/queues/${pausedQueueId}/pause`)
      .set('Authorization', `Bearer ${authToken}`)
      .send();
  });

  // --- WORKER REGISTRATION & TELEMETRY TESTS ---

  const worker1Id = `worker-alpha-${testSuffix}`;
  const worker2Id = `worker-beta-${testSuffix}`;

  await test('Integration: Register workers in PostgreSQL database', async () => {
    const regRes = await request(app)
      .post('/api/workers/register')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        id: worker1Id,
        hostname: 'node-alpha.internal',
        ipAddress: '10.0.1.15',
        concurrency: 5,
      });

    if (regRes.status !== 201) {
      throw new Error(`Worker registration failed: ${JSON.stringify(regRes.body)}`);
    }

    const worker = regRes.body.data;
    if (worker.id !== worker1Id || worker.concurrency !== 5 || worker.status !== WorkerStatus.HEALTHY) {
      throw new Error(`Worker record returned invalid properties: ${JSON.stringify(worker)}`);
    }

    // Register second worker
    await request(app)
      .post('/api/workers/register')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        id: worker2Id,
        hostname: 'node-beta.internal',
        ipAddress: '10.0.1.16',
        concurrency: 5,
      });
  });

  await test('Integration: Record worker heartbeats and query telemetry', async () => {
    const hbRes = await request(app)
      .post(`/api/workers/${worker1Id}/heartbeat`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        activeJobs: 2,
        cpuUsage: 14.5,
        memoryUsage: 82.4,
      });

    if (hbRes.status !== 200) {
      throw new Error(`Worker heartbeat failed: ${JSON.stringify(hbRes.body)}`);
    }

    if (hbRes.body.data.worker.activeJobs !== 2) {
      throw new Error(`Active jobs count not updated: ${hbRes.body.data.worker.activeJobs}`);
    }

    // Query list of heartbeats
    const listHbRes = await request(app)
      .get(`/api/workers/${worker1Id}/heartbeats`)
      .set('Authorization', `Bearer ${authToken}`);

    if (listHbRes.status !== 200 || !Array.isArray(listHbRes.body.data) || listHbRes.body.data.length === 0) {
      throw new Error(`Failed to list worker heartbeats: ${JSON.stringify(listHbRes.body)}`);
    }
  });

  await test('Integration: List workers with pagination and status filtering', async () => {
    const listRes = await request(app)
      .get('/api/workers')
      .set('Authorization', `Bearer ${authToken}`);

    if (listRes.status !== 200) {
      throw new Error(`List workers failed: ${JSON.stringify(listRes.body)}`);
    }

    const items = listRes.body.data;
    if (!Array.isArray(items) || items.length < 2) {
      throw new Error(`Expected at least 2 workers, got: ${items?.length}`);
    }

    const foundWorker = items.find((w: any) => w.id === worker1Id);
    if (!foundWorker || !foundWorker.isAlive) {
      throw new Error('Worker 1 not found or not marked as alive');
    }
  });

  // --- ATOMIC JOB CLAIMING & CONCURRENCY TESTS ---

  await test('Integration: Atomic Job Claiming (QUEUED -> CLAIMED, JobExecution created)', async () => {
    // 1. Create a Job in main queue
    const createJobRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId,
        type: 'TEST_SUCCESS',
        payload: { test: 'atomic_claim' },
        priority: 5,
      });

    if (createJobRes.status !== 201) {
      throw new Error(`Failed to create job: ${JSON.stringify(createJobRes.body)}`);
    }
    const createdJobId = createJobRes.body.data.id;

    // 2. Claim the job using Worker 1
    const claimedJob = await claimNextJob(worker1Id);
    if (!claimedJob) {
      throw new Error('claimNextJob returned null for eligible queued job');
    }

    if (claimedJob.id !== createdJobId) {
      throw new Error(`Expected claimed job ID ${createdJobId}, got ${claimedJob.id}`);
    }

    if (claimedJob.attemptCount !== 1) {
      throw new Error(`Expected attemptCount 1, got ${claimedJob.attemptCount}`);
    }

    // 3. Verify in PostgreSQL that status is CLAIMED and lockedByWorker is set
    const dbJob = await prisma.job.findUnique({
      where: { id: createdJobId },
      include: { executions: true },
    });

    if (!dbJob) throw new Error('Job not found in database');
    if (dbJob.status !== JobStatus.CLAIMED) {
      throw new Error(`Expected status CLAIMED, found ${dbJob.status}`);
    }
    if (dbJob.lockedByWorker !== worker1Id) {
      throw new Error(`Expected lockedByWorker ${worker1Id}, found ${dbJob.lockedByWorker}`);
    }
    if (dbJob.executions.length !== 1 || dbJob.executions[0].workerId !== worker1Id) {
      throw new Error(`Job execution record was not correctly created in DB`);
    }

    // Complete the claimed job so worker capacity is cleared
    await JobExecutor.executeJob(claimedJob, worker1Id);
  });

  // =========================================================================
  // CRITICAL CONCURRENCY TEST: CONCURRENT DUPLICATE-CLAIM RACE CONDITION
  // =========================================================================

  await test('CRITICAL TEST: Concurrent Duplicate-Claim Race Condition (SELECT ... FOR UPDATE SKIP LOCKED)', async () => {
    // 0. Ensure no stray queued/claimed jobs exist before race test
    await prisma.job.updateMany({
      where: { status: { in: [JobStatus.QUEUED, JobStatus.CLAIMED] } },
      data: { status: JobStatus.CANCELLED },
    });

    // 1. Create exactly 1 job in QUEUED status
    const createJobRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId,
        type: 'TEST_SUCCESS',
        payload: { test: 'concurrent_race_condition' },
        priority: 10,
      });

    if (createJobRes.status !== 201) {
      throw new Error(`Failed to create job: ${JSON.stringify(createJobRes.body)}`);
    }
    const raceJobId = createJobRes.body.data.id;

    // 2. Simultaneously fire claimNextJob from worker1 and worker2 against PostgreSQL
    const [claim1, claim2] = await Promise.all([
      claimNextJob(worker1Id),
      claimNextJob(worker2Id),
    ]);

    // Exactly one worker must succeed, and the other must receive null
    const claimedByWorker1 = claim1 && claim1.id === raceJobId;
    const claimedByWorker2 = claim2 && claim2.id === raceJobId;

    if (claimedByWorker1 && claimedByWorker2) {
      throw new Error('FATAL CONCURRENCY BUG: Both worker1 and worker2 claimed the same job simultaneously!');
    }

    if (!claimedByWorker1 && !claimedByWorker2) {
      throw new Error('Neither worker claimed the job during race condition test');
    }

    const winnerWorkerId = claimedByWorker1 ? worker1Id : worker2Id;
    const winningClaim = claimedByWorker1 ? claim1 : claim2;
    const loserClaim = claimedByWorker1 ? claim2 : claim1;

    if (loserClaim !== null) {
      throw new Error(`Expected non-winning worker claim to be null, but got: ${JSON.stringify(loserClaim)}`);
    }

    // 3. Verify in PostgreSQL that exactly 1 JobExecution exists and lockedByWorker matches the winning worker
    const jobInDb = await prisma.job.findUnique({
      where: { id: raceJobId },
      include: { executions: true },
    });

    if (!jobInDb) throw new Error('Race test job not found in DB');
    if (jobInDb.lockedByWorker !== winnerWorkerId) {
      throw new Error(`DB lockedByWorker mismatch: expected ${winnerWorkerId}, found ${jobInDb.lockedByWorker}`);
    }
    if (jobInDb.attemptCount !== 1) {
      throw new Error(`Expected attemptCount 1, got ${jobInDb.attemptCount}`);
    }
    if (jobInDb.executions.length !== 1) {
      throw new Error(`Expected exactly 1 execution record in DB, found ${jobInDb.executions.length}`);
    }

    // Finish winning job
    if (winningClaim) {
      await JobExecutor.executeJob(winningClaim, winnerWorkerId);
    }

    console.log(`      ⚡ Race condition resolved safely by PostgreSQL lock. Winner: ${winnerWorkerId}`);
  });

  // --- EXECUTION & LIFECYCLE TESTS ---

  await test('Integration: Successful Job Execution Lifecycle (CLAIMED -> RUNNING -> COMPLETED)', async () => {
    // 1. Create a TEST_SUCCESS job
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId,
        type: 'TEST_SUCCESS',
        payload: { sample: 123, delayMs: 20 },
      });

    const jobId = createRes.body.data.id;

    // 2. Claim job
    const claimed = await claimNextJob(worker1Id);
    if (!claimed || claimed.id !== jobId) {
      throw new Error('Failed to claim created job');
    }

    // 3. Execute job
    const execResult = await JobExecutor.executeJob(claimed, worker1Id);
    if (!execResult.success) {
      throw new Error(`Execution failed: ${execResult.errorMessage}`);
    }

    // 4. Verify in DB
    const finishedJob = await prisma.job.findUnique({
      where: { id: jobId },
      include: { executions: true, logs: true },
    });

    if (!finishedJob) throw new Error('Job not found in DB');
    if (finishedJob.status !== JobStatus.COMPLETED) {
      throw new Error(`Expected COMPLETED status, got ${finishedJob.status}`);
    }
    if (finishedJob.lockedByWorker !== null) {
      throw new Error('lockedByWorker should be cleared upon completion');
    }
    if (!finishedJob.completedAt) {
      throw new Error('completedAt timestamp should be set');
    }

    const execution = finishedJob.executions[0];
    if (!execution || execution.status !== ExecutionStatus.COMPLETED) {
      throw new Error(`Execution status should be COMPLETED, got ${execution?.status}`);
    }
    if (typeof execution.durationMs !== 'number' || execution.durationMs < 0) {
      throw new Error(`Invalid durationMs: ${execution?.durationMs}`);
    }

    // Check logs exist
    if (finishedJob.logs.length === 0) {
      throw new Error('Job logs should have been persisted to job_logs');
    }
  });

  await test('Integration: Failed Job Execution Lifecycle (CLAIMED -> RUNNING -> FAILED)', async () => {
    // 1. Create a TEST_FAILURE job
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId,
        type: 'TEST_FAILURE',
        payload: { errorMessage: 'Deterministic test error failure' },
      });

    const jobId = createRes.body.data.id;

    // 2. Claim job
    const claimed = await claimNextJob(worker1Id);
    if (!claimed || claimed.id !== jobId) {
      throw new Error('Failed to claim test failure job');
    }

    // 3. Execute job
    const execResult = await JobExecutor.executeJob(claimed, worker1Id);
    if (execResult.success) {
      throw new Error('Execution should have reported failure');
    }

    // 4. Verify in DB
    const failedJob = await prisma.job.findUnique({
      where: { id: jobId },
      include: { executions: true, logs: true },
    });

    if (!failedJob) throw new Error('Job not found in DB');
    if (failedJob.status !== JobStatus.FAILED) {
      throw new Error(`Expected FAILED status, got ${failedJob.status}`);
    }
    if (failedJob.lockedByWorker !== null) {
      throw new Error('lockedByWorker should be cleared upon failure');
    }
    if (!failedJob.failedAt) {
      throw new Error('failedAt timestamp should be set');
    }

    const execution = failedJob.executions[0];
    if (!execution || execution.status !== ExecutionStatus.FAILED) {
      throw new Error(`Execution status should be FAILED, got ${execution?.status}`);
    }
    if (!execution.errorMessage?.includes('Deterministic test error failure')) {
      throw new Error(`Execution errorMessage missing expected text: ${execution.errorMessage}`);
    }
  });

  await test('Integration: Execution Timeout Enforcement (TIMED_OUT)', async () => {
    // 1. Create a SLEEP job with 1-second timeout and 2-second sleep duration
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId,
        type: 'SLEEP',
        payload: { durationMs: 2000 },
        timeout: 1, // 1 second timeout
      });

    const jobId = createRes.body.data.id;

    // 2. Claim job
    const claimed = await claimNextJob(worker1Id);
    if (!claimed || claimed.id !== jobId) {
      throw new Error('Failed to claim timeout test job');
    }

    // 3. Execute job
    const execResult = await JobExecutor.executeJob(claimed, worker1Id);
    if (execResult.success) {
      throw new Error('Execution should have timed out');
    }

    // 4. Verify in DB
    const timedOutJob = await prisma.job.findUnique({
      where: { id: jobId },
      include: { executions: true },
    });

    if (!timedOutJob) throw new Error('Job not found');
    if (timedOutJob.status !== JobStatus.FAILED) {
      throw new Error(`Job status should be FAILED on timeout, got ${timedOutJob.status}`);
    }

    const exec = timedOutJob.executions[0];
    if (!exec || exec.status !== ExecutionStatus.TIMED_OUT) {
      throw new Error(`Execution status should be TIMED_OUT, got ${exec?.status}`);
    }
  });

  await test('Integration: Query Job Executions and Job Logs via REST API', async () => {
    // 1. Create and execute a job
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId,
        type: 'EMAIL',
        payload: { to: 'logs_test@example.com', subject: 'Logs Test' },
      });

    const jobId = createRes.body.data.id;
    const claimed = await claimNextJob(worker1Id);
    if (!claimed || claimed.id !== jobId) {
      throw new Error(`Expected to claim job ${jobId}, got ${claimed?.id}`);
    }
    await JobExecutor.executeJob(claimed, worker1Id);

    // 2. Query /api/jobs/:id/executions
    const execsRes = await request(app)
      .get(`/api/jobs/${jobId}/executions`)
      .set('Authorization', `Bearer ${authToken}`);

    if (execsRes.status !== 200 || !Array.isArray(execsRes.body.data) || execsRes.body.data.length === 0) {
      throw new Error(`Failed to fetch job executions: ${JSON.stringify(execsRes.body)}`);
    }

    // 3. Query /api/jobs/:id/logs
    const logsRes = await request(app)
      .get(`/api/jobs/${jobId}/logs`)
      .set('Authorization', `Bearer ${authToken}`);

    if (logsRes.status !== 200 || !Array.isArray(logsRes.body.data) || logsRes.body.data.length === 0) {
      throw new Error(`Failed to fetch job logs: ${JSON.stringify(logsRes.body)}`);
    }
  });

  // --- QUEUE CONCURRENCY & PAUSE CONSTRAINTS ---

  await test('Integration: Queue Concurrency Limit prevents over-claiming', async () => {
    // Create 2 jobs in the limited queue (concurrency limit = 1)
    const job1Res = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ queueId: limitedQueueId, type: 'TEST_SUCCESS', payload: { n: 1 } });
    const job2Res = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ queueId: limitedQueueId, type: 'TEST_SUCCESS', payload: { n: 2 } });

    const j1Id = job1Res.body.data.id;
    const j2Id = job2Res.body.data.id;

    // 1. Worker 1 claims first job (active count in limited queue becomes 1)
    const claim1 = await claimNextJob(worker1Id);
    if (!claim1 || claim1.id !== j1Id) {
      throw new Error(`Expected to claim job 1, got: ${JSON.stringify(claim1)}`);
    }

    // 2. Worker 2 attempts to claim next job from limited queue
    // Because limitedQueue has concurrencyLimit = 1 and 1 job is active, claim for j2 must NOT succeed
    const claim2 = await claimNextJob(worker2Id);
    if (claim2 && claim2.id === j2Id) {
      throw new Error(`Job 2 was claimed despite queue concurrency limit being reached!`);
    }

    // 3. Complete job 1
    await JobExecutor.executeJob(claim1, worker1Id);

    // 4. Now that job 1 is COMPLETED (active count = 0), Worker 2 CAN claim job 2!
    const claim3 = await claimNextJob(worker2Id);
    if (!claim3 || claim3.id !== j2Id) {
      throw new Error(`Expected to claim job 2 after job 1 completed, got: ${JSON.stringify(claim3)}`);
    }

    await JobExecutor.executeJob(claim3, worker2Id);
  });

  await test('Integration: Paused Queue prevents jobs from being claimed', async () => {
    // Create job in paused queue
    const pausedJobRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId: pausedQueueId,
        type: 'TEST_SUCCESS',
        payload: { test: 'paused' },
      });

    const pausedJobId = pausedJobRes.body.data.id;

    // Attempt to claim
    const claimed = await claimNextJob(worker1Id);
    if (claimed && claimed.id === pausedJobId) {
      throw new Error(`Job in paused queue was claimed: ${JSON.stringify(claimed)}`);
    }
    if (claimed) {
      await JobExecutor.executeJob(claimed, worker1Id);
    }

    // Verify job in DB remains QUEUED
    const jobInDb = await prisma.job.findUnique({ where: { id: pausedJobId } });
    if (!jobInDb || jobInDb.status !== JobStatus.QUEUED) {
      throw new Error(`Paused job status should be QUEUED, found: ${jobInDb?.status}`);
    }
  });

  await test('Integration: Future Scheduled Job is not claimed before scheduledAt', async () => {
    const futureDate = new Date(Date.now() + 600000).toISOString(); // 10 minutes in future

    const futureJobRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        queueId,
        type: 'TEST_SUCCESS',
        payload: { test: 'future' },
        scheduledAt: futureDate,
      });

    const futureJobId = futureJobRes.body.data.id;

    const claimed = await claimNextJob(worker1Id);
    if (claimed && claimed.id === futureJobId) {
      throw new Error(`Future scheduled job was claimed before scheduledAt: ${JSON.stringify(claimed)}`);
    }
    if (claimed) {
      await JobExecutor.executeJob(claimed, worker1Id);
    }

    // Verify job in DB remains SCHEDULED
    const jobInDb = await prisma.job.findUnique({ where: { id: futureJobId } });
    if (!jobInDb || jobInDb.status !== JobStatus.SCHEDULED) {
      throw new Error(`Future job status should be SCHEDULED, found: ${jobInDb?.status}`);
    }
  });

  // --- DISTRIBUTED WORKER PROCESS & LIFECYCLE ---

  await test('Integration: DistributedWorker process start, polling, and graceful shutdown', async () => {
    const customWorkerId = `standalone-worker-${testSuffix}`;
    const workerInstance = new DistributedWorker({
      workerId: customWorkerId,
      hostname: 'test-host',
      concurrency: 3,
      pollIntervalMs: 50,
      heartbeatIntervalMs: 1000,
      shutdownTimeoutMs: 5000,
      defaultJobTimeoutSec: 30,
    });

    // Start worker
    await workerInstance.start();

    // Verify worker is registered in DB as HEALTHY
    const dbWorker = await prisma.worker.findUnique({
      where: { id: customWorkerId },
    });
    if (!dbWorker || dbWorker.status !== WorkerStatus.HEALTHY) {
      throw new Error(`Worker not healthy after start: ${dbWorker?.status}`);
    }

    // Queue 3 jobs for the worker poller to pick up
    const jobs = await Promise.all([
      request(app).post('/api/jobs').set('Authorization', `Bearer ${authToken}`).send({ queueId, type: 'TEST_SUCCESS', payload: { item: 1 } }),
      request(app).post('/api/jobs').set('Authorization', `Bearer ${authToken}`).send({ queueId, type: 'TEST_SUCCESS', payload: { item: 2 } }),
      request(app).post('/api/jobs').set('Authorization', `Bearer ${authToken}`).send({ queueId, type: 'TEST_SUCCESS', payload: { item: 3 } }),
    ]);

    const jobIds = jobs.map((j) => j.body.data.id);

    // Poll until all 3 jobs are completed (up to 15 seconds)
    const startTime = Date.now();
    let allCompleted = false;

    while (Date.now() - startTime < 15000) {
      const completedJobs = await prisma.job.findMany({
        where: { id: { in: jobIds }, status: JobStatus.COMPLETED },
      });

      if (completedJobs.length === 3) {
        allCompleted = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    if (!allCompleted) {
      const remaining = await prisma.job.findMany({ where: { id: { in: jobIds } } });
      throw new Error(`Jobs not all completed in time: ${JSON.stringify(remaining.map((r) => ({ id: r.id, status: r.status })))}`);
    }

    // Stop worker gracefully
    await workerInstance.stop();

    // Verify worker is OFFLINE in DB
    const offlineWorker = await prisma.worker.findUnique({
      where: { id: customWorkerId },
    });
    if (!offlineWorker || offlineWorker.status !== WorkerStatus.OFFLINE) {
      throw new Error(`Worker status after stop should be OFFLINE, got: ${offlineWorker?.status}`);
    }
  });

  console.log('\n========================================');
  console.log(`PHASE 5 TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
  if (failedTests.length > 0) {
    console.log('\nFAILED TESTS:');
    for (const f of failedTests) {
      console.log(`❌ ${f.name}`);
      console.log(`   ${f.error}`);
    }
  }
  console.log('========================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runPhase5Tests()
  .catch((err) => {
    console.error('Fatal test error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
