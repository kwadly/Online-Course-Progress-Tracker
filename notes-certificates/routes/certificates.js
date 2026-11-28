const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { uploadSingleFile } = require('../middleware/upload');
const { parseId, handleError } = require('../utils/http');
const certificateService = require('../services/certificateService');

const router = express.Router();

// Every certificates endpoint needs a logged-in student
router.use(requireAuth, requireRole('student'));

router.get('/', async (req, res) => {
  try {
    res.status(200).json(await certificateService.listCertificates(req.user));
  } catch (err) {
    handleError(res, err);
  }
});

// form-data: file (required), course_id (optional)
router.post('/', uploadSingleFile, async (req, res) => {
  try {
    res.status(201).json(await certificateService.uploadCertificate(req.user, req.file, req.body));
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/:id/download', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    return res.status(400).json({ error: 'certificate id must be a positive whole number' });
  }
  try {
    const { cert, stream } = await certificateService.getDownload(req.user, id);
    res.status(200);
    res.setHeader('Content-Type', cert.file_type);
    res.setHeader('Content-Length', cert.file_size);
    // filename= is a plain-ASCII fallback; filename*= keeps Arabic or other characters
    const asciiName = cert.file_name.replace(/[^\x20-\x7e]/g, '_');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="' + asciiName + '"; filename*=UTF-8\'\'' + encodeURIComponent(cert.file_name)
    );
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch (err) {
    handleError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    return res.status(400).json({ error: 'certificate id must be a positive whole number' });
  }
  try {
    await certificateService.deleteCertificate(req.user, id);
    res.status(204).end();
  } catch (err) {
    handleError(res, err);
  }
});

module.exports = router;
