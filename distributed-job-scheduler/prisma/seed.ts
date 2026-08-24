import { PrismaClient, Role, JobStatus, RetryStrategy, WorkerStatus, LogLevel, ExecutionStatus } from '@prisma/client';
import bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting Distributed Job Scheduler database seeding...');

  // 1. Clean existing records in reverse dependency order
  await prisma.auditLog.deleteMany();
  await prisma.deadLetterQueueEntry.deleteMany();
  await prisma.workflowDependency.deleteMany();
  await prisma.jobLog.deleteMany();
  await prisma.jobExecution.deleteMany();
  await prisma.job.deleteMany();
  await prisma.scheduledJob.deleteMany();
  await prisma.queue.deleteMany();
  await prisma.retryPolicy.deleteMany();
  await prisma.project.deleteMany();
  await prisma.organizationMember.deleteMany();
  await prisma.organization.deleteMany();
  await prisma.workerHeartbeat.deleteMany();
  await prisma.worker.deleteMany();
  await prisma.rateLimit.deleteMany();
  await prisma.user.deleteMany();

  console.log('🧹 Cleaned existing database tables.');

  // 2. Hash default seed passwords
  const adminPasswordHash = await bcrypt.hash('AdminPassword123!', 10);
  const memberPasswordHash = await bcrypt.hash('MemberPassword123!', 10);

  // 3. Create Users
  const userAdmin = await prisma.user.create({
    data: {
      email: 'admin@distrib-scheduler.io',
      fullName: 'Alice Vance (Admin)',
      passwordHash: adminPasswordHash,
    },
  });

  const userMember = await prisma.user.create({
    data: {
      email: 'engineer@distrib-scheduler.io',
      fullName: 'Bob Martinez (Staff Engineer)',
      passwordHash: memberPasswordHash,
    },
  });

  console.log(`👤 Created users: ${userAdmin.email} & ${userMember.email}`);

  // 4. Create Organization
  const org = await prisma.organization.create({
    data: {
      name: 'Acme Cloud Distributed Systems',
      slug: 'acme-cloud',
      members: {
        create: [
          {
            userId: userAdmin.id,
            role: Role.OWNER,
          },
          {
            userId: userMember.id,
            role: Role.MEMBER,
          },
        ],
      },
    },
  });

  console.log(`🏢 Created organization: ${org.name} (${org.slug})`);

  // 5. Create Projects
  const projectBilling = await prisma.project.create({
    data: {
      organizationId: org.id,
      name: 'Core Billing & Invoicing',
      slug: 'billing-invoicing',
      description: 'Mission-critical payment processing, invoice generation, and customer notification pipeline.',
    },
  });

  const projectAnalytics = await prisma.project.create({
    data: {
      organizationId: org.id,
      name: 'Data Processing & Analytics',
      slug: 'data-analytics',
      description: 'Asynchronous ETL, daily financial rollups, and image asset transformation pipeline.',
    },
  });

  console.log(`📁 Created projects: ${projectBilling.name} & ${projectAnalytics.name}`);

  // 6. Create Retry Policies
  const retryExponential = await prisma.retryPolicy.create({
    data: {
      projectId: projectBilling.id,
      name: 'Exponential Jitter Backoff (Default)',
      strategy: RetryStrategy.EXPONENTIAL,
      maxAttempts: 3,
      initialDelaySec: 5,
      maxDelaySec: 300,
      jitter: true,
    },
  });

  const retryLinear = await prisma.retryPolicy.create({
    data: {
      projectId: projectBilling.id,
      name: 'Linear 10s Incremental',
      strategy: RetryStrategy.LINEAR,
      maxAttempts: 5,
      initialDelaySec: 10,
      maxDelaySec: 60,
      jitter: false,
    },
  });

  const retryFixed = await prisma.retryPolicy.create({
    data: {
      projectId: projectAnalytics.id,
      name: 'Fixed 30s Rapid Retry',
      strategy: RetryStrategy.FIXED,
      maxAttempts: 3,
      initialDelaySec: 30,
      maxDelaySec: 30,
      jitter: false,
    },
  });

  console.log('🔄 Created retry policies: Exponential, Linear, Fixed.');

  // 7. Create Queues
  const queueEmails = await prisma.queue.create({
    data: {
      projectId: projectBilling.id,
      retryPolicyId: retryExponential.id,
      name: 'customer-receipt-emails',
      description: 'Transactional email notifications dispatched upon invoice payment.',
      priority: 10,
      concurrencyLimit: 20,
      isPaused: false,
      rateLimitMax: 100,
      rateLimitWindowMs: 60000,
    },
  });

  const queuePdfReports = await prisma.queue.create({
    data: {
      projectId: projectBilling.id,
      retryPolicyId: retryLinear.id,
      name: 'pdf-invoice-generator',
      description: 'Heavy PDF rendering pipeline utilizing Puppeteer and Chromium workers.',
      priority: 5,
      concurrencyLimit: 5,
      isPaused: false,
      rateLimitMax: 20,
      rateLimitWindowMs: 60000,
    },
  });

  const queueImageTransform = await prisma.queue.create({
    data: {
      projectId: projectAnalytics.id,
      retryPolicyId: retryFixed.id,
      name: 'image-thumbnail-processing',
      description: 'Resizing, optimization, and WebP generation for user uploaded assets.',
      priority: 3,
      concurrencyLimit: 10,
      isPaused: false,
    },
  });

  const queuePausedMaintenance = await prisma.queue.create({
    data: {
      projectId: projectAnalytics.id,
      name: 'legacy-data-migration',
      description: 'Cold storage batch backfill queue (currently paused for database index rebuild).',
      priority: 1,
      concurrencyLimit: 2,
      isPaused: true,
    },
  });

  console.log(`📬 Created queues: ${queueEmails.name}, ${queuePdfReports.name}, ${queueImageTransform.name}, ${queuePausedMaintenance.name}`);

  // 8. Create Workers & Heartbeats
  const worker1 = await prisma.worker.create({
    data: {
      id: 'worker-node-us-east-1a',
      hostname: 'worker-pod-01.k8s.internal',
      ipAddress: '10.244.1.18',
      concurrency: 10,
      activeJobs: 2,
      completedJobs: 482,
      failedJobs: 4,
      status: WorkerStatus.HEALTHY,
      lastHeartbeat: new Date(),
    },
  });

  const worker2 = await prisma.worker.create({
    data: {
      id: 'worker-node-us-east-1b',
      hostname: 'worker-pod-02.k8s.internal',
      ipAddress: '10.244.2.45',
      concurrency: 10,
      activeJobs: 1,
      completedJobs: 395,
      failedJobs: 2,
      status: WorkerStatus.HEALTHY,
      lastHeartbeat: new Date(),
    },
  });

  const workerDead = await prisma.worker.create({
    data: {
      id: 'worker-node-us-west-spot-03',
      hostname: 'spot-instance-88a.cloud.internal',
      ipAddress: '10.244.9.112',
      concurrency: 5,
      activeJobs: 0,
      completedJobs: 120,
      failedJobs: 15,
      status: WorkerStatus.OFFLINE,
      lastHeartbeat: new Date(Date.now() - 1000 * 60 * 15), // 15 mins ago
      stoppedAt: new Date(Date.now() - 1000 * 60 * 14),
    },
  });

  // Add Heartbeat telemetry records
  await prisma.workerHeartbeat.createMany({
    data: [
      {
        workerId: worker1.id,
        activeJobs: 2,
        cpuUsage: 28.4,
        memoryUsage: 42.1,
        timestamp: new Date(Date.now() - 1000 * 10),
      },
      {
        workerId: worker1.id,
        activeJobs: 2,
        cpuUsage: 31.2,
        memoryUsage: 43.5,
        timestamp: new Date(),
      },
      {
        workerId: worker2.id,
        activeJobs: 1,
        cpuUsage: 14.8,
        memoryUsage: 35.0,
        timestamp: new Date(),
      },
    ],
  });

  console.log(`🤖 Created worker cluster: ${worker1.id}, ${worker2.id}, ${workerDead.id}`);

  // 9. Create Scheduled / Recurring Jobs (Cron)
  await prisma.scheduledJob.createMany({
    data: [
      {
        projectId: projectBilling.id,
        queueId: queueEmails.id,
        name: 'Daily Invoice Summary Email',
        type: 'EMAIL',
        cronSpec: '0 9 * * *', // Daily at 9:00 AM
        payload: {
          template: 'daily_summary_v2',
          recipientType: 'billing_admins',
          includeAttachment: true,
        },
        isActive: true,
        lastRunAt: new Date(Date.now() - 1000 * 60 * 60 * 18),
        nextRunAt: new Date(Date.now() + 1000 * 60 * 60 * 6),
      },
      {
        projectId: projectAnalytics.id,
        queueId: queueImageTransform.id,
        name: 'Hourly Temporary Asset Cleanup',
        type: 'DATA_PROCESSING',
        cronSpec: '0 * * * *', // Every hour
        payload: {
          retentionHours: 24,
          bucket: 'acme-temp-assets',
        },
        isActive: true,
        lastRunAt: new Date(Date.now() - 1000 * 60 * 30),
        nextRunAt: new Date(Date.now() + 1000 * 60 * 30),
      },
    ],
  });

  console.log('⏰ Created recurring scheduled cron definitions.');

  // 10. Create Jobs in Different Lifecycles

  // A. COMPLETED JOB (with Execution + Logs)
  const jobCompleted = await prisma.job.create({
    data: {
      queueId: queueEmails.id,
      type: 'EMAIL',
      payload: {
        to: 'customer.finance@globex.corp',
        subject: 'Invoice #INV-2026-8841 Paid',
        amountCents: 154000,
        currency: 'USD',
      },
      status: JobStatus.COMPLETED,
      priority: 10,
      attemptCount: 1,
      maxAttempts: 3,
      scheduledAt: new Date(Date.now() - 1000 * 60 * 5),
      claimedAt: new Date(Date.now() - 1000 * 60 * 5 + 200),
      startedAt: new Date(Date.now() - 1000 * 60 * 5 + 350),
      completedAt: new Date(Date.now() - 1000 * 60 * 5 + 1850),
      lockedByWorker: null,
      idempotencyKey: 'inv-receipt-8841-email',
      executions: {
        create: [
          {
            workerId: worker1.id,
            attemptNumber: 1,
            status: ExecutionStatus.COMPLETED,
            startedAt: new Date(Date.now() - 1000 * 60 * 5 + 350),
            completedAt: new Date(Date.now() - 1000 * 60 * 5 + 1850),
            durationMs: 1500,
            resultPayload: {
              smtpMessageId: '<msg-7782-acme@smtp.postmarkapp.com>',
              delivered: true,
            },
          },
        ],
      },
      logs: {
        create: [
          {
            level: LogLevel.INFO,
            message: 'Worker claimed job inv-receipt-8841-email',
            metadata: { workerId: worker1.id },
            timestamp: new Date(Date.now() - 1000 * 60 * 5 + 350),
          },
          {
            level: LogLevel.INFO,
            message: 'Rendering invoice HTML template with parameters',
            timestamp: new Date(Date.now() - 1000 * 60 * 5 + 600),
          },
          {
            level: LogLevel.INFO,
            message: 'SMTP dispatch succeeded via Postmark relay in 900ms',
            metadata: { statusCode: 200 },
            timestamp: new Date(Date.now() - 1000 * 60 * 5 + 1850),
          },
        ],
      },
    },
  });

  // B. RUNNING JOB (currently in-flight on Worker 1)
  const jobRunning = await prisma.job.create({
    data: {
      queueId: queuePdfReports.id,
      type: 'REPORT',
      payload: {
        invoiceId: 'INV-2026-9002',
        companyName: 'Wayne Enterprises',
        lineItemsCount: 42,
      },
      status: JobStatus.RUNNING,
      priority: 5,
      attemptCount: 1,
      maxAttempts: 3,
      scheduledAt: new Date(Date.now() - 1000 * 20),
      claimedAt: new Date(Date.now() - 1000 * 18),
      startedAt: new Date(Date.now() - 1000 * 17),
      lockedByWorker: worker1.id,
      executions: {
        create: [
          {
            workerId: worker1.id,
            attemptNumber: 1,
            status: ExecutionStatus.RUNNING,
            startedAt: new Date(Date.now() - 1000 * 17),
          },
        ],
      },
      logs: {
        create: [
          {
            level: LogLevel.INFO,
            message: `Starting PDF compile for INV-2026-9002 on ${worker1.id}`,
            timestamp: new Date(Date.now() - 1000 * 17),
          },
          {
            level: LogLevel.DEBUG,
            message: 'Chromium headless instance spawned. Rendering DOM pages...',
            timestamp: new Date(Date.now() - 1000 * 8),
          },
        ],
      },
    },
  });

  // C. QUEUED JOBS (Immediate - Ready for worker claim)
  const jobQueued1 = await prisma.job.create({
    data: {
      queueId: queueEmails.id,
      type: 'EMAIL',
      payload: {
        to: 'sarah.connor@cyberdyne.org',
        template: 'password_reset_otp',
        otpCode: '849201',
      },
      status: JobStatus.QUEUED,
      priority: 20, // High priority OTP
      maxAttempts: 3,
      scheduledAt: new Date(),
    },
  });

  const jobQueued2 = await prisma.job.create({
    data: {
      queueId: queueImageTransform.id,
      type: 'IMAGE_PROCESSING',
      payload: {
        sourceUrl: 'https://storage.googleapis.com/sample-assets/hero-banner.png',
        targetDimensions: [1200, 630],
        format: 'webp',
      },
      status: JobStatus.QUEUED,
      priority: 3,
      maxAttempts: 3,
      scheduledAt: new Date(),
    },
  });

  // D. SCHEDULED (DELAYED) JOB (Will be picked up in 1 hour)
  const jobDelayed = await prisma.job.create({
    data: {
      queueId: queueEmails.id,
      type: 'EMAIL',
      payload: {
        to: 'trial.user@startuplabs.tech',
        template: 'onboarding_day_3_checkin',
        campaignId: 'onboard-2026',
      },
      status: JobStatus.SCHEDULED,
      priority: 2,
      maxAttempts: 3,
      scheduledAt: new Date(Date.now() + 1000 * 60 * 60 * 2), // 2 hours from now
    },
  });

  // E. FAILED JOB (Attempt 2 of 3, waiting for backoff retry)
  const jobRetrying = await prisma.job.create({
    data: {
      queueId: queuePdfReports.id,
      type: 'HTTP_REQUEST',
      payload: {
        webhookUrl: 'https://api.partner-services.internal/v1/sync',
        method: 'POST',
        body: { syncBatchId: 'sync-901' },
      },
      status: JobStatus.FAILED,
      priority: 5,
      attemptCount: 2,
      maxAttempts: 3,
      scheduledAt: new Date(Date.now() + 1000 * 30), // Backoff retry delay in 30s
      failedAt: new Date(Date.now() - 1000 * 10),
      executions: {
        create: [
          {
            workerId: worker2.id,
            attemptNumber: 1,
            status: ExecutionStatus.FAILED,
            startedAt: new Date(Date.now() - 1000 * 60 * 2),
            completedAt: new Date(Date.now() - 1000 * 60 * 2 + 800),
            durationMs: 800,
            errorMessage: 'HTTP 503 Service Unavailable: Partner API rate limit exceeded',
          },
          {
            workerId: worker2.id,
            attemptNumber: 2,
            status: ExecutionStatus.FAILED,
            startedAt: new Date(Date.now() - 1000 * 10),
            completedAt: new Date(Date.now() - 1000 * 9),
            durationMs: 1000,
            errorMessage: 'HTTP 504 Gateway Timeout connecting to partner webhook',
          },
        ],
      },
      logs: {
        create: [
          {
            level: LogLevel.WARN,
            message: 'Attempt 1 failed with 503: Scheduling retry with exponential backoff',
            timestamp: new Date(Date.now() - 1000 * 60 * 2 + 800),
          },
          {
            level: LogLevel.ERROR,
            message: 'Attempt 2 failed with 504 Gateway Timeout',
            timestamp: new Date(Date.now() - 1000 * 9),
          },
        ],
      },
    },
  });

  // F. DEAD LETTER QUEUE (DLQ) JOB (Exhausted all 3 retries)
  const jobDlq = await prisma.job.create({
    data: {
      queueId: queueImageTransform.id,
      type: 'IMAGE_PROCESSING',
      payload: {
        sourceUrl: 'https://invalid-corrupted-bucket.internal/corrupted_file.raw',
        targetDimensions: [800, 800],
      },
      status: JobStatus.DLQ,
      priority: 1,
      attemptCount: 3,
      maxAttempts: 3,
      failedAt: new Date(Date.now() - 1000 * 60 * 25),
      executions: {
        create: [
          {
            workerId: worker1.id,
            attemptNumber: 1,
            status: ExecutionStatus.FAILED,
            startedAt: new Date(Date.now() - 1000 * 60 * 30),
            completedAt: new Date(Date.now() - 1000 * 60 * 30 + 500),
            durationMs: 500,
            errorMessage: 'ImageDecoderError: Invalid magic byte header in source buffer',
          },
          {
            workerId: worker2.id,
            attemptNumber: 2,
            status: ExecutionStatus.FAILED,
            startedAt: new Date(Date.now() - 1000 * 60 * 27),
            completedAt: new Date(Date.now() - 1000 * 60 * 27 + 450),
            durationMs: 450,
            errorMessage: 'ImageDecoderError: Invalid magic byte header in source buffer',
          },
          {
            workerId: worker1.id,
            attemptNumber: 3,
            status: ExecutionStatus.FAILED,
            startedAt: new Date(Date.now() - 1000 * 60 * 25),
            completedAt: new Date(Date.now() - 1000 * 60 * 25 + 600),
            durationMs: 600,
            errorMessage: 'ImageDecoderError: Invalid magic byte header. Max retries exhausted.',
            errorStack: 'ImageDecoderError: Invalid magic byte header\n    at ImageHandler.process (/worker/handlers/image.handler.ts:44:13)\n    at JobExecutor.run (/worker/execution/job.executor.ts:89:22)',
          },
        ],
      },
      dlqEntry: {
        create: {
          queueId: queueImageTransform.id,
          workerId: worker1.id,
          attemptCount: 3,
          failureReason: 'Permanent ImageDecoderError: Invalid magic byte header in source buffer. Exceeded max 3 attempts.',
          errorStack: 'ImageDecoderError: Invalid magic byte header\n    at ImageHandler.process (/worker/handlers/image.handler.ts:44:13)\n    at JobExecutor.run (/worker/execution/job.executor.ts:89:22)',
          createdAt: new Date(Date.now() - 1000 * 60 * 25),
        },
      },
      logs: {
        create: [
          {
            level: LogLevel.ERROR,
            message: 'Permanent failure: Moved job to Dead Letter Queue (DLQ)',
            metadata: { maxAttempts: 3 },
            timestamp: new Date(Date.now() - 1000 * 60 * 25),
          },
        ],
      },
    },
  });

  // 11. Workflow Dependency Examples (DAG: Step A -> Step B -> Step C)
  // Step A: Extract Data
  const workflowJobA = await prisma.job.create({
    data: {
      queueId: queueImageTransform.id,
      type: 'DATA_PROCESSING',
      payload: { step: 'extract_records', count: 5000 },
      status: JobStatus.COMPLETED,
      attemptCount: 1,
      completedAt: new Date(Date.now() - 1000 * 60 * 10),
    },
  });

  // Step B: Transform Records (Depends on Step A)
  const workflowJobB = await prisma.job.create({
    data: {
      queueId: queueImageTransform.id,
      type: 'DATA_PROCESSING',
      payload: { step: 'transform_records', format: 'parquet' },
      status: JobStatus.QUEUED,
      attemptCount: 0,
      scheduledAt: new Date(),
    },
  });

  // Step C: Dispatch Summary Notification (Depends on Step B)
  const workflowJobC = await prisma.job.create({
    data: {
      queueId: queueEmails.id,
      type: 'EMAIL',
      payload: { step: 'notify_pipeline_complete', recipient: 'devops@acme.com' },
      status: JobStatus.SCHEDULED,
      attemptCount: 0,
    },
  });

  // Create DAG relations
  await prisma.workflowDependency.createMany({
    data: [
      {
        parentJobId: workflowJobA.id,
        childJobId: workflowJobB.id,
      },
      {
        parentJobId: workflowJobB.id,
        childJobId: workflowJobC.id,
      },
    ],
  });

  console.log(`🔗 Created Workflow DAG dependencies: Job A (${workflowJobA.id.slice(0, 8)}) -> Job B (${workflowJobB.id.slice(0, 8)}) -> Job C (${workflowJobC.id.slice(0, 8)})`);

  // 12. Create Audit Log entries
  await prisma.auditLog.createMany({
    data: [
      {
        organizationId: org.id,
        userId: userAdmin.id,
        action: 'PROJECT_CREATED',
        resourceType: 'Project',
        resourceId: projectBilling.id,
        metadata: { name: projectBilling.name },
      },
      {
        organizationId: org.id,
        userId: userAdmin.id,
        action: 'QUEUE_PAUSED',
        resourceType: 'Queue',
        resourceId: queuePausedMaintenance.id,
        metadata: { reason: 'Database index rebuild' },
      },
    ],
  });

  console.log('✅ Seed completed successfully with realistic PostgreSQL data!');
}

main()
  .catch((e) => {
    console.error('❌ Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
