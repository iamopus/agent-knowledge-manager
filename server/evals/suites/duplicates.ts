import { z } from 'zod';
import type { NamedFact } from '@pkm/shared';
import { extractFromNote, NotANoteError } from '../../src/core/extractor/extractorAgent.js';
import { query } from '../../src/core/db/client.js';
import { entitiesRepo } from '../../src/core/db/repositories/entitiesRepo.js';
import { factsRepo } from '../../src/core/db/repositories/factsRepo.js';
import { notesRepo } from '../../src/core/db/repositories/notesRepo.js';
import {
  describeExpectedFact,
  entityFits,
  expectedEntitySchema,
  expectedFactSchema,
  factFits,
  isoDate,
  type ActualEntity,
  type ExpectedFact,
} from '../lib/factMatch.js';
import type { Counts, Score } from '../lib/score.js';
import { loadDataset, noon, type Suite } from '../lib/suite.js';

export const duplicatesExampleSchema = z
  .strictObject({
    id: z.string(),
    group: z.enum(['same', 'different', 'change', 'unchanged']),
    notes: z
      .array(z.strictObject({ date: isoDate, text: z.string().min(1) }))
      .min(2)
      .refine((notes) => notes.every((n, i) => i === 0 || (notes[i - 1]?.date ?? '') <= n.date), {
        error: 'notes must be in date order',
      }),
    /** Each is exactly one database row. notes: the notes that mention it, from zero. */
    entities: z
      .array(
        expectedEntitySchema.extend({
          notes: z.array(z.number().int().min(0)).min(1).default([0]),
        }),
      )
      .min(1),
    /** Facts that are current in the end. */
    current: z.array(expectedFactSchema).default([]),
    /** Facts that are in the history in the end. */
    outdated: z.array(expectedFactSchema).default([]),
    /** Facts that must not be current in the end. They do not have to be recorded. */
    notCurrent: z.array(expectedFactSchema).default([]),
  })
  .refine((e) => e.entities.every((x) => x.notes.every((n) => n < e.notes.length)), {
    error: 'no note with this index',
  });

export type DuplicatesExample = z.infer<typeof duplicatesExampleSchema>;

export interface DuplicatesOutput {
  /** All entities in the database and the notes that mention them. */
  entities: Array<ActualEntity & { notes: number[] }>;
  facts: NamedFact[];
}

const empty = (): Counts => ({ tp: 0, fp: null, fn: 0 });

/** Database rows that fit this mention. It is right when there is exactly one. */
const recordsOf = (
  expected: DuplicatesExample['entities'][number],
  note: number,
  output: DuplicatesOutput,
): number[] =>
  output.entities.filter((a) => a.notes.includes(note) && entityFits(expected, a)).map((a) => a.id);

export function scoreDuplicates(
  example: DuplicatesExample,
  output: DuplicatesOutput | null,
): Score {
  const actual = output ?? { entities: [], facts: [] };
  const problems: string[] = output ? [] : ['the agent did not finish'];
  const required = example.entities.filter((e) => !e.optional);
  const mentions = required.flatMap((e, index) =>
    e.notes.map((note) => ({
      index,
      note,
      type: e.type,
      name: e.names[0],
      ids: recordsOf(e, note, actual),
    })),
  );

  const found = empty();
  for (const m of mentions) {
    if (m.ids.length > 0) found.tp++;
    else {
      found.fn++;
      problems.push(`missing from note ${m.note + 1}: ${m.name}`);
    }
  }

  const joined = empty();
  const separate = empty();
  for (const [i, a] of mentions.entries()) {
    for (const b of mentions.slice(i + 1)) {
      if (a.index === b.index) {
        const same = a.ids.length === 1 && b.ids.length === 1 && a.ids[0] === b.ids[0];
        if (same) joined.tp++;
        else {
          joined.fn++;
          problems.push(`not one row: ${a.name}, notes ${a.note + 1} and ${b.note + 1}`);
        }
      } else if (a.type.some((t) => b.type.includes(t))) {
        // The database cannot mix up a person and a city anyway: their types differ.
        const apart =
          a.ids.length > 0 && b.ids.length > 0 && !a.ids.some((id) => b.ids.includes(id));
        if (apart) separate.tp++;
        else {
          separate.fn++;
          problems.push(`mixed up: ${a.name} and ${b.name}`);
        }
      }
    }
  }

  const extra = actual.entities.filter((a) => !example.entities.some((e) => entityFits(e, a)));
  for (const e of extra) problems.push(`extra entity: ${e.type} ${e.name}`);

  const fits = (expected: ExpectedFact, fact: NamedFact): boolean =>
    factFits(expected, fact, example.entities, actual.entities);
  const status = empty();
  for (const [wanted, facts] of [
    ['current', example.current],
    ['in history', example.outdated],
  ] as const) {
    for (const expected of facts) {
      const matching = actual.facts.filter((f) => fits(expected, f));
      const right =
        matching.length > 0 &&
        matching.every((f) => (f.supersededById === null) === (wanted === 'current'));
      if (right) status.tp++;
      else {
        status.fn++;
        problems.push(`must be ${wanted}: ${describeExpectedFact(expected)}`);
      }
    }
  }

  for (const wrong of example.notCurrent) {
    if (!actual.facts.some((f) => f.supersededById === null && fits(wrong, f))) continue;
    status.fn++;
    problems.push(`must not be current: ${describeExpectedFact(wrong)}`);
  }

  return {
    counts: {
      'found in the note': { ...found, fp: extra.length },
      'one row': joined,
      'separate rows': separate,
      'fact current or in history': status,
    },
    problems,
  };
}

async function readDatabase(noteIds: ReadonlyArray<number | null>): Promise<DuplicatesOutput> {
  const entities = await entitiesRepo.listAll(1);
  const notesOfEntity = new Map<number, number[]>();
  for (const [index, id] of noteIds.entries()) {
    const note = id === null ? null : await notesRepo.findById(id, 1);
    for (const e of note?.entities ?? []) {
      notesOfEntity.set(e.id, [...(notesOfEntity.get(e.id) ?? []), index]);
    }
  }
  return {
    entities: entities.map(({ id, type, name, aliases }) => ({
      id,
      type,
      name,
      aliases,
      notes: notesOfEntity.get(id) ?? [],
    })),
    facts: await factsRepo.getAll(1),
  };
}

export const duplicatesSuite: Suite<DuplicatesExample, DuplicatesOutput> = {
  name: 'duplicates',
  load: () => loadDataset('duplicates.json', duplicatesExampleSchema),
  async run(example, signal) {
    const noteIds: Array<number | null> = [];
    for (const note of example.notes) {
      const now = noon(note.date);
      try {
        const { noteId } = await extractFromNote({
          userId: 1,
          content: note.text,
          source: 'api',
          now,
          signal,
        });
        noteIds.push(noteId);
        await query('UPDATE notes SET created_at = $2, updated_at = $2 WHERE id = $1', [
          noteId,
          now,
        ]);
        await query('UPDATE facts SET created_at = $2 WHERE source_note_id = $1', [noteId, now]);
      } catch (err) {
        if (!(err instanceof NotANoteError)) throw err;
        noteIds.push(null);
      }
    }
    return readDatabase(noteIds);
  },
  score: scoreDuplicates,
};
