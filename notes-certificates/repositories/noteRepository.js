const pool = require('../db');

// Columns sent back to the client. course_title and module_title come from Khaled's tables.
const NOTE_COLUMNS = `n.id, n.title, n.body, n.tags, n.course_id, c.title AS course_title,
  n.module_id, m.title AS module_title, n.created_at, n.updated_at, n.user_id`;

const NOTE_FROM = `FROM notes n
  LEFT JOIN courses c ON c.id = n.course_id
  LEFT JOIN modules m ON m.id = n.module_id`;

// Every filter is optional: when a value is null, its condition is skipped.
const LIST_WHERE = `WHERE n.user_id = $1
  AND ($2::text IS NULL OR n.title ILIKE $2 OR n.body ILIKE $2)
  AND ($3::int IS NULL OR n.course_id = $3)
  AND ($4::text IS NULL OR $4 = ANY(n.tags))`;

async function list({ userId, search, courseId, tag, limit, offset }) {
  // Escape \ % _ so a search for "100%" means the text "100%", not a wildcard
  const pattern = search ? '%' + search.replace(/[\\%_]/g, '\\$&') + '%' : null;
  const params = [userId, pattern, courseId, tag];
  const result = await pool.query(
    `SELECT ${NOTE_COLUMNS} ${NOTE_FROM} ${LIST_WHERE}
     ORDER BY n.updated_at DESC, n.id DESC LIMIT $5 OFFSET $6`,
    [...params, limit, offset]
  );
  const count = await pool.query(
    `SELECT COUNT(*)::int AS n FROM notes n ${LIST_WHERE}`,
    params
  );
  return { rows: result.rows, total: count.rows[0].n };
}

async function findById(id) {
  const result = await pool.query(
    `SELECT ${NOTE_COLUMNS} ${NOTE_FROM} WHERE n.id = $1`,
    [id]
  );
  return result.rows[0] || null;
}

async function create({ userId, title, body, tags, courseId, moduleId }) {
  const result = await pool.query(
    `INSERT INTO notes (user_id, title, body, tags, course_id, module_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, title, body, tags, courseId, moduleId]
  );
  return findById(result.rows[0].id);
}

async function update(id, { title, body, tags, courseId, moduleId }) {
  await pool.query(
    `UPDATE notes SET title = $1, body = $2, tags = $3, course_id = $4, module_id = $5,
       updated_at = now()
     WHERE id = $6`,
    [title, body, tags, courseId, moduleId, id]
  );
  return findById(id);
}

async function remove(id) {
  await pool.query('DELETE FROM notes WHERE id = $1', [id]);
}

module.exports = { list, findById, create, update, remove };
