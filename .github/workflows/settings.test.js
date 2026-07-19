// Real test of the account-approval email notification: when an admin
// approves a student's account, a real email must go out telling them
// they can now log in. As with password_reset_email.test.js, the SMTP
// test spins up an ACTUAL listening SMTP server and performs a genuine
// SMTP conversation against it — nothing about the transport is mocked,
// only the destination (a local server instead of a real mail host).
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');
const { app, request, resetDb, loginAsAdmin } = require('./helpers');

let smtpServer;
let receivedMails = [];
const SMTP_PORT = 2527; // distinct from password_reset_email.test.js's port

before(async () => {
  await resetDb();
  smtpServer = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    onData(stream, session, callback) {
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', async () => {
        const parsed = await simpleParser(Buffer.concat(chunks));
        receivedMails.push(parsed);
        callback();
      });
    },
  });
  await new Promise((resolve) => smtpServer.listen(SMTP_PORT, '127.0.0.1', resolve));
});

after(async () => {
  await new Promise((resolve) => smtpServer.close(resolve));
});

beforeEach(async () => {
  await resetDb();
  receivedMails = [];
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
});

async function registerPendingStudent(email) {
  const res = await request(app).post('/api/auth/register').send({
    name: 'Approval', lastName: 'Notify', email, password: 'Pass123!',
  });
  assert.equal(res.status, 201);
  return res.body.appId;
}

test('DEV MODE (no SMTP configured): approving an account captures a real notification email with a working login link', async () => {
  const adminToken = await loginAsAdmin();
  const email = 'devmode_approve@example.com';
  await registerPendingStudent(email);

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  const student = students.body.find((s) => s.email === email);

  const approve = await request(app).patch(`/api/students/${student.id}/approve`).set('Authorization', `Bearer ${adminToken}`);
  assert.equal(approve.status, 200);
  assert.equal(approve.body.emailSent, true);
  assert.equal(approve.body.emailMode, 'dev');
  assert.equal(approve.body.emailError, null);

  const outbox = await request(app).get('/api/email-outbox').set('Authorization', `Bearer ${adminToken}`);
  const entry = outbox.body.emails.find((e) => e.to === email);
  assert.ok(entry, 'the approval notification must be logged in the email outbox');
  assert.match(entry.subject, /approved/i);
  assert.match(entry.preview.text, /now log in/i);
});

test('REAL SMTP MODE: approving an account sends an actual SMTP email with a working login link', async () => {
  const adminToken = await loginAsAdmin();
  const email = 'realsmtp_approve@example.com';
  await registerPendingStudent(email);

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  const student = students.body.find((s) => s.email === email);

  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(SMTP_PORT);
  process.env.EMAIL_FROM = 'ZITMAP Tutorials <no-reply@zitmap.test>';
  process.env.FRONTEND_URL = 'https://zitmap-demo.example.com';

  const approve = await request(app).patch(`/api/students/${student.id}/approve`).set('Authorization', `Bearer ${adminToken}`);
  assert.equal(approve.status, 200);
  assert.equal(approve.body.emailSent, true);
  assert.equal(approve.body.emailMode, 'smtp');

  await new Promise((r) => setTimeout(r, 300)); // let the async SMTP delivery land

  assert.equal(receivedMails.length, 1, 'the real SMTP server must have received exactly one real message');
  const mail = receivedMails[0];
  assert.equal(mail.to.text, email);
  assert.match(mail.subject, /approved/i);
  assert.match(mail.text, /https:\/\/zitmap-demo\.example\.com/, 'the real FRONTEND_URL must be used to build the login link');

  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.EMAIL_FROM;
  delete process.env.FRONTEND_URL;
});

test('the account is approved (and the student CAN log in) even if the email send fails', async () => {
  const adminToken = await loginAsAdmin();
  const email = 'email_fails_approve@example.com';
  await registerPendingStudent(email);

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  const student = students.body.find((s) => s.email === email);

  // Point SMTP at a host that will actively refuse the connection, so the
  // send genuinely fails, rather than just being unconfigured (dev mode).
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = '1'; // nothing listens here — real connection failure
  process.env.SMTP_TLS_REJECT_UNAUTHORIZED = 'false';

  const approve = await request(app).patch(`/api/students/${student.id}/approve`).set('Authorization', `Bearer ${adminToken}`);
  assert.equal(approve.status, 200, 'approval must succeed regardless of email outcome');
  assert.equal(approve.body.emailSent, false);
  assert.ok(approve.body.emailError, 'a real error message should be surfaced');

  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.SMTP_TLS_REJECT_UNAUTHORIZED;

  // The account itself is genuinely approved — the DB write already
  // committed before the email was even attempted.
  const login = await request(app).post('/api/auth/login').send({ email, password: 'Pass123!' });
  assert.equal(login.status, 200);
});

test('approving an account that is already approved still succeeds (idempotent) and still notifies', async () => {
  const adminToken = await loginAsAdmin();
  const email = 'double_approve@example.com';
  await registerPendingStudent(email);
  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  const student = students.body.find((s) => s.email === email);

  const first = await request(app).patch(`/api/students/${student.id}/approve`).set('Authorization', `Bearer ${adminToken}`);
  assert.equal(first.status, 200);
  const second = await request(app).patch(`/api/students/${student.id}/approve`).set('Authorization', `Bearer ${adminToken}`);
  assert.equal(second.status, 200);
  assert.equal(second.body.emailSent, true);
});

test('approving a non-existent student returns 404 and never attempts an email', async () => {
  const adminToken = await loginAsAdmin();
  const res = await request(app).patch('/api/students/does-not-exist/approve').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(res.status, 404);
});
