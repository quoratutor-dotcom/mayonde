// Proves the Vercel serverless adapter (../../api/index.js) is a real,
// working substitute for the normal server.js/app.listen() path used by
// every other host — driven through supertest exactly like every other
// test file in this project, just pointed at the serverless handler
// instead of the plain Express app.
const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const db = require('../db/database');

const vercelHandler = require('../../api/index.js');

const TABLES = [
  'admins', 'students', 'schools', 'programs', 'courses',
  'files', 'tests', 'announcements', 'payments', 'messages', 'course_requests',
  'password_resets', 'email_outbox',
];

async function resetDb() {
  await db.initDb();
  await db.pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
  await db.pool.query(`DELETE FROM settings`);
  await db.initDb();
}

before(async () => { await resetDb(); });
beforeEach(async () => { await resetDb(); });

test('cold start: the very first request through the Vercel handler lazily initializes the DB and reports healthy', async () => {
  const res = await request(vercelHandler).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.db, 'connected');
});

test('warm invocation: a second request reuses the cached init (still healthy, no re-initialization errors)', async () => {
  await request(vercelHandler).get('/api/health');
  const res = await request(vercelHandler).get('/api/health');
  assert.equal(res.status, 200);
});

test('the Vercel handler serves real authenticated routes exactly like the standard Express app', async () => {
  const login = await request(vercelHandler)
    .post('/api/auth/login')
    .send({ email: process.env.DEFAULT_ADMIN_EMAIL, password: process.env.DEFAULT_ADMIN_PASSWORD });
  assert.equal(login.status, 200);
  assert.ok(login.body.token);

  const students = await request(vercelHandler)
    .get('/api/students')
    .set('Authorization', `Bearer ${login.body.token}`);
  assert.equal(students.status, 200);
  assert.ok(Array.isArray(students.body));
});

test('the Vercel handler enforces auth exactly like the standard app (401 without a token)', async () => {
  const res = await request(vercelHandler).get('/api/students');
  assert.equal(res.status, 401);
});

test('the Vercel handler serves the real static frontend HTML for non-API paths', async () => {
  const res = await request(vercelHandler).get('/');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(res.text, /ZITMAP/);
});

test('a full real write (creating a course) round-trips correctly through the Vercel handler', async () => {
  const login = await request(vercelHandler)
    .post('/api/auth/login')
    .send({ email: process.env.DEFAULT_ADMIN_EMAIL, password: process.env.DEFAULT_ADMIN_PASSWORD });
  const token = login.body.token;

  const created = await request(vercelHandler)
    .post('/api/courses')
    .set('Authorization', `Bearer ${token}`)
    .send({ title: 'Vercel Handler Test Course' });
  assert.equal(created.status, 201);

  const list = await request(vercelHandler).get('/api/courses').set('Authorization', `Bearer ${token}`);
  assert.ok(list.body.some((c) => c.title === 'Vercel Handler Test Course'));
});
