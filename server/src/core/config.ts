import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** In .env.example optional keys are empty: `KEY=` means "not set". */
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

// Load .env from the repository root. The server starts in server/, so .env is one level up.
loadDotenv({ path: new URL('../../../.env', import.meta.url), quiet: true });

const isLoopback = (host: string): boolean => ['127.0.0.1', '::1', 'localhost'].includes(host);

const envSchema = z.object({
  // The database and the API are always required.
  DATABASE_URL: z.url('DATABASE_URL must be a valid URL'),
  // Without a token the API listens on this computer only, see the check below.
  HOST: z.string().min(1).default('127.0.0.1'),
  API_TOKEN: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .min(24, 'must be at least 24 characters')
      .regex(/^[\x21-\x7e]+$/, 'only Latin letters, digits and symbols, no spaces')
      .optional(),
  ),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // External services are optional. The modules that use them
  // check the keys themselves and fail with a clear error.
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: z.string().min(1).default('claude-sonnet-4-6'),
  VOYAGE_API_KEY: optionalString,
  TELEGRAM_BOT_TOKEN: optionalString,
  TELEGRAM_ALLOWED_USER_ID: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().optional(),
  ),

  // The agent needs it to understand "yesterday" and "last Friday".
  TIMEZONE: z.string().refine(isTimeZone, 'unknown time zone').default('UTC'),

  // How many Claude tokens can be spent per day. 0: no limit.
  DAILY_TOKEN_LIMIT: z.coerce.number().int().min(0).default(500_000),
});

const checkedSchema = envSchema.refine(
  (env) => isLoopback(env.HOST) || env.API_TOKEN !== undefined,
  {
    path: ['API_TOKEN'],
    message: 'required when HOST is open to more than this computer',
  },
);

const parsed = checkedSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  console.error(`Invalid environment variables:\n${issues}`);
  process.exit(1);
}

export const config = Object.freeze(parsed.data);
export type Config = typeof config;
