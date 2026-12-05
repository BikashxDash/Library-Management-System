const request = require('supertest');
const app = require('../server');
const pool = require('../config/db');

describe('Issue & Return Books Test Suite', () => {
  let adminToken;
  let memberToken;
  let memberId;
  let bookId;
  const futureDueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  beforeAll(async () => {
    // Admin login
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: process.env.SEED_ADMIN_EMAIL || 'admin@example.com', password: process.env.SEED_ADMIN_PASSWORD || 'admin123' });
    adminToken = adminLogin.body.token;

    // Create an approved test member
    const memberEmail = `issuetest_${Date.now()}@example.com`;
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Issue Test Member', email: memberEmail, password: 'password123' });
    await request(app)
      .put(`/api/auth/approve/${regRes.body.user.id}`)
      .set('Authorization', `Bearer ${adminToken}`);

    const memLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: memberEmail, password: 'password123' });
    memberToken = memLogin.body.token;

    const memRes = await pool.query('SELECT id FROM members WHERE email = $1', [memberEmail]);
    memberId = memRes.rows[0].id;

    // Create a test book with total_copies: 1
    const bookRes = await request(app)
      .post('/api/books')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: `Issue Test Book ${Date.now()}`,
        author: 'Jest Author',
        isbn: `IT-${String(Date.now()).slice(-10)}`,
        category: 'fiction',
        total_copies: 1,
      });
    bookId = bookRes.body.id;
  });

  afterAll(async () => {
    // Clean up
    if (bookId) {
      await pool.query('DELETE FROM fines WHERE member_id = $1', [memberId]);
      await pool.query('DELETE FROM transactions WHERE member_id = $1', [memberId]);
      await pool.query('DELETE FROM reservations WHERE member_id = $1', [memberId]);
      await pool.query('DELETE FROM books WHERE id = $1', [bookId]);
      await pool.query('DELETE FROM members WHERE id = $1', [memberId]);
      await pool.query("DELETE FROM users WHERE email LIKE 'issuetest_%@example.com'");
    }
  });

  test('POST /api/transactions/issue issues book and decrements available_copies', async () => {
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

    // Verify available_copies is 0
    const bookCheck = await pool.query('SELECT available_copies FROM books WHERE id = $1', [bookId]);
    expect(bookCheck.rows[0].available_copies).toBe(0);
  });

  test('Cannot issue same book twice to same member', async () => {
    const res = await request(app)
      .post('/api/transactions/issue')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        book_id: bookId,
        member_id: memberId,
        due_date: futureDueDate,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/already issued/i);
  });

  test('Cannot issue book when available_copies is 0', async () => {
    // Another member tries to borrow same book
    const otherMember = await pool.query(
      "INSERT INTO members (name, email) VALUES ('Other Member', $1) RETURNING id",
      [`other_${Date.now()}@example.com`]
    );
    const otherId = otherMember.rows[0].id;

    const res = await request(app)
      .post('/api/transactions/issue')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        book_id: bookId,
        member_id: otherId,
        due_date: futureDueDate,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no copies available/i);

    await pool.query('DELETE FROM members WHERE id = $1', [otherId]);
  });

  test('Return book on-time restores available_copies without fine', async () => {
    const tx = await pool.query(
      "SELECT id FROM transactions WHERE book_id = $1 AND member_id = $2 AND status = 'issued'",
      [bookId, memberId]
    );
    const txId = tx.rows[0].id;

    const res = await request(app)
      .put(`/api/transactions/return/${txId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.transaction.status).toBe('returned');
    expect(res.body.fine).toBeNull();

    // Verify copies restored
    const bookCheck = await pool.query('SELECT available_copies FROM books WHERE id = $1', [bookId]);
    expect(bookCheck.rows[0].available_copies).toBe(1);
  });

  test('Cannot return an already returned book', async () => {
    const tx = await pool.query(
      "SELECT id FROM transactions WHERE book_id = $1 AND member_id = $2 AND status = 'returned' ORDER BY id DESC LIMIT 1",
      [bookId, memberId]
    );
    const txId = tx.rows[0].id;

    const res = await request(app)
      .put(`/api/transactions/return/${txId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/already returned/i);
  });
});
