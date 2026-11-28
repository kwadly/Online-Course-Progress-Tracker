// Talks to S3 (on Floci locally). The certificate files live here;
// the certificates table only keeps the key (the file's address in the bucket).
const {
  S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand,
} = require('@aws-sdk/client-s3');

let client;

function getClient() {
  if (!client) {
    client = new S3Client({
      region: process.env.AWS_REGION || 'us-east-1',
      // Locally S3_ENDPOINT=http://localhost:4566 (Floci). Inside Lambda it is left empty.
      endpoint: process.env.S3_ENDPOINT || undefined,
      // Floci serves buckets as http://host/bucket/key instead of http://bucket.host/key
      forcePathStyle: true,
    });
  }
  return client;
}

async function putFile(key, buffer, contentType) {
  await getClient().send(new PutObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: key,
    Body: buffer,
    ContentType: contentType,
  }));
}

// Returns a stream of the file's bytes
async function getFile(key) {
  const result = await getClient().send(new GetObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: key,
  }));
  return result.Body;
}

async function deleteFile(key) {
  await getClient().send(new DeleteObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: key,
  }));
}

module.exports = { putFile, getFile, deleteFile };
