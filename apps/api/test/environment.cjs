// Never load the application's .env file in unit tests.
process.env.DB_URI = 'mongodb://127.0.0.1:1/appreviewquest_test';
process.env.OPENAI_API_KEY = 'test-not-a-real-key';
process.env.EMAIL_URL = 'https://example.invalid/email';
process.env.EMAIL_API_KEY = 'test-not-a-real-key';
process.env.CLASS_URI = 'https://example.invalid/classify';
process.env.CLASS_KEY = 'test-not-a-real-key';
