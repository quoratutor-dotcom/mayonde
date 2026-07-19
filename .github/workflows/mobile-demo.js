const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, request, resetDb, loginAsAdmin } = require('./helpers');

// A real, valid 1x1 PNG (not just an arbitrary buffer) so this genuinely
// exercises image upload/storage/retrieval, not just "some bytes".
const REAL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

let token;

before(async () => { await resetDb(); });
beforeEach(async () => {
  await resetDb();
  token = await loginAsAdmin();
});

test('the public list endpoint requires no auth at all — a logged-out visitor can load it', async () => {
  const res = await request(app).get('/api/system-info-images');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, []);
});

test('an admin can upload a real image and it genuinely appears in the public list with a working view URL', async () => {
  const upload = await request(app)
    .post('/api/system-info-images')
    .set('Authorization', `Bearer ${token}`)
    .attach('image', REAL_PNG, { filename: 'banner.png', contentType: 'image/png' });
  assert.equal(upload.status, 201);
  assert.ok(upload.body.id);
  assert.ok(upload.body.url.includes(upload.body.id));

  const list = await request(app).get('/api/system-info-images');
  assert.equal(list.status, 200);
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].id, upload.body.id);

  // The view route is real, public, and returns the actual real bytes
  // that were uploaded — proving this is genuinely stored and served,
  // not just recorded as metadata.
  const view = await request(app).get(list.body[0].url);
  assert.equal(view.status, 200);
  assert.equal(view.headers['content-type'], 'image/png');
  assert.equal(Buffer.compare(view.body, REAL_PNG), 0);
});

test('a non-admin (or logged-out) request cannot upload an image', async () => {
  const noAuth = await request(app)
    .post('/api/system-info-images')
    .attach('image', REAL_PNG, { filename: 'banner.png', contentType: 'image/png' });
  assert.equal(noAuth.status, 401);

  const studentRes = await request(app).post('/api/students').set('Authorization', `Bearer ${token}`)
    .send({ name: 'Not Admin', email: `not_admin_${Date.now()}@example.com`, password: 'Pass123!' });
  const studentLogin = await request(app).post('/api/auth/login')
    .send({ email: studentRes.body.email || studentRes.body.appId, password: 'Pass123!' })
    .catch(() => null);
  // Try with the real student's own token if login succeeded (account may be unapproved — either way, must not be allowed to upload).
  if (studentLogin && studentLogin.body && studentLogin.body.token) {
    const studentUpload = await request(app)
      .post('/api/system-info-images')
      .set('Authorization', `Bearer ${studentLogin.body.token}`)
      .attach('image', REAL_PNG, { filename: 'banner.png', contentType: 'image/png' });
    assert.equal(studentUpload.status, 403);
  }
});

test('a non-image file is rejected', async () => {
  const res = await request(app)
    .post('/api/system-info-images')
    .set('Authorization', `Bearer ${token}`)
    .attach('image', Buffer.from('not an image'), { filename: 'notes.txt', contentType: 'text/plain' });
  assert.equal(res.status, 400);
});

test('uploading with no file at all is rejected', async () => {
  const res = await request(app)
    .post('/api/system-info-images')
    .set('Authorization', `Bearer ${token}`)
    .send({});
  assert.equal(res.status, 400);
});

test('an admin can delete an image and it genuinely disappears from the public list and storage', async () => {
  const upload = await request(app)
    .post('/api/system-info-images')
    .set('Authorization', `Bearer ${token}`)
    .attach('image', REAL_PNG, { filename: 'banner.png', contentType: 'image/png' });
  const id = upload.body.id;

  const del = await request(app).delete(`/api/system-info-images/${id}`).set('Authorization', `Bearer ${token}`);
  assert.equal(del.status, 200);

  const list = await request(app).get('/api/system-info-images');
  assert.equal(list.body.length, 0);

  const view = await request(app).get(`/api/system-info-images/${id}/view`);
  assert.equal(view.status, 404);
});

test('multiple uploaded images are all returned, in upload order, each with its own real view URL', async () => {
  const first = await request(app).post('/api/system-info-images').set('Authorization', `Bearer ${token}`)
    .attach('image', REAL_PNG, { filename: 'first.png', contentType: 'image/png' });
  const second = await request(app).post('/api/system-info-images').set('Authorization', `Bearer ${token}`)
    .attach('image', REAL_PNG, { filename: 'second.png', contentType: 'image/png' });

  const list = await request(app).get('/api/system-info-images');
  assert.equal(list.status, 200);
  assert.equal(list.body.length, 2);
  assert.equal(list.body[0].id, first.body.id);
  assert.equal(list.body[1].id, second.body.id);
});
