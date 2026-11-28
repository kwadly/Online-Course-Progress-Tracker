const noteRepository = require('../repositories/noteRepository');
const courseLookupRepository = require('../repositories/courseLookupRepository');
const { httpError, parseId } = require('../utils/http');

const MAX_TITLE = 200;
const MAX_BODY = 10000;
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 30;

// Optional id fields: missing or null means "not linked"
function optionalId(value, name) {
  if (value === undefined || value === null || value === '') return null;
  const id = parseId(value);
  if (!id) throw httpError(400, name + ' must be a positive whole number');
  return id;
}

// Tags are stored lower-case and without duplicates, so ?tag=Exam finds "exam"
function checkTags(tags) {
  if (tags === undefined || tags === null) return [];
  if (!Array.isArray(tags)) throw httpError(400, 'tags must be a list of words, e.g. ["exam", "week1"]');
  const clean = [];
  for (const tag of tags) {
    if (typeof tag !== 'string' || !tag.trim()) throw httpError(400, 'every tag must be non-empty text');
    const value = tag.trim().toLowerCase();
    if (value.length > MAX_TAG_LENGTH) {
      throw httpError(400, 'a tag can be at most ' + MAX_TAG_LENGTH + ' characters');
    }
    if (!clean.includes(value)) clean.push(value);
  }
  if (clean.length > MAX_TAGS) throw httpError(400, 'a note can have at most ' + MAX_TAGS + ' tags');
  return clean;
}

function checkNoteInput(body) {
  const { title, body: text, tags, course_id: courseId, module_id: moduleId } = body || {};
  if (typeof title !== 'string' || !title.trim()) throw httpError(400, 'title is required');
  if (typeof text !== 'string' || !text.trim()) throw httpError(400, 'body is required');
  if (title.trim().length > MAX_TITLE) {
    throw httpError(400, 'title can be at most ' + MAX_TITLE + ' characters');
  }
  if (text.length > MAX_BODY) throw httpError(400, 'body can be at most ' + MAX_BODY + ' characters');
  return {
    title: title.trim(),
    body: text,
    tags: checkTags(tags),
    courseId: optionalId(courseId, 'course_id'),
    moduleId: optionalId(moduleId, 'module_id'),
  };
}

// Business rule: a note may be linked only to a course the student is actively
// enrolled in, and a linked module must belong to that course.
async function checkLinks(user, { courseId, moduleId }) {
  if (moduleId && !courseId) {
    throw httpError(400, 'module_id needs a course_id as well');
  }
  if (courseId) {
    const enrollment = await courseLookupRepository.findEnrollment(user.id, courseId);
    if (!enrollment || enrollment.status !== 'active') {
      throw httpError(403, 'You can only link notes to a course you are actively enrolled in');
    }
  }
  if (moduleId) {
    const module = await courseLookupRepository.findModule(moduleId);
    if (!module) throw httpError(404, 'Module not found');
    if (module.course_id !== courseId) {
      throw httpError(400, 'This module does not belong to the chosen course');
    }
  }
}

// Business rule: a student only sees and changes their own notes
async function requireOwnNote(user, id) {
  const note = await noteRepository.findById(id);
  if (!note) throw httpError(404, 'Note not found');
  if (note.user_id !== user.id) throw httpError(403, 'You can only access your own notes');
  return note;
}

async function listNotes(user, query) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (!Number.isInteger(page) || page < 1) throw httpError(400, 'page must be a whole number, 1 or more');
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw httpError(400, 'limit must be a whole number from 1 to 50');
  }
  let search = null;
  if (query.search !== undefined) {
    if (typeof query.search !== 'string') throw httpError(400, 'search must be text');
    search = query.search.trim() || null;
  }
  let tag = null;
  if (query.tag !== undefined) {
    if (typeof query.tag !== 'string') throw httpError(400, 'tag must be text');
    tag = query.tag.trim().toLowerCase() || null;
  }
  const courseId = optionalId(query.course_id, 'course_id');

  const { rows, total } = await noteRepository.list({
    userId: user.id, search, courseId, tag, limit, offset: (page - 1) * limit,
  });
  return { page, limit, total, notes: rows };
}

async function getNote(user, id) {
  return requireOwnNote(user, id);
}

async function createNote(user, body) {
  const input = checkNoteInput(body);
  await checkLinks(user, input);
  return noteRepository.create({ ...input, userId: user.id });
}

async function updateNote(user, id, body) {
  const input = checkNoteInput(body);
  await requireOwnNote(user, id);
  await checkLinks(user, input);
  return noteRepository.update(id, input);
}

async function deleteNote(user, id) {
  await requireOwnNote(user, id);
  await noteRepository.remove(id);
}

module.exports = { listNotes, getNote, createNote, updateNote, deleteNote };
