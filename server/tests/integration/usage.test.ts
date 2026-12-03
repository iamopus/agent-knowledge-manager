import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/llm/anthropic.js', () => ({ createMessage: vi.fn() }));

const { createMessage } = await import('../../src/core/llm/anthropic.js');
const { assertWithinDailyLimit, recordUsage } = await import('../../src/core/llm/usage.js');
const { answerQuestion } = await import('../../src/core/query/queryAgent.js');
const { extractFromNote } = await import('../../src/core/extractor/extractorAgent.js');
const { closePool, query } = await import('../../src/core/db/client.js');

const usage = { input_tokens: 70, output_tokens: 20, cache_creation_input_tokens: 10 };

beforeEach(async () => {
  await query('TRUNCATE llm_usage');
  vi.mocked(createMessage).mockReset();
});

afterAll(async () => {
  await closePool();
});

describe('daily token limit', () => {
  it('adds up tokens, including simultaneous ones', async () => {
    await Promise.all(Array.from({ length: 10 }, () => recordUsage(usage)));
    await expect(assertWithinDailyLimit(1001)).resolves.toBeUndefined();
    await expect(assertWithinDailyLimit(1000)).rejects.toMatchObject({ name: 'DailyLimitError' });
  });

  it('0 means no limit', async () => {
    await recordUsage(usage);
    await expect(assertWithinDailyLimit(0)).resolves.toBeUndefined();
  });

  it("yesterday's tokens do not count", async () => {
    await query(
      `INSERT INTO llm_usage (day, tokens) VALUES ((now() AT TIME ZONE 'UTC')::date - 1, 999999)`,
    );
    await expect(assertWithinDailyLimit(1)).resolves.toBeUndefined();
  });

  it('after the limit the agents do not call Claude', async () => {
    await recordUsage({ ...usage, input_tokens: 500_000 });
    await expect(answerQuestion({ question: 'who?' })).rejects.toMatchObject({
      name: 'DailyLimitError',
    });
    await expect(
      extractFromNote({ userId: 1, content: 'Oleg', source: 'api' }),
    ).rejects.toMatchObject({ name: 'DailyLimitError' });
    expect(createMessage).not.toHaveBeenCalled();
  });
});
