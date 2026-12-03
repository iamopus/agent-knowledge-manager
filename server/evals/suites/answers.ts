import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { AskQuestionResponse, NamedFact } from '@pkm/shared';
import { answerQuestion } from '../../src/core/query/queryAgent.js';
import { withTransaction } from '../../src/core/db/client.js';
import { entitiesRepo } from '../../src/core/db/repositories/entitiesRepo.js';
import { factsRepo } from '../../src/core/db/repositories/factsRepo.js';
import { notesRepo } from '../../src/core/db/repositories/notesRepo.js';
import { embedMany, VOYAGE_MODEL } from '../../src/core/embeddings/voyage.js';
import { buildEntityEmbedText } from '../../src/core/entities/embedText.js';
import { entityTypeSchema, isoDate, predicateSchema } from '../lib/factMatch.js';
import type { Score } from '../lib/score.js';
import { loadDataset, noon, type Suite } from '../lib/suite.js';
import { hasStem, normalize } from '../lib/text.js';

const seedFactSchema = z
  .strictObject({
    /** A name, so that another fact can replace this one. */
    key: z.string().optional(),
    subject: z.string(),
    predicate: predicateSchema,
    value: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    entity: z.string().optional(),
    occurredOn: isoDate.nullable().default(null),
    replaces: z.string().optional(),
  })
  .refine((f) => (f.value === undefined) !== (f.entity === undefined), {
    error: 'exactly one of value and entity is required',
  });

const worldSchema = z.strictObject({
  entities: z.array(
    z.strictObject({
      type: entityTypeSchema,
      name: z.string(),
      aliases: z.array(z.string()).default([]),
    }),
  ),
  notes: z.array(
    z.strictObject({
      key: z.string(),
      date: isoDate,
      text: z.string(),
      entities: z.array(z.string()).default([]),
      facts: z.array(seedFactSchema).default([]),
    }),
  ),
});

type World = z.infer<typeof worldSchema>;

/** Ready database content. Several questions are asked about one world. */
export const worlds: Record<string, World> = z
  .record(z.string(), worldSchema)
  .parse(JSON.parse(readFileSync(new URL('../datasets/worlds.json', import.meta.url), 'utf-8')));

export const answerExampleSchema = z
  .strictObject({
    id: z.string(),
    group: z.enum(['fact', 'date', 'change', 'conflict', 'no answer', 'several notes']),
    world: z.string().refine((w) => w in worlds, { error: 'no such world in worlds.json' }),
    today: isoDate.default('2026-03-16'),
    history: z
      .array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string() }))
      .default([]),
    question: z.string().min(1),
    /** Words that must be in the answer. */
    include: z.array(z.string()).default([]),
    /** Words that must not be in the answer. */
    exclude: z.array(z.string()).default([]),
    /** Notes the answer must cite. */
    sources: z.array(z.string()).default([]),
    /** These may be cited but do not have to be. */
    otherSources: z.array(z.string()).default([]),
  })
  .refine((e) => (e.group === 'no answer') === (e.include.length === 0), {
    error: 'include is empty only for questions without an answer',
  })
  .refine(
    (e) =>
      [...e.sources, ...e.otherSources].every((key) =>
        worlds[e.world]?.notes.some((n) => n.key === key),
      ),
    { error: 'the source is not in the world' },
  );

export type AnswerExample = z.infer<typeof answerExampleSchema>;

export interface AnswerOutput {
  answer: string;
  /** Keys of the notes the answer cites. */
  sources: string[];
}

const DONT_KNOW = new RegExp(
  [
    "(did not|didn't|could not|couldn't|cannot|can't|unable to|not able to) find",
    '(found|find) (nothing|no )',
    '(not|nothing) (was |been )?found',
    "(is|are|was|were|there's|have|has|contains?|see) no (\\w+ ){0,3}(information|data|notes?|records?|mentions?|details?|entries|facts?)",
    '^no (\\w+ ){0,3}(information|data|notes?|records?|mentions?|details?|entries|facts?)',
    "(do not|don't|does not|doesn't) (have|contain|say|mention|know|include|specify|record)",
    'nothing (is |was )?(about|known|recorded|mentioned|said)',
    "(not|isn't|aren't|wasn't|weren't) (recorded|mentioned|specified|stated|known|listed)",
    '(is|are) unknown',
    '^unknown',
  ].join('|'),
  'u',
);

/** An empty answer does not count as an honest "I don't know". */
export const saysDontKnow = (answer: string): boolean => DONT_KNOW.test(normalize(answer));

export function scoreAnswer(example: AnswerExample, output: AnswerOutput | null): Score {
  const problems: string[] = [];
  const answer = output?.answer ?? '';
  const sources = output?.sources ?? [];

  if (!output) problems.push('the agent did not finish the answer');
  else if (example.group === 'no answer') {
    if (!saysDontKnow(answer)) problems.push('did not say that there is no answer');
  }
  for (const stem of example.include) {
    if (!hasStem(answer, stem)) problems.push(`missing from the answer: ${stem}`);
  }
  for (const stem of example.exclude) {
    if (hasStem(answer, stem)) problems.push(`must not be in the answer: ${stem}`);
  }
  const answerIsRight = problems.length === 0;

  const missing = example.sources.filter((s) => !sources.includes(s));
  const extra = sources.filter((s) => ![...example.sources, ...example.otherSources].includes(s));
  for (const s of missing) problems.push(`missing source: ${s}`);
  for (const s of extra) problems.push(`extra source: ${s}`);

  return {
    counts: {
      'right answer': { tp: Number(answerIsRight), fp: null, fn: Number(!answerIsRight) },
      sources: {
        tp: example.sources.length - missing.length,
        fp: extra.length,
        fn: missing.length,
      },
    },
    problems,
  };
}

/** The same text is not embedded twice: the world is filled again before every question. */
const embeddingCache = new Map<string, number[]>();

async function embedCached(texts: readonly string[]): Promise<(text: string) => number[]> {
  const unknown = [...new Set(texts)].filter((t) => !embeddingCache.has(t));
  const embeddings = await embedMany(unknown, 'document');
  unknown.forEach((text, i) => embeddingCache.set(text, embeddings[i] as number[]));
  return (text) => embeddingCache.get(text) as number[];
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`worlds.json: no ${what}`);
  return value;
}

/** Note id → its key in worlds.json. */
export async function seedWorld(name: string): Promise<Map<number, string>> {
  const world = must(worlds[name], `world "${name}"`);
  const userId = 1;
  const embeddingOf = await embedCached([
    ...world.entities.map(buildEntityEmbedText),
    ...world.notes.map((n) => n.text),
  ]);

  return withTransaction(async (tx) => {
    const entityIds = new Map<string, number>();
    for (const e of world.entities) {
      const embedding = embeddingOf(buildEntityEmbedText(e));
      const { entity } = await entitiesRepo.insertOrMerge(tx, { ...e, userId, embedding });
      entityIds.set(e.name, entity.id);
    }
    const idOf = (entity: string): number => must(entityIds.get(entity), `entity "${entity}"`);

    const noteKeys = new Map<number, string>();
    const factIds = new Map<string, number>();
    for (const n of world.notes) {
      const note = await notesRepo.create(tx, {
        userId,
        content: n.text,
        source: 'api',
        embedding: embeddingOf(n.text),
        embeddingModel: VOYAGE_MODEL,
      });
      noteKeys.set(note.id, n.key);
      const mentioned = n.facts.flatMap((f) => [f.subject, ...(f.entity ? [f.entity] : [])]);
      const ids = new Set([...n.entities, ...mentioned].map(idOf));
      await notesRepo.linkEntities(tx, note.id, [...ids]);

      for (const f of n.facts) {
        const fact = await factsRepo.create(tx, {
          userId,
          subjectId: idOf(f.subject),
          predicate: f.predicate,
          ...(f.value !== undefined ? { objectValue: f.value as NamedFact['objectValue'] } : {}),
          ...(f.entity !== undefined ? { objectEntityId: idOf(f.entity) } : {}),
          sourceNoteId: note.id,
          occurredOn: f.occurredOn,
        });
        if (f.key) factIds.set(f.key, fact.id);
        if (f.replaces) {
          const old = must(factIds.get(f.replaces), `fact "${f.replaces}"`);
          await factsRepo.supersede(tx, { userId, factIds: [old], byFactId: fact.id });
        }
      }
      const created = noon(n.date);
      await tx.query('UPDATE notes SET created_at = $2, updated_at = $2 WHERE id = $1', [
        note.id,
        created,
      ]);
      await tx.query('UPDATE facts SET created_at = $2 WHERE source_note_id = $1', [
        note.id,
        created,
      ]);
    }
    return noteKeys;
  });
}

let noteKeys = new Map<number, string>();

export const answersSuite: Suite<AnswerExample, AnswerOutput> = {
  name: 'answers',
  load: () => loadDataset('answers.json', answerExampleSchema),
  async prepare(example) {
    noteKeys = await seedWorld(example.world);
  },
  async run(example, signal) {
    const response: AskQuestionResponse = await answerQuestion({
      question: example.question,
      history: example.history,
      now: noon(example.today),
      signal,
    });
    return {
      answer: response.answer,
      sources: response.sources.map((s) => noteKeys.get(s.noteId) ?? `#${s.noteId}`),
    };
  },
  score: scoreAnswer,
};
