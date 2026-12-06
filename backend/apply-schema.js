// Ek baar chalane ke liye: schema.sql ko DATABASE_URL wale DB pe apply karta hai
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL set nahi hai');
    process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

pool
    .query(sql)
    .then(() => pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1"))
    .then((r) => { console.log('Schema applied. Tables:', r.rows.map((x) => x.table_name).join(', ')); return pool.end(); })
    .catch((e) => { console.error('FAILED:', e.message); process.exit(1); });