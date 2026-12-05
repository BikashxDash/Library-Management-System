const request = require('supertest');
const app = require('../server');
const pool = require('../config/db');

describe('Fines Calculation & Payment Test Suite', () => {
  let adminToken;
  let memberId;
  let bookId;
  let fineId;
  const futureDueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  beforeAll(async () => {
    // Admin login
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: process.env.SEED_ADMIN_EMAIL || 'admin@example.com', password: process.env.SEED_ADMIN_PASSWORD || 'admin123' });
    adminToken = adminLogin.body.token;

    // Create a test member
    const memberEmail = `finetest_${Date.now()}@example.com`;
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Fine Test Member', email: memberEmail, password: 'password123' });
    await request(app)
      .put(`/api/auth/approve/${regRes.body.user.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    const memRes = await pool.query('SELECT id FROM members WHERE email = $1', [memberEmail]);
    memberId = memRes.rows[0].id;

    // Create a test book
    const bookRes = await request(app)
      .post('/api/books')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: `Fine Test Book ${Date.now()}`,
        author: 'Fine Author',
        isbn: `FT-${String(Date.now()).slice(-10)}`,
        category: 'fiction',
        total_copies: 2,
      });
    bookId = bookRes.body.id;
  });

  afterAll(async () => {
    if (bookId) {
      await pool.query('DELETE FROM fines WHERE member_id = $1', [memberId]);
      await pool.query('DELETE FROM transactions WHERE member_id = $1', [memberId]);
      await pool.query('DELETE FROM books WHERE id = $1', [bookId]);
      await pool.query('DELETE FROM members WHERE id = $1', [memberId]);
      await pool.query("DELETE FROM users WHERE email LIKE 'finetest_%@example.com'");
    }
  });

  test('Late return generates fine based on calendar days and FINE_PER_DAY', async () => {
    // Issue book
    const issueRes = await request(app)
      .post('/api/transactions/issue')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        book_id: bookId,
        member_id: memberId,
        due_date: futureDueDate,
      });
    const txId = issueRes.body.transaction.id;

    // Simulate overdue by 3 days in the past
    await pool.query("UPDATE transactions SET due_date = CURRENT_DATE - INTERVAL '3 days' WHERE id = $1", [txId]);

    // Return book
    const returnRes = await request(app)
      .put(`/api/transactions/return/${txId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(returnRes.status).toBe(200);
    expect(returnRes.body.fine).toBeDefined();
    expect(returnRes.body.fine.days_late).toBe(3);

    const finePerDay = Number(process.env.FINE_PER_DAY) || 5;
    expect(Number(returnRes.body.fine.amount)).toBe(3 * finePerDay);
    expect(returnRes.body.fine.status).toBe('unpaid');

    fineId = returnRes.body.fine.id;
  });

  test('Member with unpaid fines is blocked from borrowing new books', async () => {
    const res = await request(app)
      .post('/api/transactions/issue')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        book_id: bookId,
        member_id: memberId,
        due_date: futureDueDate,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unpaid fines/i);
  });

  test('Admin marks fine as paid', async () => {
    const res = await request(app)
      .put(`/api/fines/pay/${fineId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.fine.status).toBe('paid');
  });

  test('Once fine is paid, book issue succeeds', async () => {
    const res = await request(app)
      .post('/api/transactions/issue')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        book_id: bookId,
        member_id: memberId,
        due_date: futureDueDate,
      });

    expect(res.status).toBe(201);
    expect(res.body.transaction.status).toBe('issued');
  });
});
