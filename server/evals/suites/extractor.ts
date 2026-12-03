import { z } from 'zod';
import type { Entity, NamedFact } from '@pkm/shared';
import { extractFromNote, NotANoteError } from '../../src/core/extractor/extractorAgent.js';
import {
  describeExpectedFact,
  describeFact,
  entityFits,
  expectedEntitySchema,
  expectedFactSchema,
  factFits,
  isoDate,
  linkFits,
} from '../lib/factMatch.js';
import { matchPairs, type Counts, type Score } from '../lib/score.js';
import { loadDataset, noon, type Suite } from '../lib/suite.js';

export const extractorExampleSchema = z
  .strictObject({
    id: z.string(),
    group: z.string(),
    today: isoDate.default('2026-03-16'),
    content: z.string().min(1),
    /** false: this is not a note and must not be saved. */
    isNote: z.boolean().default(true),
    entities: z.array(expectedEntitySchema).default([]),
    facts: z.array(expectedFactSchema).default([]),
  })
  .refine((e) => e.isNote || (e.entities.length === 0 && e.facts.length === 0), {
    error: 'a text that is not a note has no entities and facts',
  });

export type ExtractorExample = z.infer<typeof extractorExampleSchema>;

export interface ExtractorOutput {
  saved: boolean;
  /** What the agent replied if it did not save. */
  reply?: string;
  entities: Entity[];
  facts: NamedFact[];
}

interface Comparison {
  counts: Counts;
  missing: number[];
  extra: number[];
}

/** Optional items count neither as missed nor as extra. Required ones choose a pair first. */
function compare<E extends { optional: boolean }, A>(
  expected: readonly E[],
  actual: readonly A[],
  fits: (e: E, a: A) => boolean,
): Comparison {
  const order = [...expected.keys()].sort(
    (a, b) => Number(expected[a]?.optional) - Number(expected[b]?.optional),
  );
  const pairs = matchPairs(
    order.map((i) => expected[i] as E),
    actual,
    fits,
  );
  const used = new Set(pairs);
  const missing = order.filter((i, n) => pairs[n] === -1 && !expected[i]?.optional);
  const extra = [...actual.keys()].filter((a) => !used.has(a));
  const required = expected.filter((e) => !e.optional).length;
  return {
    counts: { tp: required - missing.length, fp: extra.length, fn: missing.length },
    missing,
    extra,
  };
}

export function scoreExtraction(
  example: ExtractorExample,
  output: Pick<ExtractorOutput, 'saved' | 'entities' | 'facts'> | null,
): Score {
  const actual = output ?? { saved: null, entities: [], facts: [] };
  const entities = compare(example.entities, actual.entities, entityFits);
  const facts = compare(example.facts, actual.facts, (e, a) =>
    factFits(e, a, example.entities, actual.entities),
  );
  const links = compare(example.facts, actual.facts, (e, a) =>
    linkFits(e, a, example.entities, actual.entities),
  );

  const problems: string[] = [];
  const noteIsRight = actual.saved === example.isNote;
  if (!noteIsRight) {
    problems.push(
      actual.saved
        ? 'saved something that is not a note'
        : 'did not save the note or did not finish',
    );
  }
  for (const i of entities.missing) {
    problems.push(`missing entity: ${example.entities[i]?.names[0]}`);
  }
  for (const i of entities.extra) {
    const e = actual.entities[i];
    problems.push(`extra entity: ${e?.type} ${e?.name}`);
  }
  for (const i of facts.missing) {
    const fact = example.facts[i];
    if (fact) problems.push(`missing fact: ${describeExpectedFact(fact)}`);
  }
  for (const i of facts.extra) {
    const fact = actual.facts[i];
    if (fact) problems.push(`extra fact: ${describeFact(fact)}`);
  }

  return {
    counts: {
      'note or not': { tp: Number(noteIsRight), fp: null, fn: Number(!noteIsRight) },
      entities: entities.counts,
      'whole facts': facts.counts,
      'facts: only who and predicate': links.counts,
    },
    problems,
  };
}

export const extractorSuite: Suite<ExtractorExample, ExtractorOutput> = {
  name: 'extractor',
  load: () => loadDataset('extractor.json', extractorExampleSchema),
  async run(example, signal) {
    try {
      const summary = await extractFromNote({
        userId: 1,
        content: example.content,
        source: 'api',
        now: noon(example.today),
        signal,
      });
      return { saved: true, entities: summary.entities.map((e) => e.entity), facts: summary.facts };
    } catch (err) {
      if (!(err instanceof NotANoteError)) throw err;
      return { saved: false, reply: err.agentReply, entities: [], facts: [] };
    }
  },
  score: scoreExtraction,
};
