// Entry point when the service runs on AWS Lambda (Floci) behind API Gateway.
// Locally you use server.js instead.
const serverless = require('serverless-http');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');

let handler;

async function init() {
  // The database address and JWT secret come from Secrets Manager, not from the zip
  if (process.env.SECRET_NAME) {
    const client = new SecretsManagerClient({});
    const result = await client.send(new GetSecretValueCommand({ SecretId: process.env.SECRET_NAME }));
    const values = JSON.parse(result.SecretString);
    process.env.DATABASE_URL = values.DATABASE_URL;
    process.env.JWT_SECRET = values.JWT_SECRET;
  }
  const app = require('./app');
  // binary: these responses (certificate downloads) are sent as base64 so the bytes survive API Gateway
  handler = serverless(app, { binary: ['application/pdf', 'image/png', 'image/jpeg'] });
}

module.exports.handler = async (event, context) => {
  if (!handler) await init();
  return handler(event, context);
};
