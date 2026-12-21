// next/jest can load app-local .env. Override external-service credentials before
// importing any application module; unit tests must never inherit live settings.
const { generateKeyPairSync } = require('node:crypto');
process.env.DB_URI = 'mongodb://127.0.0.1:1/appreviewquest_test';
process.env.OPENAI_API_KEY = 'test-not-a-real-key';
process.env.EMAIL_URL = 'https://example.invalid/email';
process.env.EMAIL_API_KEY = 'test-not-a-real-key';
process.env.REVIEW_API_URL = 'https://example.invalid/reviews';
process.env.BACKEND_API_KEY = 'test-not-a-real-key';
process.env.DOCUMENTS_UI_ENABLED = 'false';
process.env.AI_ASSISTANT_ENABLED = 'false';
process.env.DOCUMENT_DEMO_BROWSER_ENABLED = 'false';
process.env.DOCUMENT_DEMO_BRIDGE_KEY = '';
process.env.DOCUMENT_UPLOADS_ENABLED = 'false';
process.env.AI_DOCUMENT_SEARCH_ENABLED = 'false';
process.env.DOCUMENT_RECOVERY_ENABLED = 'false';
process.env.DOCUMENT_BUCKET_NAME = '';
process.env.DOCUMENT_BUCKET_REGION = '';
process.env.DOCUMENT_BUCKET_OWNER = '';
process.env.LEMONSQUEEZY_API_KEY = 'test-not-a-real-key';
process.env.LEMONSQUEEZY_WEBHOOK_SECRET = 'test-not-a-real-key';
process.env.FIREBASE_SERVICE_ACCOUNT_KEY = JSON.stringify({
  project_id: 'appreviewquest-test',
  client_email: 'unit-tests@appreviewquest-test.iam.gserviceaccount.com',
  private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
});
