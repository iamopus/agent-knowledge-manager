import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Score } from './score.js';

export interface Example {
  id: string;
  /** Groups show what exactly works worse. */
  group: string;
}

/** One set of examples: how to run the agent and how to score the result. */
export interface Suite<E extends Example = Example, O = unknown> {
  name: string;
  load(): Promise<E[]>;
  /** Prepares the database. Not part of the cost and time of the example. */
  prepare?(example: E): Promise<void>;
  run(example: E, signal: AbortSignal): Promise<O>;
  /** output = null: the agent did not finish. */
  score(example: E, output: O | null): Score;
}

export async function loadDataset<T extends z.ZodType<Example>>(
  file: string,
  schema: T,
): Promise<z.infer<T>[]> {
  const raw = await readFile(new URL(`../datasets/${file}`, import.meta.url), 'utf-8');
  const examples = z.array(schema).min(1).parse(JSON.parse(raw));
  const ids = new Set<string>();
  for (const { id } of examples) {
    if (ids.has(id)) throw new Error(`${file}: id "${id}" is repeated`);
    ids.add(id);
  }
  return examples;
}

/** Noon: the date is the same in almost every time zone. */
export const noon = (date: string): Date => new Date(`${date}T12:00:00Z`);
