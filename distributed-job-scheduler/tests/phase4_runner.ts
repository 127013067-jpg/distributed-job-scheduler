import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { Role, JobStatus } from '../src/types/index.js';
import { jobRegistry, JobType } from '../src/modules/jobs/job-registry.js';
import { JobStateMachine } from '../src/modules/jobs/job-state-machine.js';
import { SchedulerService } from '../src/modules/scheduler/scheduler.service.js';
import { calculateNextRun, validateCronExpression } from '../src/modules/scheduled-jobs/scheduled-job.schema.js';

async function runPhase4Tests() {
  console.log('\n========================================');
  console.log('STARTING PHASE 4 INTEGRATION TEST SUITE');
  console.log('========================================\n');

  const app = createApp();
  let passedCount = 0;
  let failedCount = 0;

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
    }
  }

  // --- UNIT TESTS ---

  await test('Unit: Job Registry supports standard types and metadata', async () => {
    const supported = jobRegistry.getSupportedTypes();
    const expectedTypes = [
      JobType.EMAIL,
      JobType.REPORT,
      JobType.IMAGE_PROCESSING,
      JobType.DATA_PROCESSING,
      JobType.HTTP_REQUEST,
      JobType.TEST_SUCCESS,
      JobType.TEST_FAILURE,
      JobType.SLEEP,
    ];

    for (const t of expectedTypes) {
      if (!jobRegistry.isSupported(t)) {
        throw new Error(`Registry missing expected job type: ${t}`);
      }
      const def = jobRegistry.get(t);
      if (!def || !def.name || !def.defaultTimeoutSec) {
        throw new Error(`Job definition for ${t} is missing required fields`);
      }
    }
  });

  await test('Unit: State Machine validates state transitions', async () => {
    // Valid transitions
    if (!JobStateMachine.isValidTransition(JobStatus.SCHEDULED, JobStatus.QUEUED)) {
      throw new Error('SCHEDULED -> QUEUED should be valid');
    }
    if (!JobStateMachine.isValidTransition(JobStatus.QUEUED, JobStatus.CLAIMED)) {
      throw new Error('QUEUED -> CLAIMED should be valid');
    }
    if (!JobStateMachine.isValidTransition(JobStatus.CLAIMED, JobStatus.RUNNING)) {
      throw new Error('CLAIMED -> RUNNING should be valid');
    }
    if (!JobStateMachine.isValidTransition(JobStatus.RUNNING, JobStatus.COMPLETED)) {
      throw new Error('RUNNING -> COMPLETED should be valid');
    }
    if (!JobStateMachine.isValidTransition(JobStatus.RUNNING, JobStatus.FAILED)) {
      throw new Error('RUNNING -> FAILED should be valid');
    }
    if (!JobStateMachine.isValidTransition(JobStatus.FAILED, JobStatus.QUEUED)) {
      throw new Error('FAILED -> QUEUED (retry) should be valid');
    }
    if (!JobStateMachine.isValidTransition(JobStatus.SCHEDULED, JobStatus.CANCELLED)) {
      throw new Error('SCHEDULED -> CANCELLED should be valid');
    }

    // Invalid transitions
    if (JobStateMachine.isValidTransition(JobStatus.COMPLETED, JobStatus.RUNNING)) {
      throw new Error('COMPLETED -> RUNNING should be invalid');
    }

    // Cancel checks
    const cancelCompleted = JobStateMachine.canCancel(JobStatus.COMPLETED);
    if (cancelCompleted.allowed) {
      throw new Error('COMPLETED job should not be cancellable');
    }

    const cancelQueued = JobStateMachine.canCancel(JobStatus.QUEUED);
    if (!cancelQueued.allowed) {
      throw new Error('QUEUED job should be cancellable');
    }
  });

  await test('Unit: Cron Expression Parser & Timezone NextRun Calculation', async () => {
    if (!validateCronExpression('0 9 * * *')) {
      throw new Error('Standard 5-field cron "0 9 * * *" should be valid');
    }
    if (!validateCronExpression('*/5 * * * *')) {
      throw new Error('Step cron "*/5 * * * *" should be valid');
    }
    if (validateCronExpression('invalid cron expression')) {
      throw new Error('"invalid cron expression" should be rejected');
    }

    const baseDate = new Date('2026-01-01T00:00:00Z');
    const nextRun = calculateNextRun('0 9 * * *', 'UTC', baseDate);
    if (nextRun.toISOString() !== '2026-01-01T09:00:00.000Z') {
      throw new Error(`Expected next run 2026-01-01T09:00:00.000Z, got ${nextRun.toISOString()}`);
    }
  });

  // --- INTEGRATION TESTS SETUP ---

  const timestamp = Date.now();
  const testEmail = `job-tester-${timestamp}@example.com`;
  const viewerEmail = `job-viewer-${timestamp}@example.com`;
  const otherOrgUserEmail = `other-org-${timestamp}@example.com`;
  const password = 'Password123!';

  // 1. Register main user
  const regRes = await request(app)
    .post('/api/auth/register')
    .send({ email: testEmail, password, fullName: 'Job System Engineer' });

  const token = regRes.body.data.token;
  const user = regRes.body.data.user;

  // 2. Register viewer user
  const viewerRes = await request(app)
    .post('/api/auth/register')
    .send({ email: viewerEmail, password, fullName: 'Job Viewer' });
  const viewerToken = viewerRes.body.data.token;
  const viewerUser = viewerRes.body.data.user;

  // 3. Register user in another organization
  const otherRes = await request(app)
    .post('/api/auth/register')
    .send({ email: otherOrgUserEmail, password, fullName: 'Foreign User' });
  const otherToken = otherRes.body.data.token;

  // 4. Create Organization and Project
  const orgRes = await request(app)
    .post('/api/organizations')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: `Job Engine Org ${timestamp}` });
  const orgId = orgRes.body.data.id;

  // Add viewer to organization
  await request(app)
    .post(`/api/organizations/${orgId}/members`)
    .set('Authorization', `Bearer ${token}`)
    .send({ userId: viewerUser.id, role: Role.VIEWER });

  const projRes = await request(app)
    .post('/api/projects')
    .set('Authorization', `Bearer ${token}`)
    .send({ organizationId: orgId, name: `Job Engine Project ${timestamp}` });
  const projectId = projRes.body.data.id;

  // 5. Create a Queue
  const queueRes = await request(app)
    .post('/api/queues')
    .set('Authorization', `Bearer ${token}`)
    .send({
      projectId,
      name: `transactional-queue-${timestamp}`,
      priority: 5,
      concurrencyLimit: 10,
    });
  const queueId = queueRes.body.data.id;

  // --- JOB CREATION TESTS ---

  let immediateJobId: string;
  let delayedJobId: string;
  let scheduledJobId: string;

  await test('POST /api/jobs - Create Immediate Job (status QUEUED)', async () => {
    const res = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        type: JobType.EMAIL,
        payload: { to: 'customer@example.com', subject: 'Order Confirmation #101' },
        priority: 7,
      });

    if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    if (res.body.data.status !== JobStatus.QUEUED) {
      throw new Error(`Expected status QUEUED, got ${res.body.data.status}`);
    }
    if (res.body.data.priority !== 7) {
      throw new Error(`Expected priority 7, got ${res.body.data.priority}`);
    }
    if (res.body.data.isDuplicate !== false) {
      throw new Error('Expected isDuplicate to be false');
    }
    immediateJobId = res.body.data.id;
  });

  await test('POST /api/jobs - Create Delayed Job with delayMs (status SCHEDULED)', async () => {
    const res = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        type: JobType.REPORT,
        payload: { reportType: 'MONTHLY_SALES', year: 2026 },
        delayMs: 60000, // 1 minute in future
        priority: 5,
      });

    if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    if (res.body.data.status !== JobStatus.SCHEDULED) {
      throw new Error(`Expected status SCHEDULED for delayed job, got ${res.body.data.status}`);
    }
    const scheduledTime = new Date(res.body.data.scheduledAt).getTime();
    const nowTime = Date.now();
    if (scheduledTime <= nowTime + 30000) {
      throw new Error(`Expected scheduledAt to be ~60s in future, got ${res.body.data.scheduledAt}`);
    }
    delayedJobId = res.body.data.id;
  });

  await test('POST /api/jobs - Create Scheduled Job with explicit scheduledAt (status SCHEDULED)', async () => {
    const futureDate = new Date(Date.now() + 120000).toISOString();
    const res = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        type: JobType.DATA_PROCESSING,
        payload: { batchSize: 500 },
        scheduledAt: futureDate,
        priority: 4,
      });

    if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    if (res.body.data.status !== JobStatus.SCHEDULED) {
      throw new Error(`Expected status SCHEDULED, got ${res.body.data.status}`);
    }
    scheduledJobId = res.body.data.id;
  });

  await test('POST /api/jobs - Job Validation (missing/invalid fields)', async () => {
    // Missing queueId
    const res1 = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: JobType.EMAIL,
        payload: {},
      });
    if (res1.status !== 400) throw new Error(`Expected 400 for missing queueId, got ${res1.status}`);

    // Unsupported job type
    const res2 = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        type: 'UNSUPPORTED_RANDOM_TYPE',
        payload: {},
      });
    if (res2.status !== 400) throw new Error(`Expected 400 for unsupported type, got ${res2.status}`);

    // Invalid priority (< 1 or > 10)
    const res3 = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        type: JobType.EMAIL,
        priority: 99,
      });
    if (res3.status !== 400) throw new Error(`Expected 400 for invalid priority, got ${res3.status}`);

    // Non-existent queue
    const res4 = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId: '00000000-0000-0000-0000-000000000000',
        type: JobType.EMAIL,
        payload: {},
      });
    if (res4.status !== 404) throw new Error(`Expected 404 for non-existent queue, got ${res4.status}`);
  });

  // --- IDEMPOTENCY TESTS ---

  await test('POST /api/jobs - Idempotency Key deduplication', async () => {
    const idempotencyKey = `order-checkout-${timestamp}-key-xyz`;

    // 1st call
    const res1 = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        type: JobType.EMAIL,
        payload: { orderId: 999 },
        idempotencyKey,
      });

    if (res1.status !== 201) throw new Error(`First call failed with status ${res1.status}`);
    const originalJobId = res1.body.data.id;

    // 2nd call with same queueId and idempotencyKey
    const res2 = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        type: JobType.EMAIL,
        payload: { orderId: 999 },
        idempotencyKey,
      });

    if (res2.status !== 200 && res2.status !== 201) {
      throw new Error(`Second call failed with status ${res2.status}`);
    }
    if (res2.body.data.id !== originalJobId) {
      throw new Error(`Expected returned job id to match ${originalJobId}, got ${res2.body.data.id}`);
    }
    if (res2.body.data.isDuplicate !== true) {
      throw new Error('Expected isDuplicate to be true on second call');
    }

    // Verify in database that only ONE job exists with this idempotency key
    const count = await prisma.job.count({
      where: { queueId, idempotencyKey },
    });
    if (count !== 1) {
      throw new Error(`Expected exactly 1 job in database, found ${count}`);
    }
  });

  // --- BATCH JOBS TESTS ---

  let batchId: string;

  await test('POST /api/jobs/batch - Atomic Batch Job Creation', async () => {
    const res = await request(app)
      .post('/api/jobs/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        jobs: [
          { type: JobType.EMAIL, payload: { user: 'user1@example.com' }, priority: 6 },
          { type: JobType.EMAIL, payload: { user: 'user2@example.com' }, priority: 6 },
          { type: JobType.REPORT, payload: { user: 'user3@example.com' }, priority: 4 },
        ],
      });

    if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    if (res.body.data.totalJobs !== 3) {
      throw new Error(`Expected totalJobs = 3, got ${res.body.data.totalJobs}`);
    }
    if (!res.body.data.batchId || res.body.data.jobIds.length !== 3) {
      throw new Error('Batch creation response missing batchId or jobIds');
    }

    batchId = res.body.data.batchId;

    // Verify all 3 jobs in database share the batchId
    const count = await prisma.job.count({
      where: { batchId },
    });
    if (count !== 3) {
      throw new Error(`Expected 3 jobs in DB with batchId ${batchId}, got ${count}`);
    }
  });

  await test('POST /api/jobs/batch - Atomic Transaction Rollback on Invalid Job', async () => {
    const invalidBatchRes = await request(app)
      .post('/api/jobs/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        queueId,
        jobs: [
          { type: JobType.EMAIL, payload: { user: 'valid@example.com' } },
          { type: 'INVALID_JOB_TYPE_FOR_TEST', payload: {} }, // Validation fails here
        ],
      });

    if (invalidBatchRes.status !== 400) {
      throw new Error(`Expected 400 for invalid batch item, got ${invalidBatchRes.status}`);
    }
  });

  // --- QUERY & FILTERING TESTS ---

  await test('GET /api/jobs - Query and Filter Jobs', async () => {
    // List with queueId filter
    const res = await request(app)
      .get(`/api/jobs?queueId=${queueId}&limit=10`)
      .set('Authorization', `Bearer ${token}`);

    if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
    if (res.body.data.length === 0) throw new Error('Expected at least 1 job in queue');

    // Filter by batchId
    const batchQueryRes = await request(app)
      .get(`/api/jobs?batchId=${batchId}`)
      .set('Authorization', `Bearer ${token}`);

    if (batchQueryRes.status !== 200) throw new Error(`Expected 200, got ${batchQueryRes.status}`);
    if (batchQueryRes.body.data.length !== 3) {
      throw new Error(`Expected 3 batch jobs, got ${batchQueryRes.body.data.length}`);
    }

    // Filter by status SCHEDULED
    const schedQueryRes = await request(app)
      .get(`/api/jobs?queueId=${queueId}&status=${JobStatus.SCHEDULED}`)
      .set('Authorization', `Bearer ${token}`);

    if (schedQueryRes.status !== 200) throw new Error(`Expected 200, got ${schedQueryRes.status}`);
    for (const job of schedQueryRes.body.data) {
      if (job.status !== JobStatus.SCHEDULED) {
        throw new Error(`Expected only SCHEDULED jobs, found ${job.status}`);
      }
    }
  });

  await test('GET /api/jobs/:id - Get Job Details with Relations', async () => {
    const res = await request(app)
      .get(`/api/jobs/${immediateJobId}`)
      .set('Authorization', `Bearer ${token}`);

    if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
    if (res.body.data.id !== immediateJobId) {
      throw new Error(`Expected job id ${immediateJobId}, got ${res.body.data.id}`);
    }
    if (!res.body.data.queue || !res.body.data.queue.project) {
      throw new Error('Expected queue and project relations to be included');
    }
  });

  // --- JOB CANCELLATION TESTS ---

  await test('POST /api/jobs/:id/cancel - Cancel Pending Job', async () => {
    const res = await request(app)
      .post(`/api/jobs/${delayedJobId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'No longer needed by user' });

    if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    if (res.body.data.status !== JobStatus.CANCELLED) {
      throw new Error(`Expected status CANCELLED, got ${res.body.data.status}`);
    }

    // Verify in DB
    const dbJob = await prisma.job.findUnique({ where: { id: delayedJobId } });
    if (dbJob?.status !== JobStatus.CANCELLED) {
      throw new Error(`Expected DB status CANCELLED, got ${dbJob?.status}`);
    }
  });

  await test('POST /api/jobs/:id/cancel - Disallow Cancelling COMPLETED Job', async () => {
    // Manually mark immediate job as COMPLETED in DB to test protection
    const completedJob = await prisma.job.create({
      data: {
        queueId,
        type: JobType.TEST_SUCCESS,
        payload: {},
        status: JobStatus.COMPLETED,
      },
    });

    const res = await request(app)
      .post(`/api/jobs/${completedJob.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send();

    if (res.status !== 400) {
      throw new Error(`Expected 400 when cancelling COMPLETED job, got ${res.status}`);
    }
  });

  // --- MANUAL RETRY TESTS ---

  await test('POST /api/jobs/:id/retry - Manual Retry for CANCELLED or FAILED Job', async () => {
    const res = await request(app)
      .post(`/api/jobs/${delayedJobId}/retry`)
      .set('Authorization', `Bearer ${token}`)
      .send({ resetAttempts: true });

    if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    if (res.body.data.status !== JobStatus.QUEUED) {
      throw new Error(`Expected status QUEUED after retry, got ${res.body.data.status}`);
    }
    if (res.body.data.attemptCount !== 0) {
      throw new Error(`Expected attemptCount 0, got ${res.body.data.attemptCount}`);
    }
  });

  // --- SCHEDULER SERVICE PROMOTION TESTS ---

  await test('Scheduler Service: Promote Due SCHEDULED Jobs to QUEUED', async () => {
    // Create a job scheduled in the PAST
    const pastDate = new Date(Date.now() - 5000);
    const pastJob = await prisma.job.create({
      data: {
        queueId,
        type: JobType.DATA_PROCESSING,
        payload: { test: 'past_due' },
        status: JobStatus.SCHEDULED,
        scheduledAt: pastDate,
      },
    });

    // Run scheduler promotion
    const promotedCount = await SchedulerService.promoteDueScheduledJobs();
    if (promotedCount < 1) {
      throw new Error(`Expected at least 1 promoted job, got ${promotedCount}`);
    }

    // Verify job in DB is now QUEUED
    const updated = await prisma.job.findUnique({ where: { id: pastJob.id } });
    if (updated?.status !== JobStatus.QUEUED) {
      throw new Error(`Expected job to be promoted to QUEUED, got ${updated?.status}`);
    }
  });

  // --- RECURRING CRON SCHEDULES TESTS ---

  let scheduledCronId: string;

  await test('POST /api/scheduled-jobs - Create Recurring Scheduled Job', async () => {
    const res = await request(app)
      .post('/api/scheduled-jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        projectId,
        queueId,
        name: 'Daily Morning ETL Ingestion',
        type: JobType.DATA_PROCESSING,
        payload: { target: 'analytics_warehouse' },
        cronSpec: '0 9 * * *', // Daily at 9 AM
        timezone: 'UTC',
        priority: 6,
      });

    if (res.status !== 201) throw new Error(`Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    if (!res.body.data.nextRunAt) throw new Error('Expected nextRunAt to be calculated');
    if (res.body.data.isActive !== true) throw new Error('Expected isActive to be true');

    scheduledCronId = res.body.data.id;
  });

  await test('GET /api/scheduled-jobs - List Scheduled Jobs', async () => {
    const res = await request(app)
      .get(`/api/scheduled-jobs?projectId=${projectId}`)
      .set('Authorization', `Bearer ${token}`);

    if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
    if (res.body.data.length === 0) throw new Error('Expected at least 1 scheduled job');
  });

  await test('POST /api/scheduled-jobs/:id/pause & resume', async () => {
    // Pause
    const pauseRes = await request(app)
      .post(`/api/scheduled-jobs/${scheduledCronId}/pause`)
      .set('Authorization', `Bearer ${token}`);

    if (pauseRes.status !== 200 || pauseRes.body.data.isActive !== false) {
      throw new Error('Pause schedule failed');
    }

    // Resume
    const resumeRes = await request(app)
      .post(`/api/scheduled-jobs/${scheduledCronId}/resume`)
      .set('Authorization', `Bearer ${token}`);

    if (resumeRes.status !== 200 || resumeRes.body.data.isActive !== true) {
      throw new Error('Resume schedule failed');
    }
  });

  await test('Scheduler Service: Process Due Recurring Schedule & Spawn Job', async () => {
    // Create a scheduled job whose nextRunAt is in the past
    const pastScheduled = await prisma.scheduledJob.create({
      data: {
        projectId,
        queueId,
        name: 'Recurring Trigger Test',
        type: JobType.EMAIL,
        payload: { report: 'hourly' },
        cronSpec: '*/10 * * * *',
        isActive: true,
        nextRunAt: new Date(Date.now() - 2000), // Due now
      },
    });

    // Run recurring processing
    const spawnedCount = await SchedulerService.processRecurringSchedules();
    if (spawnedCount < 1) {
      throw new Error(`Expected at least 1 spawned job, got ${spawnedCount}`);
    }

    // Verify a new job was created in the queue with matching type
    const spawnedJob = await prisma.job.findFirst({
      where: {
        queueId,
        type: JobType.EMAIL,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!spawnedJob || spawnedJob.status !== JobStatus.QUEUED) {
      throw new Error('Expected spawned job to be in QUEUED status');
    }

    // Verify scheduledJob nextRunAt was advanced into the future
    const refreshedSchedule = await prisma.scheduledJob.findUnique({
      where: { id: pastScheduled.id },
    });
    if (!refreshedSchedule || refreshedSchedule.nextRunAt.getTime() <= Date.now()) {
      throw new Error('Expected schedule nextRunAt to be advanced into future');
    }
  });

  // --- RBAC & ISOLATION TESTS ---

  await test('RBAC: VIEWER cannot create or cancel jobs', async () => {
    // Create attempt by VIEWER
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({
        queueId,
        type: JobType.EMAIL,
        payload: {},
      });

    if (createRes.status !== 403) {
      throw new Error(`Expected 403 for VIEWER job creation, got ${createRes.status}`);
    }

    // Cancel attempt by VIEWER
    const cancelRes = await request(app)
      .post(`/api/jobs/${immediateJobId}/cancel`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send();

    if (cancelRes.status !== 403) {
      throw new Error(`Expected 403 for VIEWER job cancellation, got ${cancelRes.status}`);
    }
  });

  await test('Cross-Organization Isolation: Foreign user cannot access jobs or queues', async () => {
    // Foreign user creating job in this queue
    const createRes = await request(app)
      .post('/api/jobs')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({
        queueId,
        type: JobType.EMAIL,
        payload: {},
      });

    if (createRes.status !== 403) {
      throw new Error(`Expected 403 for foreign user, got ${createRes.status}`);
    }

    // Foreign user getting job details
    const getRes = await request(app)
      .get(`/api/jobs/${immediateJobId}`)
      .set('Authorization', `Bearer ${otherToken}`);

    if (getRes.status !== 403) {
      throw new Error(`Expected 403 for foreign user, got ${getRes.status}`);
    }
  });

  // --- AUDIT LOG VERIFICATION ---

  await test('Audit Log entries recorded for Phase 4 actions', async () => {
    const auditLogs = await prisma.auditLog.findMany({
      where: { organizationId: orgId },
    });

    const actions = auditLogs.map((log) => log.action);

    if (!actions.includes('JOB_CREATED')) {
      throw new Error('Audit log missing JOB_CREATED action');
    }
    if (!actions.includes('JOB_BATCH_CREATED')) {
      throw new Error('Audit log missing JOB_BATCH_CREATED action');
    }
    if (!actions.includes('JOB_CANCELLED')) {
      throw new Error('Audit log missing JOB_CANCELLED action');
    }
    if (!actions.includes('JOB_MANUAL_RETRY')) {
      throw new Error('Audit log missing JOB_MANUAL_RETRY action');
    }
    if (!actions.includes('SCHEDULE_CREATED')) {
      throw new Error('Audit log missing SCHEDULE_CREATED action');
    }
  });

  // --- SUMMARY ---
  console.log('\n========================================');
  console.log(`PHASE 4 TEST SUMMARY:`);
  console.log(`Passed: ${passedCount}`);
  console.log(`Failed: ${failedCount}`);
  console.log('========================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runPhase4Tests()
  .then(() => {
    console.log('All Phase 4 integration tests completed successfully.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Fatal error running Phase 4 tests:', err);
    process.exit(1);
  });
