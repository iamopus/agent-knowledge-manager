import { pool } from '../../src/core/db/client.js';
import { AgentIncompleteError } from '../../src/core/llm/agentLoop.js';
import { observeCalls, type ModelCall } from '../../src/core/llm/callObserver.js';
import { clearDatabase } from './database.js';
import { totalCost } from './prices.js';
import type { Score } from './score.js';
import type { Example, Suite } from './suite.js';

/**
 * ok: the agent finished, the answer is scored.
 * incomplete: the agent did not finish. A person would see an error, so this is a fail.
 * error: a network, key, database or timeout failure. Says nothing about quality, not scored.
 */
export type Outcome = 'ok' | 'incomplete' | 'error';

export interface ExampleResult {
  id: string;
  group: string;
  rep: number;
  outcome: Outcome;
  error: string | null;
  /** null only when outcome = error. */
  score: Score | null;
  passed: boolean;
  output: unknown;
  ms: number;
  cost: number | null;
  calls: ModelCall[];
}

export interface RunOptions {
  reps: number;
  timeoutMs: number;
  /** Stop after spending this many dollars. */
  maxCost: number;
  only?: readonly string[];
  onResult?: (result: ExampleResult, done: number, total: number) => void;
}

export interface RunResult {
  suite: string;
  planned: number;
  results: ExampleResult[];
  /** Why the run stopped early. */
  stopped: string | null;
}

const ERRORS_IN_A_ROW = 3;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function runExample<E extends Example, O>(
  suite: Suite<E, O>,
  example: E,
  rep: number,
  timeoutMs: number,
): Promise<ExampleResult> {
  const calls: ModelCall[] = [];
  let output: O | null = null;
  let outcome: Outcome = 'ok';
  let error: string | null = null;
  let started = performance.now();
  let ms = 0;

  try {
    await clearDatabase(pool);
    await suite.prepare?.(example);
    started = performance.now();
    try {
      output = await observeCalls(
        (call) => calls.push(call),
        () => suite.run(example, AbortSignal.timeout(timeoutMs)),
      );
    } finally {
      ms = Math.round(performance.now() - started);
    }
  } catch (err) {
    outcome = err instanceof AgentIncompleteError ? 'incomplete' : 'error';
    error = messageOf(err);
  }

  // The agent can work without semantic search, but such an answer does not show its quality.
  const failed = calls.find((c) => c.error !== null);
  if (failed && outcome !== 'error') {
    outcome = 'error';
    error = `${failed.provider}: ${failed.error}`;
  }

  const score = outcome === 'error' ? null : suite.score(example, output);
  return {
    id: example.id,
    group: example.group,
    rep,
    outcome,
    error,
    score,
    passed: score !== null && score.problems.length === 0,
    output,
    ms,
    cost: totalCost(calls),
    calls,
  };
}

export async function runSuite<E extends Example, O>(
  suite: Suite<E, O>,
  options: RunOptions,
): Promise<RunResult> {
  const all = await suite.load();
  const { only } = options;
  const unknown = (only ?? []).filter((id) => !all.some((e) => e.id === id));
  if (unknown.length > 0) throw new Error(`No such examples: ${unknown.join(', ')}`);
  const examples = only ? all.filter((e) => only.includes(e.id)) : all;

  const planned = examples.length * options.reps;
  const results: ExampleResult[] = [];
  let spent = 0;
  let errorsInARow = 0;

  for (let rep = 1; rep <= options.reps; rep++) {
    for (const example of examples) {
      const result = await runExample(suite, example, rep, options.timeoutMs);
      results.push(result);
      options.onResult?.(result, results.length, planned);

      spent += result.cost ?? 0;
      errorsInARow = result.outcome === 'error' ? errorsInARow + 1 : 0;
      const last = results.length === planned;
      const stopped =
        errorsInARow >= ERRORS_IN_A_ROW
          ? `${ERRORS_IN_A_ROW} failures in a row: ${result.error}`
          : !last && spent >= options.maxCost
            ? `spent $${spent.toFixed(2)}, the limit is $${options.maxCost}`
            : null;
      if (stopped) return { suite: suite.name, planned, results, stopped };
    }
  }
  return { suite: suite.name, planned, results, stopped: null };
}
