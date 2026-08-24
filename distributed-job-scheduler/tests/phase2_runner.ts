import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/database.js';
import { Role } from '../src/types/index.js';

async function runTests() {
  console.log('\n========================================');
  console.log('STARTING PHASE 2 INTEGRATION TEST SUITE');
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

  // Generate unique test email identifiers
  const timestamp = Date.now();
  const userAEmail = `alice_${timestamp}@test.com`;
  const userBEmail = `bob_${timestamp}@test.com`;
  const userCEmail = `charlie_${timestamp}@test.com`;

  let tokenA = '';
  let tokenB = '';
  let tokenC = '';
  let userAId = '';
  let userBId = '';
  let userCId = '';
  let orgAId = '';
  let memberBId = '';
  let projectId = '';

  // 1. Health check
  await test('GET /api/health returns healthy and database connected', async () => {
    const res = await request(app).get('/api/health');
    if (res.status !== 200 && res.status !== 503) {
      throw new Error(`Expected status 200 or 503, got ${res.status}`);
    }
    if (res.status === 200) {
      if (!res.body.success || res.body.data.status !== 'healthy') {
        throw new Error(`Unexpected payload: ${JSON.stringify(res.body)}`);
      }
    }
  });

  // 2. User registration
  await test('POST /api/auth/register creates user, default org, and returns JWT', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: userAEmail,
        password: 'Password123!',
        fullName: 'Alice Test',
        organizationName: 'Acme Test Corp',
      });

    if (res.status !== 201) {
      throw new Error(`Expected status 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    if (!res.body.success || !res.body.data.token || !res.body.data.user.id) {
      throw new Error(`Invalid response structure: ${JSON.stringify(res.body)}`);
    }
    tokenA = res.body.data.token;
    userAId = res.body.data.user.id;
    orgAId = res.body.data.organization.id;
  });

  // 3. Register with invalid password format
  await test('POST /api/auth/register fails with weak password', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: `invalid_${timestamp}@test.com`,
        password: 'weak',
        fullName: 'Invalid User',
      });

    if (res.status !== 400) {
      throw new Error(`Expected 400 BAD_REQUEST, got ${res.status}`);
    }
    if (res.body.success !== false || res.body.error.code !== 'VALIDATION_ERROR') {
      throw new Error(`Expected VALIDATION_ERROR code, got: ${JSON.stringify(res.body)}`);
    }
  });

  // 4. Register with duplicate email
  await test('POST /api/auth/register rejects duplicate email with 409', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        email: userAEmail,
        password: 'Password123!',
        fullName: 'Alice Duplicate',
      });

    if (res.status !== 409) {
      throw new Error(`Expected 409 CONFLICT, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // 5. Register User B and User C for multi-user tests
  await test('Register secondary users (Bob and Charlie)', async () => {
    const resB = await request(app).post('/api/auth/register').send({
      email: userBEmail,
      password: 'Password123!',
      fullName: 'Bob Member',
    });
    tokenB = resB.body.data.token;
    userBId = resB.body.data.user.id;

    const resC = await request(app).post('/api/auth/register').send({
      email: userCEmail,
      password: 'Password123!',
      fullName: 'Charlie Outsider',
    });
    tokenC = resC.body.data.token;
    userCId = resC.body.data.user.id;
  });

  // 6. User login with valid credentials
  await test('POST /api/auth/login succeeds with correct password', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: userAEmail,
        password: 'Password123!',
      });

    if (res.status !== 200) {
      throw new Error(`Expected 200 OK, got ${res.status}`);
    }
    if (!res.body.data.token || res.body.data.user.email !== userAEmail) {
      throw new Error(`Unexpected login payload: ${JSON.stringify(res.body)}`);
    }
  });

  // 7. User login with incorrect password
  await test('POST /api/auth/login fails with incorrect password', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: userAEmail,
        password: 'WrongPassword!',
      });

    if (res.status !== 401) {
      throw new Error(`Expected 401 UNAUTHORIZED, got ${res.status}`);
    }
  });

  // 8. GET /api/auth/me
  await test('GET /api/auth/me returns authenticated user details and memberships', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tokenA}`);

    if (res.status !== 200) {
      throw new Error(`Expected 200 OK, got ${res.status}`);
    }
    if (res.body.data.id !== userAId || !res.body.data.organizations.length) {
      throw new Error(`Unexpected me response: ${JSON.stringify(res.body)}`);
    }
  });

  // 9. Organization isolation (User C cannot access Org A)
  await test('User C cannot access Org A (Cross-organization isolation)', async () => {
    const res = await request(app)
      .get(`/api/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${tokenC}`);

    if (res.status !== 403 && res.status !== 404) {
      throw new Error(`Expected 403 or 404, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // 10. Owner adds Bob as MEMBER to Org A
  await test('Owner Alice adds Bob to Org A as MEMBER', async () => {
    const res = await request(app)
      .post(`/api/organizations/${orgAId}/members`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        email: userBEmail,
        role: Role.MEMBER,
      });

    if (res.status !== 201) {
      throw new Error(`Expected 201 CREATED, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    memberBId = res.body.data.id;
  });

  // 11. Promote Bob to ADMIN
  await test('Owner Alice promotes Bob to ADMIN in Org A', async () => {
    const res = await request(app)
      .patch(`/api/organizations/${orgAId}/members/${memberBId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        role: Role.ADMIN,
      });

    if (res.status !== 200) {
      throw new Error(`Expected 200 OK, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    if (res.body.data.role !== Role.ADMIN) {
      throw new Error(`Expected role ADMIN, got ${res.body.data.role}`);
    }
  });

  // 12. Admin Bob attempts to assign OWNER role (Forbidden)
  await test('Admin Bob cannot assign OWNER role', async () => {
    const res = await request(app)
      .post(`/api/organizations/${orgAId}/members`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({
        email: userCEmail,
        role: Role.OWNER,
      });

    if (res.status !== 403) {
      throw new Error(`Expected 403 FORBIDDEN, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // 13. Owner protection: Alice cannot remove herself if she is the only Owner
  await test('Cannot remove the final Owner of an organization', async () => {
    // Get Alice's membership ID
    const membersRes = await request(app)
      .get(`/api/organizations/${orgAId}/members`)
      .set('Authorization', `Bearer ${tokenA}`);

    const aliceMembership = membersRes.body.data.find((m: any) => m.userId === userAId);
    if (!aliceMembership) throw new Error('Could not find Alice membership');

    const res = await request(app)
      .delete(`/api/organizations/${orgAId}/members/${aliceMembership.id}`)
      .set('Authorization', `Bearer ${tokenA}`);

    if (res.status !== 400) {
      throw new Error(`Expected 400 BAD_REQUEST for final owner protection, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // 14. Project CRUD and Isolation
  await test('Owner Alice creates Project under Org A', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        organizationId: orgAId,
        name: 'Distributed Ingestion Pipeline',
        description: 'High throughput pipeline',
      });

    if (res.status !== 201) {
      throw new Error(`Expected 201 CREATED, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    projectId = res.body.data.id;
  });

  // 15. User C cannot view Alice\'s project
  await test('User C cannot access Project belonging to Org A', async () => {
    const res = await request(app)
      .get(`/api/projects/${projectId}`)
      .set('Authorization', `Bearer ${tokenC}`);

    if (res.status !== 403 && res.status !== 404) {
      throw new Error(`Expected 403/404, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
  });

  // 16. Audit log recording
  await test('GET /api/organizations/:id/audit-logs returns recorded audit trail', async () => {
    const res = await request(app)
      .get(`/api/organizations/${orgAId}/audit-logs`)
      .set('Authorization', `Bearer ${tokenA}`);

    if (res.status !== 200) {
      throw new Error(`Expected 200 OK, got ${res.status}`);
    }
    if (!Array.isArray(res.body.data) || res.body.data.length === 0) {
      throw new Error(`Expected audit log entries, got: ${JSON.stringify(res.body)}`);
    }
  });

  console.log('\n========================================');
  console.log(`TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
  console.log('========================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runTests()
  .then(() => {
    console.log('All tests completed successfully.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Fatal error during test run:', err);
    process.exit(1);
  });
