import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { Role, RetryStrategy, JobStatus, ExecutionStatus } from '../src/types/index.js';
import {
  calculateRetryDelay,
  calculateRetrySchedule,
} from '../src/modules/retry-policies/retry-calculator.js';
import { QueueService } from '../src/modules/queues/queue.service.js';

async function runPhase3Tests() {
  console.log('\n========================================');
  console.log('STARTING PHASE 3 INTEGRATION TEST SUITE');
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

  // Unit tests for retry delay calculation algorithm
  await test('Retry Calculation: FIXED strategy yields constant delay', async () => {
    const policy = {
      strategy: RetryStrategy.FIXED,
      maxAttempts: 3,
      initialDelaySec: 10,
      maxDelaySec: 300,
      jitter: false,
    };

    const d1 = calculateRetryDelay(policy, 1);
    const d2 = calculateRetryDelay(policy, 2);
    const d3 = calculateRetryDelay(policy, 3);

    if (d1 !== 10000 || d2 !== 10000 || d3 !== 10000) {
      throw new Error(`Expected all delays to be 10000ms, got ${d1}, ${d2}, ${d3}`);
    }
  });

  await test('Retry Calculation: LINEAR strategy yields linearly scaling delay', async () => {
    const policy = {
      strategy: RetryStrategy.LINEAR,
      maxAttempts: 3,
      initialDelaySec: 10,
      maxDelaySec: 300,
      jitter: false,
    };

    const d1 = calculateRetryDelay(policy, 1);
    const d2 = calculateRetryDelay(policy, 2);
    const d3 = calculateRetryDelay(policy, 3);

    if (d1 !== 10000 || d2 !== 20000 || d3 !== 30000) {
      throw new Error(`Expected 10s, 20s, 30s; got ${d1}ms, ${d2}ms, ${d3}ms`);
    }
  });

  await test('Retry Calculation: EXPONENTIAL strategy yields 10s, 20s, 40s, 80s', async () => {
    const policy = {
      strategy: RetryStrategy.EXPONENTIAL,
      maxAttempts: 5,
      initialDelaySec: 10,
      maxDelaySec: 300,
      jitter: false,
      backoffMultiplier: 2.0,
    };

    const d1 = calculateRetryDelay(policy, 1);
    const d2 = calculateRetryDelay(policy, 2);
    const d3 = calculateRetryDelay(policy, 3);
    const d4 = calculateRetryDelay(policy, 4);

    if (d1 !== 10000 || d2 !== 20000 || d3 !== 40000 || d4 !== 80000) {
      throw new Error(`Expected 10000, 20000, 40000, 80000; got ${d1}, ${d2}, ${d3}, ${d4}`);
    }
  });

  await test('Retry Calculation: Respects maxDelay cap', async () => {
    const policy = {
      strategy: RetryStrategy.EXPONENTIAL,
      maxAttempts: 5,
      initialDelaySec: 10,
      maxDelaySec: 25, // Cap at 25 seconds
      jitter: false,
      backoffMultiplier: 2.0,
    };

    const d3 = calculateRetryDelay(policy, 3); // Uncapped would be 40s
    if (d3 !== 25000) {
      throw new Error(`Expected capped delay of 25000ms, got ${d3}`);
    }
  });

  await test('Retry Calculation: Bounded jitter variation', async () => {
    const policy = {
      strategy: RetryStrategy.FIXED,
      maxAttempts: 3,
      initialDelaySec: 100,
      maxDelaySec: 300,
      jitter: true,
    };

    // Jitter range is [0.8 * 100000, 1.2 * 100000] -> [80000, 120000]
    for (let i = 0; i < 20; i++) {
      const delay = calculateRetryDelay(policy, 1);
      if (delay < 80000 || delay > 120000) {
        throw new Error(`Jittered delay ${delay}ms out of expected bounds [80000, 120000]`);
      }
    }
  });

  // Integration environment setup
  const timestamp = Date.now();
  const ownerEmail = `owner_p3_${timestamp}@test.com`;
  const memberEmail = `member_p3_${timestamp}@test.com`;
  const outsiderEmail = `outsider_p3_${timestamp}@test.com`;

  let ownerToken = '';
  let memberToken = '';
  let outsiderToken = '';
  let orgId = '';
  let projectId = '';
  let retryPolicyId = '';
  let queueId = '';

  // Setup users & project
  await test('Setup: Register owner, member, and project', async () => {
    const resOwner = await request(app).post('/api/auth/register').send({
      email: ownerEmail,
      password: 'Password123!',
      fullName: 'Phase3 Owner',
      organizationName: 'Phase3 Org',
    });
    ownerToken = resOwner.body.data.token;
    orgId = resOwner.body.data.organization.id;

    const resMember = await request(app).post('/api/auth/register').send({
      email: memberEmail,
      password: 'Password123!',
      fullName: 'Phase3 Member',
    });
    memberToken = resMember.body.data.token;

    // Add member to org as MEMBER
    await request(app)
      .post(`/api/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: memberEmail,
        role: Role.MEMBER,
      });

    // Outsider user
    const resOutsider = await request(app).post('/api/auth/register').send({
      email: outsiderEmail,
      password: 'Password123!',
      fullName: 'Phase3 Outsider',
    });
    outsiderToken = resOutsider.body.data.token;

    // Create Project
    const resProj = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        organizationId: orgId,
        name: 'Order Processing Service',
        description: 'E-commerce background pipeline',
      });
    projectId = resProj.body.data.id;
  });

  // 1. Retry Policy Preview Endpoint
  await test('POST /api/retry-policies/preview calculates expected schedule', async () => {
    const res = await request(app)
      .post('/api/retry-policies/preview')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        strategy: RetryStrategy.EXPONENTIAL,
        maxAttempts: 4,
        initialDelaySec: 5,
        maxDelaySec: 100,
        jitter: false,
        backoffMultiplier: 2.0,
      });

    if (res.status !== 200) {
      throw new Error(`Expected status 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    const schedule = res.body.data.schedule;
    if (!Array.isArray(schedule) || schedule.length !== 4) {
      throw new Error(`Invalid schedule array: ${JSON.stringify(schedule)}`);
    }
    if (schedule[0].delaySec !== 5 || schedule[1].delaySec !== 10 || schedule[2].delaySec !== 20 || schedule[3].delaySec !== 40) {
      throw new Error(`Unexpected schedule delays: ${JSON.stringify(schedule)}`);
    }
  });

  // 2. Retry Policy Creation & RBAC
  await test('MEMBER cannot create retry policy (403 Forbidden)', async () => {
    const res = await request(app)
      .post('/api/retry-policies')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        projectId,
        name: 'Member Attempt Policy',
        strategy: RetryStrategy.EXPONENTIAL,
      });

    if (res.status !== 403) {
      throw new Error(`Expected 403 FORBIDDEN, got ${res.status}`);
    }
  });

  await test('OWNER creates EXPONENTIAL retry policy', async () => {
    const res = await request(app)
      .post('/api/retry-policies')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        projectId,
        name: 'Exponential-Backoff-Default',
        strategy: RetryStrategy.EXPONENTIAL,
        maxAttempts: 4,
        initialDelaySec: 10,
        maxDelaySec: 300,
        jitter: true,
      });

    if (res.status !== 201) {
      throw new Error(`Expected 201 CREATED, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    retryPolicyId = res.body.data.id;
    if (res.body.data.name !== 'Exponential-Backoff-Default' || res.body.data.maxAttempts !== 4) {
      throw new Error(`Unexpected policy data: ${JSON.stringify(res.body.data)}`);
    }
  });

  await test('Cannot create duplicate retry policy name in same project (409 Conflict)', async () => {
    const res = await request(app)
      .post('/api/retry-policies')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        projectId,
        name: 'Exponential-Backoff-Default',
        strategy: RetryStrategy.FIXED,
      });

    if (res.status !== 409) {
      throw new Error(`Expected 409 CONFLICT, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // 3. Queue Creation
  await test('OWNER creates Queue with attached RetryPolicy', async () => {
    const res = await request(app)
      .post('/api/queues')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        projectId,
        name: 'orders-critical-queue',
        description: 'Priority queue for payment and order fulfillment',
        priority: 50,
        concurrencyLimit: 5,
        retryPolicyId,
        isPaused: false,
      });

    if (res.status !== 201) {
      throw new Error(`Expected 201 CREATED, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    queueId = res.body.data.id;
    if (res.body.data.name !== 'orders-critical-queue' || res.body.data.concurrencyLimit !== 5) {
      throw new Error(`Unexpected queue payload: ${JSON.stringify(res.body.data)}`);
    }
  });

  await test('Outsider cannot access Queue (Isolation)', async () => {
    const res = await request(app)
      .get(`/api/queues/${queueId}`)
      .set('Authorization', `Bearer ${outsiderToken}`);

    if (res.status !== 403 && res.status !== 404) {
      throw new Error(`Expected 403 or 404, got ${res.status}`);
    }
  });

  // 4. Queue Control: Pause & Resume with Audit Logging
  await test('OWNER pauses queue -> isPaused becomes true and audit logged', async () => {
    const res = await request(app)
      .post(`/api/queues/${queueId}/pause`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200) {
      throw new Error(`Expected 200 OK, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    if (res.body.data.isPaused !== true) {
      throw new Error(`Expected isPaused true, got: ${JSON.stringify(res.body.data)}`);
    }

    // Verify AuditLog record
    const auditLogs = await prisma.auditLog.findMany({
      where: {
        organizationId: orgId,
        action: 'QUEUE_PAUSED',
        resourceId: queueId,
      },
    });
    if (auditLogs.length === 0) {
      throw new Error('Audit log for QUEUE_PAUSED was not recorded in database');
    }
  });

  await test('OWNER resumes queue -> isPaused becomes false and audit logged', async () => {
    const res = await request(app)
      .post(`/api/queues/${queueId}/resume`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200) {
      throw new Error(`Expected 200 OK, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    if (res.body.data.isPaused !== false) {
      throw new Error(`Expected isPaused false, got: ${JSON.stringify(res.body.data)}`);
    }

    // Verify AuditLog record
    const auditLogs = await prisma.auditLog.findMany({
      where: {
        organizationId: orgId,
        action: 'QUEUE_RESUMED',
        resourceId: queueId,
      },
    });
    if (auditLogs.length === 0) {
      throw new Error('Audit log for QUEUE_RESUMED was not recorded in database');
    }
  });

  // 5. Concurrency Limit and Active Job Checking against DB
  await test('Queue active job count and canQueueAcceptJob DB-driven evaluation', async () => {
    // Initial state: 0 active jobs, concurrency limit 5
    const check1 = await QueueService.canQueueAcceptJob(queueId);
    if (!check1.allowed || check1.currentActive !== 0 || check1.limit !== 5) {
      throw new Error(`Initial check failed: ${JSON.stringify(check1)}`);
    }

    // Create 5 RUNNING/CLAIMED jobs directly in the database
    const jobs = await Promise.all([
      prisma.job.create({
        data: {
          queueId,
          type: 'PAYMENT_PROCESS',
          payload: { orderId: 101 },
          status: JobStatus.RUNNING,
        },
      }),
      prisma.job.create({
        data: {
          queueId,
          type: 'PAYMENT_PROCESS',
          payload: { orderId: 102 },
          status: JobStatus.RUNNING,
        },
      }),
      prisma.job.create({
        data: {
          queueId,
          type: 'PAYMENT_PROCESS',
          payload: { orderId: 103 },
          status: JobStatus.CLAIMED,
        },
      }),
      prisma.job.create({
        data: {
          queueId,
          type: 'PAYMENT_PROCESS',
          payload: { orderId: 104 },
          status: JobStatus.CLAIMED,
        },
      }),
      prisma.job.create({
        data: {
          queueId,
          type: 'PAYMENT_PROCESS',
          payload: { orderId: 105 },
          status: JobStatus.RUNNING,
        },
      }),
    ]);

    // Check with 5 active jobs (should reach limit)
    const check2 = await QueueService.canQueueAcceptJob(queueId);
    if (check2.allowed || check2.currentActive !== 5) {
      throw new Error(`Expected allowed=false with 5 active jobs, got: ${JSON.stringify(check2)}`);
    }

    // Mark 2 jobs as COMPLETED
    await prisma.job.update({
      where: { id: jobs[0].id },
      data: { status: JobStatus.COMPLETED },
    });
    await prisma.job.update({
      where: { id: jobs[1].id },
      data: { status: JobStatus.COMPLETED },
    });

    // Check again (3 active, limit 5 -> should be allowed)
    const check3 = await QueueService.canQueueAcceptJob(queueId);
    if (!check3.allowed || check3.currentActive !== 3) {
      throw new Error(`Expected allowed=true with 3 active jobs, got: ${JSON.stringify(check3)}`);
    }

    // Pause queue and check -> should be rejected because paused
    await prisma.queue.update({
      where: { id: queueId },
      data: { isPaused: true },
    });
    const check4 = await QueueService.canQueueAcceptJob(queueId);
    if (check4.allowed || !check4.isPaused) {
      throw new Error(`Expected allowed=false on paused queue, got: ${JSON.stringify(check4)}`);
    }

    // Unpause queue for subsequent tests
    await prisma.queue.update({
      where: { id: queueId },
      data: { isPaused: false },
    });
  });

  // 6. Queue Statistics Calculation
  await test('GET /api/queues/:id/stats aggregates job counts and performance metrics', async () => {
    // Seed one failed job with DLQ entry and execution duration
    const failedJob = await prisma.job.create({
      data: {
        queueId,
        type: 'SEND_INVOICE',
        payload: { invoiceId: 999 },
        status: JobStatus.DLQ,
      },
    });

    await prisma.deadLetterQueueEntry.create({
      data: {
        queueId,
        jobId: failedJob.id,
        attemptCount: 3,
        failureReason: 'SMTP connection timeout',
      },
    });

    // Seed job execution duration
    const completedJob = await prisma.job.findFirst({
      where: { queueId, status: JobStatus.COMPLETED },
    });

    if (completedJob) {
      await prisma.jobExecution.create({
        data: {
          jobId: completedJob.id,
          workerId: 'worker-node-alpha',
          attemptNumber: 1,
          status: ExecutionStatus.COMPLETED,
          durationMs: 450,
        },
      });
    }

    const res = await request(app)
      .get(`/api/queues/${queueId}/stats`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 200) {
      throw new Error(`Expected 200 OK, got ${res.status}: ${JSON.stringify(res.body)}`);
    }

    const stats = res.body.data;
    if (!stats.summary || !stats.statusBreakdown || !stats.performance) {
      throw new Error(`Malformed stats response: ${JSON.stringify(stats)}`);
    }

    if (stats.summary.dlqJobs < 1) {
      throw new Error(`Expected at least 1 DLQ job, got ${stats.summary.dlqJobs}`);
    }

    if (stats.performance.avgExecutionDurationMs === null) {
      throw new Error('Expected avgExecutionDurationMs to be populated from execution records');
    }
  });

  // 7. Prevent deleting RetryPolicy while assigned to active queue
  await test('Cannot delete RetryPolicy while assigned to queue (400 RETRY_POLICY_IN_USE)', async () => {
    const res = await request(app)
      .delete(`/api/retry-policies/${retryPolicyId}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 400) {
      throw new Error(`Expected 400 BAD_REQUEST, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    if (res.body.error.code !== 'RETRY_POLICY_IN_USE') {
      throw new Error(`Expected error code RETRY_POLICY_IN_USE, got: ${JSON.stringify(res.body)}`);
    }
  });

  // 8. Prevent deleting queue when jobs are actively running
  await test('Cannot delete queue when active jobs are in progress', async () => {
    const res = await request(app)
      .delete(`/api/queues/${queueId}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (res.status !== 400) {
      throw new Error(`Expected 400 BAD_REQUEST for active jobs protection, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // 9. Clean deletion workflow
  await test('Clean deletion workflow after draining active jobs', async () => {
    // Mark all remaining jobs as completed
    await prisma.job.updateMany({
      where: { queueId, status: { in: [JobStatus.CLAIMED, JobStatus.RUNNING] } },
      data: { status: JobStatus.COMPLETED },
    });

    // Delete queue
    const resQueue = await request(app)
      .delete(`/api/queues/${queueId}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (resQueue.status !== 200) {
      throw new Error(`Expected 200 OK deleting queue, got ${resQueue.status}`);
    }

    // Now delete retry policy (should succeed since no queues reference it)
    const resPolicy = await request(app)
      .delete(`/api/retry-policies/${retryPolicyId}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    if (resPolicy.status !== 200) {
      throw new Error(`Expected 200 OK deleting unassigned retry policy, got ${resPolicy.status}`);
    }
  });

  console.log('\n========================================');
  console.log(`PHASE 3 TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
  console.log('========================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runPhase3Tests()
  .then(() => {
    console.log('All Phase 3 tests completed successfully.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Fatal error during Phase 3 test run:', err);
    process.exit(1);
  });
