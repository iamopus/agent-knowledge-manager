import { z } from 'zod';
import type { EntityType, NamedFact } from '@pkm/shared';
import { canonicalPredicate, PREDICATES } from '../../src/core/extractor/predicates.js';
import { flatten, hasStem, sameName } from './text.js';

const oneOrMany = <T extends z.ZodType>(item: T) =>
  z
    .union([item, z.array(item).min(1)])
    .transform((v) => (Array.isArray(v) ? v : [v]) as z.infer<T>[]);

const knownPredicates = new Set(PREDICATES.map((p) => p.name));
export const predicateSchema = z.string().refine((p) => knownPredicates.has(p), {
  error: (issue) => `predicate "${String(issue.input)}" is not in predicates.ts`,
});

export const entityTypeSchema = z.enum(['person', 'place', 'thing', 'concept']);
export const isoDate = z.iso.date();

export const expectedEntitySchema = z.strictObject({
  /** Any of the types will do: "Klarna" is both a thing and a place. */
  type: oneOrMany(entityTypeSchema),
  /** Any of the names will do. */
  names: z.array(z.string().min(1)).min(1),
  /** Neither its presence nor its absence is a mistake. */
  optional: z.boolean().default(false),
});

export const expectedFactSchema = z.strictObject({
  subject: z.string(),
  predicate: oneOrMany(predicateSchema),
  /** The object is this entity, by reference. */
  objectEntity: z.string().optional(),
  /** Words that must be in the object. */
  object: z.array(z.string().min(1)).min(1).optional(),
  /** null: there must be no date. Not set: the date is not checked. */
  occurredOn: isoDate.nullable().optional(),
  optional: z.boolean().default(false),
});

export type ExpectedEntity = z.infer<typeof expectedEntitySchema>;
export type ExpectedFact = z.infer<typeof expectedFactSchema>;

export interface ActualEntity {
  id: number;
  type: EntityType;
  name: string;
  aliases: readonly string[];
}

export function entityFits(expected: ExpectedEntity, actual: ActualEntity): boolean {
  return (
    expected.type.includes(actual.type) &&
    [actual.name, ...actual.aliases].some((a) => expected.names.some((n) => sameName(a, n)))
  );
}

/** All names of the entity an expected fact refers to. */
function namesOf(name: string, entities: readonly ExpectedEntity[]): string[] {
  return entities.find((e) => e.names.some((n) => sameName(n, name)))?.names ?? [name];
}

const overlap = (a: readonly string[], b: readonly string[]): boolean =>
  a.some((x) => b.some((y) => sameName(x, y)));

/**
 * All names under which the entity of a fact is recorded. If the agent called it "FitArena gym"
 * with the alias "FitArena", a fact about it is right too.
 */
function recordedNames(
  id: number | null,
  name: string | null,
  recorded: readonly ActualEntity[],
): string[] {
  if (name === null) return [];
  return [name, ...(recorded.find((e) => e.id === id)?.aliases ?? [])];
}

/** Compares who the fact is about and the predicate. Ignores the value and the date. */
export function linkFits(
  expected: ExpectedFact,
  actual: NamedFact,
  entities: readonly ExpectedEntity[],
  recorded: readonly ActualEntity[],
): boolean {
  return (
    expected.predicate.includes(canonicalPredicate(actual.predicate)) &&
    overlap(
      recordedNames(actual.subjectId, actual.subjectName, recorded),
      namesOf(expected.subject, entities),
    )
  );
}

function objectFits(
  expected: ExpectedFact,
  actual: NamedFact,
  entities: readonly ExpectedEntity[],
  recorded: readonly ActualEntity[],
): boolean {
  if (
    expected.objectEntity !== undefined &&
    !overlap(
      recordedNames(actual.objectEntityId, actual.objectEntityName, recorded),
      namesOf(expected.objectEntity, entities),
    )
  ) {
    return false;
  }
  const text = actual.objectEntityName ?? flatten(actual.objectValue);
  return (expected.object ?? []).every((stem) => hasStem(text, stem));
}

const dateFits = (expected: ExpectedFact, actual: NamedFact): boolean =>
  expected.occurredOn === undefined || expected.occurredOn === actual.occurredOn;

export function factFits(
  expected: ExpectedFact,
  actual: NamedFact,
  entities: readonly ExpectedEntity[],
  recorded: readonly ActualEntity[],
): boolean {
  return (
    linkFits(expected, actual, entities, recorded) &&
    objectFits(expected, actual, entities, recorded) &&
    dateFits(expected, actual)
  );
}

export function describeFact(f: NamedFact): string {
  const object = f.objectEntityName ?? JSON.stringify(f.objectValue);
  const date = f.occurredOn ? ` (${f.occurredOn})` : '';
  return `${f.subjectName} → ${f.predicate} → ${object}${date}`;
}

export function describeExpectedFact(f: ExpectedFact): string {
  const object = f.objectEntity ?? f.object?.join(' + ') ?? 'any value';
  const date = f.occurredOn ? ` (${f.occurredOn})` : f.occurredOn === null ? ' (no date)' : '';
  return `${f.subject} → ${f.predicate.join('/')} → ${object}${date}`;
}
