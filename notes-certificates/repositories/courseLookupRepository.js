// Read-only lookups in Khaled's tables (enrollments, modules).
// This service never writes to those tables.
const pool = require('../db');

async function findEnrollment(studentId, courseId) {
  const result = await pool.query(
    'SELECT id, status FROM enrollments WHERE student_id = $1 AND course_id = $2',
    [studentId, courseId]
  );
  return result.rows[0] || null;
}

async function findModule(moduleId) {
  const result = await pool.query(
    'SELECT id, course_id FROM modules WHERE id = $1',
    [moduleId]
  );
  return result.rows[0] || null;
}

module.exports = { findEnrollment, findModule };
