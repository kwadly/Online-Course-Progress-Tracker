require('dotenv').config({ quiet: true });

if (!process.env.DATABASE_URL || !process.env.JWT_SECRET || !process.env.S3_BUCKET) {
  console.error('DATABASE_URL, JWT_SECRET and S3_BUCKET must be set in .env');
  process.exit(1);
}

const app = require('./app');

const PORT = 3001;
app.listen(PORT, () => {
  console.log('Server running on http://localhost:' + PORT);
});
