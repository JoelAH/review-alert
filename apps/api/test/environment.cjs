// Never load the application's .env file in unit tests.
process.env.DB_URI = 'mongodb://127.0.0.1:1/appreviewquest_test';
process.env.OPENAI_API_KEY = 'test-not-a-real-key';
process.env.EMAIL_URL = 'https://example.invalid/email';
process.env.EMAIL_API_KEY = 'test-not-a-real-key';
process.env.CLASS_URI = 'https://example.invalid/classify';
process.env.CLASS_KEY = 'test-not-a-real-key';
process.env.AI_CLASSIFICATION_ENABLED = 'true';
process.env.AI_REVIEW_JOBS_ENABLED = 'false';
process.env.AI_EMBEDDINGS_ENABLED = 'false';
process.env.AI_OWNER_UIDS = 'firebase-owner';
process.env.AI_MONTHLY_GLOBAL_TOKEN_LIMIT = '1000000';
process.env.AI_MONTHLY_TENANT_TOKEN_LIMIT = '500000';
process.env.AI_MONTHLY_USER_TOKEN_LIMIT = '500000';
process.env.LANGSMITH_TRACING = 'false';
process.env.LANGCHAIN_TRACING_V2 = 'false';
process.env.AI_TRACE_EXPORT_ENABLED = 'false';
