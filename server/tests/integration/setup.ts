import { TEST_DATABASE_URL } from './testDb.js';

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.VOYAGE_API_KEY = 'test-voyage-key';
process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
process.env.NODE_ENV = 'test';
// Values from the developer's .env must not affect the tests.
process.env.HOST = '127.0.0.1';
process.env.API_TOKEN = '';
process.env.DAILY_TOKEN_LIMIT = '500000';
process.env.LOG_LEVEL = 'fatal';
