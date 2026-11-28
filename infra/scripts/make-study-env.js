const fs = require('fs');
const path = require('path');
const dotenv = require('../../course-enrollment/node_modules/dotenv');

const root = path.join(__dirname, '..', '..', 'study-tracking');
const values = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const apiId = process.argv[2];

['DATABASE_URL', 'JWT_SECRET', 'INTERNAL_API_KEY'].forEach((name) => {
  if (!values[name]) {
    console.error(name + ' is missing from study-tracking/.env');
    process.exit(1);
  }
});
if (!values.DISCORD_WEBHOOK_URL) {
  console.warn('DISCORD_WEBHOOK_URL is not set: reminders will be created but not sent');
}

const variables = {
  DATABASE_URL: values.DATABASE_URL,
  JWT_SECRET: values.JWT_SECRET,
  INTERNAL_API_KEY: values.INTERNAL_API_KEY,
  INTERNAL_API_URL: 'http://' + apiId + '.execute-api.floci:4566'
};
if (values.DISCORD_WEBHOOK_URL) variables.DISCORD_WEBHOOK_URL = values.DISCORD_WEBHOOK_URL;

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'study-env.json'), JSON.stringify({ Variables: variables }));
console.log('Created study-tracking/dist/study-env.json');