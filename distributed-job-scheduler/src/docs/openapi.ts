export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Distributed Job Scheduler API',
    version: '1.0.0',
    description:
      'High-performance distributed asynchronous job scheduling and execution platform with PostgreSQL transactional queue management, retry policies, worker coordination, and RBAC.',
  },
  servers: [
    {
      url: '/api',
      description: 'Current Environment API Server',
    },
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Provide your JWT bearer token in the Authorization header.',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Invalid input parameters' },
              details: { type: 'object' },
            },
          },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Organization: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          slug: { type: 'string' },
          role: { type: 'string', enum: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] },
        },
      },
      Project: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          slug: { type: 'string' },
          description: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      RetryPolicy: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          projectId: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          strategy: { type: 'string', enum: ['FIXED', 'LINEAR', 'EXPONENTIAL'] },
          maxAttempts: { type: 'integer', default: 3 },
          initialDelaySec: { type: 'integer', default: 5 },
          maxDelaySec: { type: 'integer', default: 300 },
          jitter: { type: 'boolean', default: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Queue: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          projectId: { type: 'string', format: 'uuid' },
          retryPolicyId: { type: 'string', format: 'uuid', nullable: true },
          name: { type: 'string' },
          description: { type: 'string', nullable: true },
          priority: { type: 'integer', default: 0 },
          concurrencyLimit: { type: 'integer', default: 10 },
          isPaused: { type: 'boolean', default: false },
          rateLimitMax: { type: 'integer', nullable: true },
          rateLimitWindowMs: { type: 'integer', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      Job: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          queueId: { type: 'string', format: 'uuid' },
          type: { type: 'string' },
          payload: { type: 'object' },
          status: { type: 'string', enum: ['SCHEDULED', 'QUEUED', 'CLAIMED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'DLQ'] },
          priority: { type: 'integer', default: 5 },
          attemptCount: { type: 'integer', default: 0 },
          maxAttempts: { type: 'integer', default: 3 },
          scheduledAt: { type: 'string', format: 'date-time' },
          claimedAt: { type: 'string', format: 'date-time', nullable: true },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          completedAt: { type: 'string', format: 'date-time', nullable: true },
          failedAt: { type: 'string', format: 'date-time', nullable: true },
          idempotencyKey: { type: 'string', nullable: true },
          batchId: { type: 'string', format: 'uuid', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ScheduledJob: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          projectId: { type: 'string', format: 'uuid' },
          queueId: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          type: { type: 'string' },
          payload: { type: 'object' },
          cronSpec: { type: 'string' },
          timezone: { type: 'string', default: 'UTC' },
          priority: { type: 'integer', default: 5 },
          isActive: { type: 'boolean', default: true },
          lastRunAt: { type: 'string', format: 'date-time', nullable: true },
          nextRunAt: { type: 'string', format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        summary: 'System health check and database connectivity verification',
        responses: {
          200: { description: 'Healthy' },
          503: { description: 'Database unavailable' },
        },
      },
    },
    '/auth/register': {
      post: {
        summary: 'Register a new user account with default organization and OWNER role',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password', 'fullName'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', minLength: 8 },
                  fullName: { type: 'string' },
                  organizationName: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'User registered successfully' },
          400: { description: 'Validation error' },
          409: { description: 'Email already exists' },
        },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Authenticate with email and password to receive JWT',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Login successful' },
          401: { description: 'Invalid credentials' },
        },
      },
    },
    '/auth/me': {
      get: {
        summary: 'Get current authenticated user profile and memberships',
        security: [{ BearerAuth: [] }],
        responses: {
          200: { description: 'Authenticated user profile' },
        },
      },
    },
    '/organizations': {
      get: {
        summary: 'List organizations where the authenticated user is a member',
        security: [{ BearerAuth: [] }],
        responses: { 200: { description: 'List of organizations' } },
      },
      post: {
        summary: 'Create a new organization',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name'],
                properties: { name: { type: 'string', minLength: 2 } },
              },
            },
          },
        },
        responses: { 201: { description: 'Organization created successfully' } },
      },
    },
    '/organizations/{id}': {
      get: {
        summary: 'Get organization details by ID',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Organization details' } },
      },
    },
    '/organizations/{id}/members': {
      get: {
        summary: 'List organization members',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'List of members' } },
      },
      post: {
        summary: 'Add a new member to the organization (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'role'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  role: { type: 'string', enum: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Member added' } },
      },
    },
    '/projects': {
      get: {
        summary: 'List projects across authorized organizations with pagination and search',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'organizationId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: { 200: { description: 'Paginated list of projects' } },
      },
      post: {
        summary: 'Create a new project (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['organizationId', 'name'],
                properties: {
                  organizationId: { type: 'string', format: 'uuid' },
                  name: { type: 'string' },
                  description: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Project created' } },
      },
    },
    '/projects/{id}': {
      get: {
        summary: 'Get project details by ID',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Project details' } },
      },
      patch: {
        summary: 'Update project (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Project updated' } },
      },
      delete: {
        summary: 'Delete project (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Project deleted' } },
      },
    },
    '/retry-policies': {
      get: {
        summary: 'List retry policies across authorized projects',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'projectId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: { 200: { description: 'List of retry policies' } },
      },
      post: {
        summary: 'Create a new retry policy (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['projectId', 'name', 'strategy'],
                properties: {
                  projectId: { type: 'string', format: 'uuid' },
                  name: { type: 'string' },
                  strategy: { type: 'string', enum: ['FIXED', 'LINEAR', 'EXPONENTIAL'] },
                  maxAttempts: { type: 'integer', default: 3 },
                  initialDelaySec: { type: 'integer', default: 5 },
                  maxDelaySec: { type: 'integer', default: 300 },
                  jitter: { type: 'boolean', default: true },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Retry policy created' } },
      },
    },
    '/retry-policies/preview': {
      post: {
        summary: 'Preview retry calculation schedule for given parameters',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['strategy'],
                properties: {
                  strategy: { type: 'string', enum: ['FIXED', 'LINEAR', 'EXPONENTIAL'] },
                  maxAttempts: { type: 'integer', default: 5 },
                  initialDelaySec: { type: 'number', default: 5 },
                  maxDelaySec: { type: 'number', default: 300 },
                  jitter: { type: 'boolean', default: false },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Calculated retry schedule' } },
      },
    },
    '/retry-policies/{id}': {
      get: {
        summary: 'Get retry policy by ID',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Retry policy details' } },
      },
      patch: {
        summary: 'Update retry policy (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Retry policy updated' } },
      },
      delete: {
        summary: 'Delete retry policy (Requires ADMIN or OWNER; rejected if attached to queues)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Retry policy deleted' } },
      },
    },
    '/queues': {
      get: {
        summary: 'List queues across authorized projects with filtering and active metrics',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'projectId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'isPaused', in: 'query', schema: { type: 'boolean' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: { 200: { description: 'Paginated list of queues' } },
      },
      post: {
        summary: 'Create a new queue (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['projectId', 'name'],
                properties: {
                  projectId: { type: 'string', format: 'uuid' },
                  name: { type: 'string' },
                  description: { type: 'string' },
                  priority: { type: 'integer', default: 0 },
                  concurrencyLimit: { type: 'integer', default: 10 },
                  retryPolicyId: { type: 'string', format: 'uuid' },
                  isPaused: { type: 'boolean', default: false },
                  rateLimitMax: { type: 'integer' },
                  rateLimitWindowMs: { type: 'integer' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Queue created' } },
      },
    },
    '/queues/{id}': {
      get: {
        summary: 'Get queue details by ID',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Queue details' } },
      },
      patch: {
        summary: 'Update queue parameters (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Queue updated' } },
      },
      delete: {
        summary: 'Delete queue (Requires ADMIN or OWNER; rejected if jobs active)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Queue deleted' } },
      },
    },
    '/queues/{id}/pause': {
      post: {
        summary: 'Pause queue execution (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Queue paused' } },
      },
    },
    '/queues/{id}/resume': {
      post: {
        summary: 'Resume queue execution (Requires ADMIN or OWNER)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Queue resumed' } },
      },
    },
    '/queues/{id}/stats': {
      get: {
        summary: 'Get detailed aggregated performance and status statistics for a queue',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Queue stats breakdown' } },
      },
    },
    '/jobs': {
      get: {
        summary: 'List and search jobs with extensive filtering and pagination',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'queueId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'projectId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'type', in: 'query', schema: { type: 'string' } },
          { name: 'priority', in: 'query', schema: { type: 'integer' } },
          { name: 'batchId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: { 200: { description: 'Paginated job records' } },
      },
      post: {
        summary: 'Create a new job (Immediate, Delayed, or Scheduled)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['queueId', 'type'],
                properties: {
                  queueId: { type: 'string', format: 'uuid' },
                  type: { type: 'string' },
                  payload: { type: 'object' },
                  priority: { type: 'integer', default: 5 },
                  scheduledAt: { type: 'string', format: 'date-time' },
                  delayMs: { type: 'integer' },
                  maxAttempts: { type: 'integer' },
                  idempotencyKey: { type: 'string' },
                  metadata: { type: 'object' },
                  timeout: { type: 'integer' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Job created' }, 200: { description: 'Idempotent existing job returned' } },
      },
    },
    '/jobs/batch': {
      post: {
        summary: 'Atomic creation of a batch of jobs in a single transaction',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['queueId', 'jobs'],
                properties: {
                  queueId: { type: 'string', format: 'uuid' },
                  jobs: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: ['type'],
                      properties: {
                        type: { type: 'string' },
                        payload: { type: 'object' },
                        priority: { type: 'integer' },
                        scheduledAt: { type: 'string', format: 'date-time' },
                        delayMs: { type: 'integer' },
                        maxAttempts: { type: 'integer' },
                        idempotencyKey: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Batch created' } },
      },
    },
    '/jobs/types': {
      get: {
        summary: 'List supported job types and system registry definitions',
        security: [{ BearerAuth: [] }],
        responses: { 200: { description: 'Supported job types registry' } },
      },
    },
    '/jobs/{id}': {
      get: {
        summary: 'Get job details by ID with executions and queue relationships',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Job details' } },
      },
    },
    '/jobs/{id}/cancel': {
      post: {
        summary: 'Cancel a pending, scheduled, or queued job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { reason: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'Job cancelled' } },
      },
    },
    '/jobs/{id}/retry': {
      post: {
        summary: 'Manually re-queue a failed, dead-letter, or cancelled job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { resetAttempts: { type: 'boolean', default: false } },
              },
            },
          },
        },
        responses: { 200: { description: 'Job re-queued for execution' } },
      },
    },
    '/jobs/{id}/executions': {
      get: {
        summary: 'Get execution history attempts for a job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Execution attempts list' } },
      },
    },
    '/jobs/{id}/logs': {
      get: {
        summary: 'Get structured logs for a job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Job log entries' } },
      },
    },
    '/scheduled-jobs': {
      get: {
        summary: 'List recurring scheduled cron jobs',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'projectId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'queueId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'isActive', in: 'query', schema: { type: 'boolean' } },
        ],
        responses: { 200: { description: 'List of scheduled jobs' } },
      },
      post: {
        summary: 'Create a new recurring cron scheduled job',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['projectId', 'queueId', 'name', 'type', 'cronSpec'],
                properties: {
                  projectId: { type: 'string', format: 'uuid' },
                  queueId: { type: 'string', format: 'uuid' },
                  name: { type: 'string' },
                  type: { type: 'string' },
                  payload: { type: 'object' },
                  cronSpec: { type: 'string', example: '0 9 * * *' },
                  timezone: { type: 'string', default: 'UTC' },
                  priority: { type: 'integer', default: 5 },
                  maxAttempts: { type: 'integer', default: 3 },
                  isActive: { type: 'boolean', default: true },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Scheduled job created' } },
      },
    },
    '/scheduled-jobs/{id}': {
      get: {
        summary: 'Get recurring scheduled job details by ID',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Scheduled job details' } },
      },
      patch: {
        summary: 'Update recurring scheduled job specification',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Scheduled job updated' } },
      },
      delete: {
        summary: 'Delete recurring scheduled job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Scheduled job deleted' } },
      },
    },
    '/scheduled-jobs/{id}/pause': {
      post: {
        summary: 'Pause recurring scheduled job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Scheduled job paused' } },
      },
    },
    '/scheduled-jobs/{id}/resume': {
      post: {
        summary: 'Resume recurring scheduled job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Scheduled job resumed' } },
      },
    },
    '/jobs/{id}/retries': {
      get: {
        summary: 'Get complete retry history for a specific job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: {
            description: 'List of retry attempts with delay, error code, classification, and next attempt timestamps',
          },
        },
      },
    },
    '/dlq': {
      get: {
        summary: 'List Dead Letter Queue entries with filtering and pagination',
        security: [{ BearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          { name: 'queueId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'projectId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Paginated DLQ entries' } },
      },
    },
    '/dlq/{id}': {
      get: {
        summary: 'Get DLQ entry details by ID',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'DLQ entry details' } },
      },
      delete: {
        summary: 'Delete DLQ entry and cancel associated job',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'DLQ entry deleted' } },
      },
    },
    '/dlq/{id}/retry': {
      post: {
        summary: 'Manually retry and reprocess a dead letter queue entry back to QUEUED/SCHEDULED',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  resetAttempts: { type: 'boolean', default: true },
                  delayMs: { type: 'integer', default: 0 },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Job reprocessed from DLQ successfully' } },
      },
    },
    '/metrics/reliability': {
      get: {
        summary: 'Get reliability, retry, DLQ, and zombie recovery metrics',
        security: [{ BearerAuth: [] }],
        responses: {
          200: {
            description: 'Reliability statistics including retry counts, success rate, DLQ size, timeout counts, and average attempts',
          },
        },
      },
    },
  },
};
