import type { ModelCall } from '../../src/core/llm/callObserver.js';

/** Dollars per million tokens. cacheWrite is the 5-minute cache. */
interface Price {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

/** Prices checked on 2026-12-02: platform.claude.com and docs.voyageai.com. */
const PRICES: Record<string, Price> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheWrite: 10, cacheRead: 0.2 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
  'voyage-3': { input: 0.06, output: 0, cacheWrite: 0, cacheRead: 0 },
};

/** For Haiku 5.5 a request over 100 thousand tokens costs five times more. */
const LONG_PROMPT = 100_000;
const HAIKU_5_5_LONG: Price = { input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 };

/** "claude-haiku-4-5-20251001" is "claude-haiku-4-5". */
export const withoutDate = (model: string): string => model.replace(/-20\d{6}$/, '');

export const hasPrice = (model: string): boolean => withoutDate(model) in PRICES;

/** null: the table has no price for this model. It does not mean "free". */
export function costOf(call: Pick<ModelCall, 'model' | 'tokens'>): number | null {
  if (call.model === null) return 0;
  const model = withoutDate(call.model);
  const { input, output, cacheWrite, cacheRead } = call.tokens;
  const isLong = input + cacheWrite + cacheRead > LONG_PROMPT;
  const price = model === 'claude-haiku-5-5' && isLong ? HAIKU_5_5_LONG : PRICES[model];
  if (!price) return null;
  return (
    (input * price.input +
      output * price.output +
      cacheWrite * price.cacheWrite +
      cacheRead * price.cacheRead) /
    1_000_000
  );
}

export function totalCost(calls: ReadonlyArray<Pick<ModelCall, 'model' | 'tokens'>>) {
  let total = 0;
  for (const call of calls) {
    const cost = costOf(call);
    if (cost === null) return null;
    total += cost;
  }
  return total;
}
