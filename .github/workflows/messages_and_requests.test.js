const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, resetDb, loginAsAdmin, createAndLoginStudent } = require('./helpers');

before(async () => { await resetDb(); });
beforeEach(async () => { await resetDb(); });

test('recording a manual payment as already PAID automatically unlocks the term — no separate admin step needed', async () => {
  const adminToken = await loginAsAdmin();
  const student = await createAndLoginStudent(adminToken);

  const record = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`)
    .send({ studentId: student.id, amount: 500, term: 'term2', status: 'paid', network: 'airtel' });
  assert.equal(record.status, 201);

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(students.body.find((s) => s.id === student.id).termActivation.term2, true);

  const payments = await request(app).get('/api/payments').set('Authorization', `Bearer ${adminToken}`);
  const paymentRecord = payments.body.find((p) => p.studentId === student.id);
  assert.equal(paymentRecord.network, 'airtel');
  assert.equal(paymentRecord.provider, 'manual');
});

test('recording a manual payment as PENDING does NOT unlock the term until marked paid', async () => {
  const adminToken = await loginAsAdmin();
  const student = await createAndLoginStudent(adminToken);

  await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`)
    .send({ studentId: student.id, amount: 500, term: 'term2', status: 'pending', network: 'mtn' });

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  assert.ok(!students.body.find((s) => s.id === student.id).termActivation?.term2);
});

test('marking a pending manual payment paid via PATCH /:id/status unlocks the term', async () => {
  const adminToken = await loginAsAdmin();
  const student = await createAndLoginStudent(adminToken);

  const record = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`)
    .send({ studentId: student.id, amount: 500, term: 'term3', status: 'pending', network: 'zamtel' });

  await request(app).patch(`/api/payments/${record.body.id}/status`).set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'paid' });

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(students.body.find((s) => s.id === student.id).termActivation.term3, true);
});

test('marking a payment REJECTED does not unlock the term', async () => {
  const adminToken = await loginAsAdmin();
  const student = await createAndLoginStudent(adminToken);

  const record = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`)
    .send({ studentId: student.id, amount: 500, term: 'term2', status: 'pending' });

  await request(app).patch(`/api/payments/${record.body.id}/status`).set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'rejected' });

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  assert.ok(!students.body.find((s) => s.id === student.id).termActivation?.term2);
});

test('the general payment edit endpoint also unlocks the term if status is changed to paid', async () => {
  const adminToken = await loginAsAdmin();
  const student = await createAndLoginStudent(adminToken);

  const record = await request(app).post('/api/payments').set('Authorization', `Bearer ${adminToken}`)
    .send({ studentId: student.id, amount: 500, term: 'term2', status: 'pending' });

  await request(app).patch(`/api/payments/${record.body.id}`).set('Authorization', `Bearer ${adminToken}`)
    .send({ status: 'paid', network: 'bank' });

  const students = await request(app).get('/api/students').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(students.body.find((s) => s.id === student.id).termActivation.term2, true);
});

test('admin-configured receiving numbers (Airtel/MTN/Zamtel) are saved and returned by settings', async () => {
  const adminToken = await loginAsAdmin();
  const res = await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    .send({ receivingAirtel: '0977111111', receivingMtn: '0966222222', receivingZamtel: '0955333333' });
  assert.equal(res.status, 200);

  const settings = await request(app).get('/api/settings');
  assert.equal(settings.body.receiving_airtel, '0977111111');
  assert.equal(settings.body.receiving_mtn, '0966222222');
  assert.equal(settings.body.receiving_zamtel, '0955333333');
});

test('the registered account name for each network is saved and returned alongside its number', async () => {
  const adminToken = await loginAsAdmin();
  const res = await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    .send({
      receivingAirtel: '0977111111', receivingAirtelName: 'John Banda',
      receivingMtn: '0966222222', receivingMtnName: 'Mary Phiri',
    });
  assert.equal(res.status, 200);

  const settings = await request(app).get('/api/settings');
  assert.equal(settings.body.receiving_airtel_name, 'John Banda');
  assert.equal(settings.body.receiving_mtn_name, 'Mary Phiri');
  // Zamtel's name was never set — must default to empty, not error or leak another network's value.
  assert.equal(settings.body.receiving_zamtel_name, '');
});

test('updating just the number for a network does not wipe out its already-saved account name', async () => {
  const adminToken = await loginAsAdmin();
  await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    .send({ receivingAirtel: '0977111111', receivingAirtelName: 'John Banda' });

  // A later, separate update that only touches the number.
  await request(app).put('/api/settings').set('Authorization', `Bearer ${adminToken}`)
    .send({ receivingAirtel: '0977999999' });

  const settings = await request(app).get('/api/settings');
  assert.equal(settings.body.receiving_airtel, '0977999999');
  assert.equal(settings.body.receiving_airtel_name, 'John Banda', 'the account name must survive an update that only touched the number');
});
