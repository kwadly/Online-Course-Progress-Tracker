const crypto = require('crypto');
const certificateRepository = require('../repositories/certificateRepository');
const courseLookupRepository = require('../repositories/courseLookupRepository');
const fileStorage = require('../repositories/fileStorage');
const { httpError, parseId } = require('../utils/http');

const MAX_CERTIFICATES_PER_STUDENT = 20;

// The allowed types. "magic" is how the first bytes of a real file of that type look,
// so a .exe renamed to .pdf is still rejected.
const ALLOWED_TYPES = [
  { type: 'application/pdf', extensions: ['.pdf'], magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { type: 'image/png', extensions: ['.png'], magic: [0x89, 0x50, 0x4e, 0x47] },
  { type: 'image/jpeg', extensions: ['.jpg', '.jpeg'], magic: [0xff, 0xd8, 0xff] },
];

function extensionOf(fileName) {
  const dot = fileName.lastIndexOf('.');
  return dot === -1 ? '' : fileName.slice(dot).toLowerCase();
}

// Keep only a safe display name: no folders, no control characters, max 200 characters
function cleanFileName(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f"]/g, '').trim().slice(0, 200);
}

function detectType(file) {
  const fileName = cleanFileName(file.originalname);
  const ext = extensionOf(fileName);
  const match = ALLOWED_TYPES.find((t) => t.extensions.includes(ext));
  if (!match) throw httpError(400, 'Only pdf, png and jpg files are allowed');
  const header = file.buffer.subarray(0, match.magic.length);
  const looksRight = match.magic.every((byte, i) => header[i] === byte);
  if (!looksRight) {
    throw httpError(400, 'The file content is not a real ' + ext.slice(1) + ' file');
  }
  return { fileName, fileType: match.type, ext };
}

// Business rule: a certificate may be linked to a course the student is enrolled in
// (still active, or already completed), never to a course they never took or dropped.
async function checkCourse(user, value) {
  if (value === undefined || value === null || value === '') return null;
  const courseId = parseId(value);
  if (!courseId) throw httpError(400, 'course_id must be a positive whole number');
  const enrollment = await courseLookupRepository.findEnrollment(user.id, courseId);
  if (!enrollment || !['active', 'completed'].includes(enrollment.status)) {
    throw httpError(403, 'You can only link a certificate to a course you are enrolled in');
  }
  return courseId;
}

async function requireOwnCertificate(user, id) {
  const cert = await certificateRepository.findById(id);
  if (!cert) throw httpError(404, 'Certificate not found');
  if (cert.user_id !== user.id) throw httpError(403, 'You can only access your own certificates');
  return cert;
}

// storage_key is internal; the client does not need to see it
function toPublic(cert) {
  const { storage_key: storageKey, ...rest } = cert;
  return rest;
}

async function listCertificates(user) {
  const rows = await certificateRepository.listForUser(user.id);
  return rows.map(toPublic);
}

async function uploadCertificate(user, file, body) {
  if (!file) throw httpError(400, 'A file is required (form-data field named "file")');
  if (!file.size) throw httpError(400, 'The file is empty');
  const { fileName, fileType, ext } = detectType(file);
  if (!fileName) throw httpError(400, 'The file needs a name');
  const courseId = await checkCourse(user, body && body.course_id);

  if ((await certificateRepository.countForUser(user.id)) >= MAX_CERTIFICATES_PER_STUDENT) {
    throw httpError(409, 'You can keep at most ' + MAX_CERTIFICATES_PER_STUDENT + ' certificates. Delete one first');
  }

  // Random key, so two files called "certificate.pdf" never overwrite each other
  const storageKey = 'certificates/' + user.id + '/' + crypto.randomUUID() + ext;
  try {
    await fileStorage.putFile(storageKey, file.buffer, fileType);
  } catch (err) {
    console.error('S3 upload failed: ' + err.name);
    throw httpError(502, 'Could not store the file right now. Try again later');
  }

  try {
    const cert = await certificateRepository.create({
      userId: user.id, courseId, fileName, fileType, fileSize: file.size, storageKey,
    });
    return toPublic(cert);
  } catch (err) {
    // The row failed, so remove the file again to avoid a file nobody points to
    await fileStorage.deleteFile(storageKey).catch(() => {});
    throw err;
  }
}

async function getDownload(user, id) {
  const cert = await requireOwnCertificate(user, id);
  let stream;
  try {
    stream = await fileStorage.getFile(cert.storage_key);
  } catch (err) {
    if (err.name === 'NoSuchKey') throw httpError(404, 'The file for this certificate is missing');
    console.error('S3 download failed: ' + err.name);
    throw httpError(502, 'Could not read the file right now. Try again later');
  }
  return { cert, stream };
}

async function deleteCertificate(user, id) {
  const cert = await requireOwnCertificate(user, id);
  try {
    await fileStorage.deleteFile(cert.storage_key);
  } catch (err) {
    console.error('S3 delete failed: ' + err.name);
    throw httpError(502, 'Could not delete the file right now. Try again later');
  }
  await certificateRepository.remove(id);
}

module.exports = {
  listCertificates, uploadCertificate, getDownload, deleteCertificate, MAX_CERTIFICATES_PER_STUDENT,
};
