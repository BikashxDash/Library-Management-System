const request = require('supertest');
const app = require('../server');
const pool = require('../config/db');
const bcrypt = require('bcryptjs');

describe('Auth & User Lifecycle Test Suite', () => {
  let adminToken;
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
  const adminPass = process.env.SEED_ADMIN_PASSWORD || 'admin123';

  beforeAll(async () => {
    // Ensure admin user exists
    const existing = await pool.query('SELECT * FROM users WHERE email = $1', [adminEmail]);
    if (existing.rows.length === 0) {
      const hash = await bcrypt.hash(adminPass, 10);
      await pool.query(
        "INSERT INTO users (name, email, password, role, status) VALUES ('Admin', $1, $2, 'admin', 'approved')",
        [adminEmail, hash]
      );
    }

    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: adminEmail, password: adminPass });
    adminToken = res.body.token;
  });

  afterAll(async () => {
    // Clean up test users
    await pool.query("DELETE FROM users WHERE email LIKE 'authtest_%@example.com'");
  });

  test('POST /api/auth/register creates user with status pending', async () => {
    const email = `authtest_${Date.now()}@example.com`;
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Auth Test User', email, password: 'password123' });

    expect(res.status).toBe(201);
    expect(res.body.user).toBeDefined();
    expect(res.body.user.status).toBe('pending');
    expect(res.body.user.role).toBe('member');
  });

  test('POST /api/auth/login blocks pending users with 403', async () => {
    const email = `authtest_pending_${Date.now()}@example.com`;
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Pending User', email, password: 'password123' });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'password123' });

    expect(loginRes.status).toBe(403);
    expect(loginRes.body.error).toMatch(/pending/i);
  });

  test('Admin approves user and member record is created', async () => {
    const email = `authtest_approve_${Date.now()}@example.com`;
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Approve User', email, password: 'password123' });

    const userId = regRes.body.user.id;

    // Approve as admin
    const approveRes = await request(app)
      .put(`/api/auth/approve/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.user.status).toBe('approved');

    // Verify member record was auto-created
    const memberCheck = await pool.query('SELECT * FROM members WHERE email = $1', [email]);
    expect(memberCheck.rows.length).toBe(1);

    // Now user can log in
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'password123' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeDefined();
  });

  test('POST /api/auth/login blocks rejected users with 403', async () => {
    const email = `authtest_reject_${Date.now()}@example.com`;
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Reject User', email, password: 'password123' });

    const userId = regRes.body.user.id;

    // Reject as admin
    await request(app)
      .put(`/api/auth/reject/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    // Try logging in
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'password123' });

    expect(loginRes.status).toBe(403);
    expect(loginRes.body.error).toMatch(/rejected/i);
  });

  test('Admin-only endpoints reject non-admin users with 403', async () => {
    const email = `authtest_nonadmin_${Date.now()}@example.com`;
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Regular Member', email, password: 'password123' });

    await request(app)
      .put(`/api/auth/approve/${regRes.body.user.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    const memberLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'password123' });

    const memberToken = memberLogin.body.token;

    // Try to access pending users as member
    const res = await request(app)
      .get('/api/auth/pending-users')
      .set('Authorization', `Bearer ${memberToken}`);

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/admin only/i);
  });
});

