// Ye backend ka main entry point hai - server yahi se start hota hai

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// DB connection file ko import kar rahe hain
require('./config/db');

// Saare routes import kar rahe hain
const bookRoutes = require('./routes/bookRoutes');
const memberRoutes = require('./routes/memberRoutes');
const transactionRoutes = require('./routes/transactionRoutes');
const authRoutes = require('./routes/authRoutes');
const fineRoutes = require('./routes/fineRoutes');
const reservationRoutes = require('./routes/reservationRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');

const app = express();

// Render/Vercel jaise proxy ke peeche real client IP chahiye (rate limiter ke liye)
app.set('trust proxy', 1);

// Security headers (Helmet)
app.use(helmet());

// CORS: FRONTEND_URL set hai to sirf wahi origin allowed, warna (local dev) sab
app.use(cors(process.env.FRONTEND_URL ? { origin: process.env.FRONTEND_URL.split(',') } : {}));
app.use(express.json());

// Rate limiter for authentication routes (/api/auth) - brute force protection
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 50,                  // 50 requests per 15 minutes per IP
  message: { error: 'Too many login/registration attempts. Please try again after 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/auth', authLimiter);

// Health check route
app.get('/api/health', (req, res) => {
  res.json({ message: 'Server is running fine' });
});

// Saare routes ko connect kar rahe hain
app.use('/api/books', bookRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/fines', fineRoutes);
app.use('/api/reservations', reservationRoutes);
app.use('/api/dashboard', dashboardRoutes);

// 404 handler for undefined routes
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Central Error Handler Middleware
// Har unhandled error ya next(err) yahan aayega
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  // Common PostgreSQL errors ko user-friendly 4xx me badlo (500 + raw SQL message nahi)
  if (err.code === '22P02' || err.code === '22007' || err.code === '22008') {
    return res.status(400).json({ error: 'Invalid input value' });
  }
  if (err.code === '23503') {
    return res.status(409).json({ error: 'Cannot delete: this record is referenced by other records (history)' });
  }
  if (err.code === '23505') {
    return res.status(409).json({ error: 'A record with this value already exists' });
  }

  console.error('Unhandled server error:', err.message);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    // 500 pe internal details client ko mat bhejo
    error: status >= 500 ? 'Internal server error' : err.message,
  });
});

// Server ko start karna (sirf tab jab file directly chal rahi ho, test suite me nahi)
const PORT = process.env.PORT || 5000;
if (process.env.NODE_ENV !== 'test') {
  if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET is not set. Refusing to start.');
    process.exit(1);
  }
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
