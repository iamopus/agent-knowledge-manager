// Replace env before any imports: config.ts ends the process on invalid values.
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.VOYAGE_API_KEY = 'test-voyage-key';
process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
process.env.NODE_ENV = 'test';
// Values from the developer's .env must not affect the tests.
process.env.HOST = '127.0.0.1';
process.env.API_TOKEN = '';
process.env.DAILY_TOKEN_LIMIT = '500000';
process.env.LOG_LEVEL = 'fatal';
