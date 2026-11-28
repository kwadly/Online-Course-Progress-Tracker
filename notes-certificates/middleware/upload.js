// Reads one file from a form-data request (field name "file") into memory.
// Size and file-type problems become clear 400 errors instead of crashes.
const multer = require('multer');

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

const upload = multer({
  storage: multer.memoryStorage(), // keep the file in memory; we send it to S3 ourselves
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
}).single('file');

function uploadSingleFile(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File is too large. The limit is 5 MB' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ error: 'Send exactly one file in a form-data field named "file"' });
    }
    return res.status(400).json({ error: 'Could not read the upload: ' + err.message });
  });
}

module.exports = { uploadSingleFile, MAX_FILE_SIZE };
