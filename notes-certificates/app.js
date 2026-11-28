require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const cors = require('cors');

const noteRoutes = require('./routes/notes');
const certificateRoutes = require('./routes/certificates');
const requestLogger = require('./middleware/requestLogger');

const app = express();
app.use(express.json());
app.use(cors());
app.use(requestLogger);

// The web page for this service (index.html, style.css, app.js)
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok', service: 'notes-certificates' });
});

app.use('/api/notes', noteRoutes);
app.use('/api/certificates', certificateRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Bad JSON in the request body would otherwise give an HTML error page
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  console.error(err.message);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

module.exports = app;
