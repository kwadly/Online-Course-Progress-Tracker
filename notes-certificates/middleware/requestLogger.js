// Prints one line per request, e.g. "POST /api/notes 201 35ms".
// On Lambda these lines end up in CloudWatch Logs.
function requestLogger(req, res, next) {
  if (process.env.NODE_ENV === 'test') return next(); // keep test output readable
  const start = Date.now();
  res.on('finish', () => {
    console.log(req.method + ' ' + req.originalUrl.split('?')[0] + ' ' + res.statusCode + ' ' + (Date.now() - start) + 'ms');
  });
  next();
}

module.exports = requestLogger;
