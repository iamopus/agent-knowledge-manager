import type { Usage } from '@anthropic-ai/sdk/resources/messages.js';
import { config } from '../config.js';
import { query } from '../db/client.js';
import { DailyLimitError } from '../errors.js';
import { logger } from '../logger.js';

type CountedUsage = Pick<Usage, 'input_tokens' | 'output_tokens' | 'cache_creation_input_tokens'>;

/** Cache reads are not counted: they are many times cheaper. */
export function countTokens(usage: CountedUsage): number {
  return usage.input_tokens + usage.output_tokens + (usage.cache_creation_input_tokens ?? 0);
}

/** The response is already paid for, so an accounting error does not cancel it. */
export async function recordUsage(usage: CountedUsage): Promise<void> {
  try {
    await query(
      `INSERT INTO llm_usage (day, tokens) VALUES ((now() AT TIME ZONE $1)::date, $2)
       ON CONFLICT (day) DO UPDATE SET tokens = llm_usage.tokens + EXCLUDED.tokens`,
      [config.TIMEZONE, countTokens(usage)],
    );
  } catch (err) {
    logger.error({ err }, 'usage: failed to record tokens');
  }
}

/**
 * Checked before the agent starts, not at every step: a note it has begun will be finished.
 * So agents that are already running can go over the limit.
 */
export async function assertWithinDailyLimit(limit = config.DAILY_TOKEN_LIMIT): Promise<void> {
  if (limit === 0) return;
  const res = await query<{ tokens: string }>(
    'SELECT tokens FROM llm_usage WHERE day = (now() AT TIME ZONE $1)::date',
    [config.TIMEZONE],
  );
  if (Number(res.rows[0]?.tokens ?? 0) >= limit) throw new DailyLimitError();
}
