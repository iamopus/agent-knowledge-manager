import { describe, expect, it } from 'vitest';
import type { Entity, EntityType, NamedFact } from '@pkm/shared';
import { filterGraph, limitGraph, toEdges, type GraphFilter } from './graph';

const entity = (id: number, name: string, type: EntityType, aliases: string[] = []): Entity => ({
  id,
  userId: 1,
  type,
  name,
  aliases,
  createdAt: '',
  updatedAt: '',
});

let factId = 0;
const fact = (
  subjectId: number,
  predicate: string,
  objectEntityId: number | null,
  supersededById: number | null = null,
): NamedFact => ({
  id: ++factId,
  userId: 1,
  subjectId,
  predicate,
  objectValue: objectEntityId === null ? 'x' : null,
  objectEntityId,
  sourceNoteId: 1,
  confidence: 1,
  occurredOn: null,
  supersededById,
  createdAt: '',
  subjectName: '',
  objectEntityName: null,
});

const entities = [
  entity(1, 'Illia', 'person', ['Illiusha']),
  entity(2, 'Klarna', 'thing'),
  entity(3, 'Spotify', 'thing'),
  entity(4, 'José', 'person'),
];
const facts = [
  fact(1, 'works_at', 2, 99),
  fact(1, 'works_at', 3),
  fact(1, 'works_at', 3),
  fact(4, 'knows', 1),
  fact(1, 'likes', null),
];

const base: GraphFilter = {
  search: '',
  types: new Set(['person', 'place', 'thing', 'concept']),
  predicate: '',
  showOutdated: false,
};
const run = (change: Partial<GraphFilter>) => filterGraph(entities, facts, { ...base, ...change });
const names = (list: Entity[]) => list.map((e) => e.name);

describe('graph', () => {
  it('equal facts are one line, values are not lines', () => {
    expect(toEdges(facts).map((e) => [e.target, e.outdated])).toEqual([
      [2, true],
      [3, false],
      [1, false],
    ]);
  });

  it('outdated links are hidden until they are turned on', () => {
    expect(run({}).edges).toHaveLength(2);
    expect(run({ showOutdated: true }).edges).toHaveLength(3);
  });

  it('searches by name and alias, ignoring case and accents', () => {
    expect(names(run({ search: 'illiush' }).found)).toEqual(['Illia']);
    expect(names(run({ search: 'JOSE' }).found)).toEqual(['José']);
    expect(run({ search: 'no such name' }).entities).toEqual([]);
  });

  it('shows the neighbours of a match', () => {
    expect(names(run({ search: 'spotify' }).entities)).toEqual(['Illia', 'Spotify']);
  });

  it('filters by type and by predicate', () => {
    expect(names(run({ types: new Set(['person']) }).entities)).toEqual(['Illia', 'José']);
    expect(names(run({ predicate: 'knows' }).entities)).toEqual(['Illia', 'José']);
  });

  it('when limited, keeps the most connected and the selected entity', () => {
    expect(names(limitGraph(run({}), 2, 2).entities)).toEqual(['Klarna', 'Illia']);
    expect(limitGraph(run({}), 10, null).entities).toHaveLength(4);
  });
});
