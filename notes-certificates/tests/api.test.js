// Automated tests for the Notes & Certificates service.
// Run inside notes-certificates:  npm test
// Needs the same .env as the server (DATABASE_URL, JWT_SECRET, S3_BUCKET, S3_ENDPOINT) and Floci running.
// The tests create their OWN users, courses and enrollments (emails like lamees-test-...@test.com)
// and delete everything they created at the end, so nobody else's rows are touched.
require('dotenv').config({ quiet: true });
process.env.NODE_ENV = 'test';
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const pool = require('../db');
const app = require('../app');
const fileStorage = require('../repositories/fileStorage');

const RUN = Date.now();
let server;
let base;
const ids = { users: [], courses: [] };
let studentA, studentB, instructor;
let tokenA, tokenB, tokenInstructor;
let courseActive, courseActive2, courseDropped, courseCompleted, courseNotEnrolled;
let moduleA1, moduleA2, moduleOther;

// ---------- helpers ----------

async function makeUser(name, role) {
  const r = await pool.query(
    "INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, 'not-a-real-hash', $3) RETURNING id, role",
    [name, `lamees-test-${name}-${RUN}@test.com`, role]
  );
  ids.users.push(r.rows[0].id);
  return r.rows[0];
}

async function makeCourse(title) {
  const r = await pool.query(
    "INSERT INTO courses (title, instructor_id, status) VALUES ($1, $2, 'published') RETURNING id",
    [`${title} ${RUN}`, instructor.id]
  );
  ids.courses.push(r.rows[0].id);
  return r.rows[0].id;
}

async function makeModule(courseId, position) {
  const r = await pool.query(
    'INSERT INTO modules (course_id, title, position) VALUES ($1, $2, $3) RETURNING id',
    [courseId, 'Module ' + position, position]
  );
  return r.rows[0].id;
}

async function enroll(studentId, courseId, status) {
  await pool.query(
    'INSERT INTO enrollments (student_id, course_id, status) VALUES ($1, $2, $3)',
    [studentId, courseId, status]
  );
}

const tokenFor = (user) => jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });

async function call(method, path, { token, json, form, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  let body;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (raw !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = raw;
  } else if (form) {
    body = form;
  }
  const res = await fetch(base + path, { method, headers, body });
  const type = res.headers.get('content-type') || '';
  let data = null;
  if (type.includes('application/json')) data = await res.json();
  else if (res.status !== 204) data = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
}

// Small but real file contents (first bytes are what matter for the type check)
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function fileForm(buffer, name, type, extra = {}, field = 'file') {
  const form = new FormData();
  form.append(field, new Blob([buffer], { type }), name);
  for (const [k, v] of Object.entries(extra)) form.append(k, String(v));
  return form;
}

// ---------- setup and cleanup ----------

before(async () => {
  instructor = await makeUser('teacher', 'instructor');
  studentA = await makeUser('a', 'student');
  studentB = await makeUser('b', 'student');
  tokenA = tokenFor(studentA);
  tokenB = tokenFor(studentB);
  tokenInstructor = tokenFor(instructor);

  courseActive = await makeCourse('Active course');
  courseActive2 = await makeCourse('Second active course');
  courseDropped = await makeCourse('Dropped course');
  courseCompleted = await makeCourse('Completed course');
  courseNotEnrolled = await makeCourse('Not enrolled course');
  moduleA1 = await makeModule(courseActive, 1);
  moduleA2 = await makeModule(courseActive, 2);
  moduleOther = await makeModule(courseActive2, 1);

  await enroll(studentA.id, courseActive, 'active');
  await enroll(studentA.id, courseActive2, 'active');
  await enroll(studentA.id, courseDropped, 'dropped');
  await enroll(studentA.id, courseCompleted, 'completed');
  await enroll(studentB.id, courseActive, 'active');

  server = app.listen(0);
  base = 'http://localhost:' + server.address().port;
});

after(async () => {
  // Remove any certificate files the tests left in S3, then all test rows
  const left = await pool.query('SELECT storage_key FROM certificates WHERE user_id = ANY($1)', [ids.users]);
  for (const row of left.rows) await fileStorage.deleteFile(row.storage_key).catch(() => {});
  await pool.query('DELETE FROM notes WHERE user_id = ANY($1)', [ids.users]);
  await pool.query('DELETE FROM certificates WHERE user_id = ANY($1)', [ids.users]);
  await pool.query('DELETE FROM enrollments WHERE course_id = ANY($1)', [ids.courses]);
  await pool.query('DELETE FROM courses WHERE id = ANY($1)', [ids.courses]); // modules cascade
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids.users]);
  server.close();
  await pool.end();
});

// ---------- tests ----------

describe('health and login checks', () => {
  test('GET /api/health is 200', async () => {
    const r = await call('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.data.status, 'ok');
  });

  test('no token is 401', async () => {
    const r = await call('GET', '/api/notes');
    assert.equal(r.status, 401);
    assert.ok(r.data.error);
  });

  test('a fake token is 401', async () => {
    const r = await call('GET', '/api/notes', { token: 'abc.def.ghi' });
    assert.equal(r.status, 401);
  });

  test('an expired token is 401', async () => {
    const old = jwt.sign({ id: studentA.id, role: 'student', exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);
    const r = await call('GET', '/api/notes', { token: old });
    assert.equal(r.status, 401);
  });

  test('an instructor cannot use notes or certificates (403)', async () => {
    assert.equal((await call('GET', '/api/notes', { token: tokenInstructor })).status, 403);
    assert.equal((await call('GET', '/api/certificates', { token: tokenInstructor })).status, 403);
  });

  test('unknown route is a JSON 404', async () => {
    const r = await call('GET', '/api/nothing-here');
    assert.equal(r.status, 404);
    assert.equal(r.data.error, 'Route not found');
  });
});

describe('notes', () => {
  let noteLinked, notePlain;

  test('create a note linked to a course and module (201), tags cleaned', async () => {
    const r = await call('POST', '/api/notes', {
      token: tokenA,
      json: { title: '  Week 1 summary ', body: 'Big O notation is 100% important', tags: ['Exam', 'exam', ' week1 '], course_id: courseActive, module_id: moduleA1 },
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.title, 'Week 1 summary');
    assert.deepEqual(r.data.tags, ['exam', 'week1']);
    assert.equal(r.data.course_id, courseActive);
    assert.equal(r.data.module_id, moduleA1);
    assert.equal(r.data.module_title, 'Module 1');
    noteLinked = r.data;
  });

  test('create a note with no course (201)', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 'Shopping', body: 'Buy a notebook' } });
    assert.equal(r.status, 201);
    assert.equal(r.data.course_id, null);
    assert.deepEqual(r.data.tags, []);
    notePlain = r.data;
  });

  test('missing title or body is 400', async () => {
    const a = await call('POST', '/api/notes', { token: tokenA, json: { body: 'x' } });
    const b = await call('POST', '/api/notes', { token: tokenA, json: { title: 'x', body: '   ' } });
    const c = await call('POST', '/api/notes', { token: tokenA });
    assert.equal(a.status, 400); assert.equal(a.data.error, 'title is required');
    assert.equal(b.status, 400); assert.equal(b.data.error, 'body is required');
    assert.equal(c.status, 400);
  });

  test('bad tags are 400', async () => {
    const notList = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', tags: 'exam' } });
    const tooMany = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', tags: Array.from({ length: 11 }, (_, i) => 't' + i) } });
    const tooLong = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', tags: ['x'.repeat(31)] } });
    assert.equal(notList.status, 400);
    assert.equal(tooMany.status, 400);
    assert.equal(tooLong.status, 400);
  });

  test('title over 200 characters is 400', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 'x'.repeat(201), body: 'b' } });
    assert.equal(r.status, 400);
  });

  test('course_id that is not a positive whole number is 400', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', course_id: 'abc' } });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'course_id must be a positive whole number');
  });

  test('module_id without course_id is 400', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', module_id: moduleA1 } });
    assert.equal(r.status, 400);
  });

  test('course the student is not enrolled in is 403', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', course_id: courseNotEnrolled } });
    assert.equal(r.status, 403);
  });

  test('course the student dropped is 403', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', course_id: courseDropped } });
    assert.equal(r.status, 403);
  });

  test('completed course is 403 for notes (must be active)', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', course_id: courseCompleted } });
    assert.equal(r.status, 403);
  });

  test('module from a different course is 400', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', course_id: courseActive, module_id: moduleOther } });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'This module does not belong to the chosen course');
  });

  test('module that does not exist is 404', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, json: { title: 't', body: 'b', course_id: courseActive, module_id: 99999999 } });
    assert.equal(r.status, 404);
  });

  test('broken JSON is 400', async () => {
    const r = await call('POST', '/api/notes', { token: tokenA, raw: '{"title": ' });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'Request body is not valid JSON');
  });

  test('list shows only my notes', async () => {
    await call('POST', '/api/notes', { token: tokenB, json: { title: 'B secret', body: 'from B' } });
    const a = await call('GET', '/api/notes', { token: tokenA });
    assert.equal(a.status, 200);
    assert.equal(a.data.total, 2);
    assert.ok(a.data.notes.every((n) => n.user_id === studentA.id));
  });

  test('search by keyword in title or body', async () => {
    const byBody = await call('GET', '/api/notes?search=big%20o', { token: tokenA });
    assert.equal(byBody.data.total, 1);
    assert.equal(byBody.data.notes[0].id, noteLinked.id);
    const byTitle = await call('GET', '/api/notes?search=shopping', { token: tokenA });
    assert.equal(byTitle.data.total, 1);
    const none = await call('GET', '/api/notes?search=zzzz', { token: tokenA });
    assert.equal(none.data.total, 0);
  });

  test('search for % is treated as text, not a wildcard', async () => {
    const r = await call('GET', '/api/notes?search=100%25', { token: tokenA });
    assert.equal(r.data.total, 1);
    const r2 = await call('GET', '/api/notes?search=%25%25', { token: tokenA });
    assert.equal(r2.data.total, 0);
  });

  test('filter by course_id and by tag (any letter case)', async () => {
    const byCourse = await call('GET', '/api/notes?course_id=' + courseActive, { token: tokenA });
    assert.equal(byCourse.data.total, 1);
    const byTag = await call('GET', '/api/notes?tag=EXAM', { token: tokenA });
    assert.equal(byTag.data.total, 1);
    const both = await call('GET', `/api/notes?tag=exam&course_id=${courseActive2}`, { token: tokenA });
    assert.equal(both.data.total, 0);
  });

  test('bad list parameters are 400', async () => {
    assert.equal((await call('GET', '/api/notes?limit=500', { token: tokenA })).status, 400);
    assert.equal((await call('GET', '/api/notes?page=0', { token: tokenA })).status, 400);
    assert.equal((await call('GET', '/api/notes?course_id=x', { token: tokenA })).status, 400);
  });

  test('view my note (200), someone else\'s (403), missing (404), bad id (400)', async () => {
    assert.equal((await call('GET', '/api/notes/' + noteLinked.id, { token: tokenA })).status, 200);
    assert.equal((await call('GET', '/api/notes/' + noteLinked.id, { token: tokenB })).status, 403);
    assert.equal((await call('GET', '/api/notes/99999999', { token: tokenA })).status, 404);
    assert.equal((await call('GET', '/api/notes/abc', { token: tokenA })).status, 400);
  });

  test('edit my note (200) and updated_at moves forward', async () => {
    const r = await call('PUT', '/api/notes/' + noteLinked.id, {
      token: tokenA,
      json: { title: 'Week 1 (edited)', body: 'new text', tags: ['revision'], course_id: courseActive, module_id: moduleA2 },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.title, 'Week 1 (edited)');
    assert.equal(r.data.module_id, moduleA2);
    assert.ok(new Date(r.data.updated_at) > new Date(noteLinked.updated_at));
  });

  test('edit can unlink the course', async () => {
    const r = await call('PUT', '/api/notes/' + noteLinked.id, { token: tokenA, json: { title: 'x', body: 'y', course_id: null } });
    assert.equal(r.status, 200);
    assert.equal(r.data.course_id, null);
    assert.equal(r.data.module_id, null);
  });

  test('edit rules: other student 403, bad input 400, bad link 403, missing 404', async () => {
    assert.equal((await call('PUT', '/api/notes/' + noteLinked.id, { token: tokenB, json: { title: 'x', body: 'y' } })).status, 403);
    assert.equal((await call('PUT', '/api/notes/' + noteLinked.id, { token: tokenA, json: { title: '' } })).status, 400);
    assert.equal((await call('PUT', '/api/notes/' + noteLinked.id, { token: tokenA, json: { title: 'x', body: 'y', course_id: courseNotEnrolled } })).status, 403);
    assert.equal((await call('PUT', '/api/notes/99999999', { token: tokenA, json: { title: 'x', body: 'y' } })).status, 404);
  });

  test('delete: other student 403, mine 204, then 404', async () => {
    assert.equal((await call('DELETE', '/api/notes/' + notePlain.id, { token: tokenB })).status, 403);
    assert.equal((await call('DELETE', '/api/notes/' + notePlain.id, { token: tokenA })).status, 204);
    assert.equal((await call('GET', '/api/notes/' + notePlain.id, { token: tokenA })).status, 404);
    assert.equal((await call('DELETE', '/api/notes/' + notePlain.id, { token: tokenA })).status, 404);
  });
});

describe('certificates', () => {
  let certPdf, certPng;

  test('upload a pdf (201); storage_key is not shown', async () => {
    const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PDF, 'My Certificate.pdf', 'application/pdf') });
    assert.equal(r.status, 201);
    assert.equal(r.data.file_name, 'My Certificate.pdf');
    assert.equal(r.data.file_type, 'application/pdf');
    assert.equal(r.data.file_size, PDF.length);
    assert.equal(r.data.storage_key, undefined);
    certPdf = r.data;
  });

  test('the file is in S3 and the row only keeps its key', async () => {
    const row = (await pool.query('SELECT storage_key FROM certificates WHERE id = $1', [certPdf.id])).rows[0];
    assert.match(row.storage_key, new RegExp('^certificates/' + studentA.id + '/.+\\.pdf$'));
    const stream = await fileStorage.getFile(row.storage_key);
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    assert.deepEqual(Buffer.concat(chunks), PDF);
  });

  test('upload a png linked to an active course and a jpg linked to a completed course (201)', async () => {
    const png = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PNG, 'badge.png', 'image/png', { course_id: courseActive }) });
    assert.equal(png.status, 201);
    assert.equal(png.data.course_id, courseActive);
    certPng = png.data;
    const jpg = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(JPG, 'final.JPG', 'image/jpeg', { course_id: courseCompleted }) });
    assert.equal(jpg.status, 201);
    assert.equal(jpg.data.file_type, 'image/jpeg');
  });

  test('no file is 400', async () => {
    const form = new FormData();
    form.append('course_id', String(courseActive));
    const r = await call('POST', '/api/certificates', { token: tokenA, form });
    assert.equal(r.status, 400);
  });

  test('wrong field name is 400', async () => {
    const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PDF, 'a.pdf', 'application/pdf', {}, 'document') });
    assert.equal(r.status, 400);
  });

  test('a .txt file is 400', async () => {
    const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(Buffer.from('hello'), 'notes.txt', 'text/plain') });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'Only pdf, png and jpg files are allowed');
  });

  test('a program renamed to .pdf is 400 (content check)', async () => {
    const fakeExe = Buffer.from('MZ\x90\x00 this is not a pdf');
    const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(fakeExe, 'virus.pdf', 'application/pdf') });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'The file content is not a real pdf file');
  });

  test('a file over 5 MB is 400', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
    const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(big, 'big.pdf', 'application/pdf') });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'File is too large. The limit is 5 MB');
  });

  test('an empty file is 400', async () => {
    const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(Buffer.alloc(0), 'empty.pdf', 'application/pdf') });
    assert.equal(r.status, 400);
  });

  test('course not enrolled or dropped is 403; bad course_id is 400', async () => {
    const notEnrolled = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PDF, 'a.pdf', 'application/pdf', { course_id: courseNotEnrolled }) });
    const dropped = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PDF, 'a.pdf', 'application/pdf', { course_id: courseDropped }) });
    const bad = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PDF, 'a.pdf', 'application/pdf', { course_id: '-3' }) });
    assert.equal(notEnrolled.status, 403);
    assert.equal(dropped.status, 403);
    assert.equal(bad.status, 400);
  });

  test('list shows only my certificates', async () => {
    await call('POST', '/api/certificates', { token: tokenB, form: fileForm(PDF, 'b.pdf', 'application/pdf') });
    const a = await call('GET', '/api/certificates', { token: tokenA });
    assert.equal(a.status, 200);
    assert.equal(a.data.length, 3);
    assert.ok(a.data.every((c) => c.user_id === studentA.id && c.storage_key === undefined));
    const b = await call('GET', '/api/certificates', { token: tokenB });
    assert.equal(b.data.length, 1);
  });

  test('download my certificate gives the same bytes and headers', async () => {
    const r = await call('GET', `/api/certificates/${certPdf.id}/download`, { token: tokenA });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.match(r.headers.get('content-disposition'), /attachment; filename="My Certificate.pdf"/);
    assert.deepEqual(r.data, PDF);
  });

  test('download rules: other student 403, missing 404, bad id 400', async () => {
    assert.equal((await call('GET', `/api/certificates/${certPdf.id}/download`, { token: tokenB })).status, 403);
    assert.equal((await call('GET', '/api/certificates/99999999/download', { token: tokenA })).status, 404);
    assert.equal((await call('GET', '/api/certificates/x/download', { token: tokenA })).status, 400);
  });

  test('delete: other student 403; mine 204 and the S3 file is gone; then 404', async () => {
    const key = (await pool.query('SELECT storage_key FROM certificates WHERE id = $1', [certPng.id])).rows[0].storage_key;
    assert.equal((await call('DELETE', '/api/certificates/' + certPng.id, { token: tokenB })).status, 403);
    assert.equal((await call('DELETE', '/api/certificates/' + certPng.id, { token: tokenA })).status, 204);
    await assert.rejects(fileStorage.getFile(key), (err) => err.name === 'NoSuchKey');
    assert.equal((await call('DELETE', '/api/certificates/' + certPng.id, { token: tokenA })).status, 404);
  });

  test('limit of 20 certificates per student is 409', async () => {
    // studentA has 2 now; fill up to 20
    for (let i = 0; i < 18; i += 1) {
      const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PNG, `c${i}.png`, 'image/png') });
      assert.equal(r.status, 201);
    }
    const r = await call('POST', '/api/certificates', { token: tokenA, form: fileForm(PNG, 'one-too-many.png', 'image/png') });
    assert.equal(r.status, 409);
  });
});
