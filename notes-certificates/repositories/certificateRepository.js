const pool = require('../db');

const CERT_COLUMNS = `ce.id, ce.file_name, ce.file_type, ce.file_size, ce.course_id,
  c.title AS course_title, ce.uploaded_at, ce.user_id, ce.storage_key`;

const CERT_FROM = 'FROM certificates ce LEFT JOIN courses c ON c.id = ce.course_id';

async function listForUser(userId) {
  const result = await pool.query(
    `SELECT ${CERT_COLUMNS} ${CERT_FROM} WHERE ce.user_id = $1 ORDER BY ce.uploaded_at DESC, ce.id DESC`,
    [userId]
  );
  return result.rows;
}

async function countForUser(userId) {
  const result = await pool.query(
    'SELECT COUNT(*)::int AS n FROM certificates WHERE user_id = $1',
    [userId]
  );
  return result.rows[0].n;
}

async function findById(id) {
  const result = await pool.query(`SELECT ${CERT_COLUMNS} ${CERT_FROM} WHERE ce.id = $1`, [id]);
  return result.rows[0] || null;
}

async function create({ userId, courseId, fileName, fileType, fileSize, storageKey }) {
  const result = await pool.query(
    `INSERT INTO certificates (user_id, course_id, file_name, file_type, file_size, storage_key)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, courseId, fileName, fileType, fileSize, storageKey]
  );
  return findById(result.rows[0].id);
}

async function remove(id) {
  await pool.query('DELETE FROM certificates WHERE id = $1', [id]);
}

module.exports = { listForUser, countForUser, findById, create, remove };
