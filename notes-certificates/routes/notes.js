const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { parseId, handleError } = require('../utils/http');
const noteService = require('../services/noteService');

const router = express.Router();

// Every notes endpoint needs a logged-in student
router.use(requireAuth, requireRole('student'));

router.get('/', async (req, res) => {
  try {
    res.status(200).json(await noteService.listNotes(req.user, req.query));
  } catch (err) {
    handleError(res, err);
  }
});

router.post('/', async (req, res) => {
  try {
    res.status(201).json(await noteService.createNote(req.user, req.body));
  } catch (err) {
    handleError(res, err);
  }
});

router.get('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    return res.status(400).json({ error: 'note id must be a positive whole number' });
  }
  try {
    res.status(200).json(await noteService.getNote(req.user, id));
  } catch (err) {
    handleError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    return res.status(400).json({ error: 'note id must be a positive whole number' });
  }
  try {
    res.status(200).json(await noteService.updateNote(req.user, id, req.body));
  } catch (err) {
    handleError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    return res.status(400).json({ error: 'note id must be a positive whole number' });
  }
  try {
    await noteService.deleteNote(req.user, id);
    res.status(204).end();
  } catch (err) {
    handleError(res, err);
  }
});

module.exports = router;
