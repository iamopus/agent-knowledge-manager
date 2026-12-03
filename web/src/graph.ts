import type { Entity, EntityType, NamedFact } from '@pkm/shared';

export interface GraphFilter {
  search: string;
  types: ReadonlySet<EntityType>;
  /** Empty string: all predicates. */
  predicate: string;
  showOutdated: boolean;
}

export interface GraphEdge {
  id: string;
  source: number;
  target: number;
  predicate: string;
  outdated: boolean;
}

export interface GraphView {
  entities: Entity[];
  edges: GraphEdge[];
}

/** Ignores case and accents: "Jose" finds "José". */
const normalize = (text: string): string =>
  text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function matchesSearch(entity: Entity, search: string): boolean {
  const needle = normalize(search);
  return [entity.name, ...entity.aliases].some((name) => normalize(name).includes(needle));
}

/** Links between entities. The same fact from different notes is one line. */
export function toEdges(facts: readonly NamedFact[]): GraphEdge[] {
  const edges = new Map<string, GraphEdge>();
  for (const f of facts) {
    if (f.objectEntityId === null) continue;
    const id = `${f.subjectId}|${f.predicate}|${f.objectEntityId}`;
    const outdated = f.supersededById !== null;
    const known = edges.get(id);
    if (known) known.outdated &&= outdated;
    else {
      edges.set(id, {
        id,
        source: f.subjectId,
        target: f.objectEntityId,
        predicate: f.predicate,
        outdated,
      });
    }
  }
  return [...edges.values()];
}

/**
 * Search shows the matches and their neighbours, so the links are visible.
 * The predicate filter keeps only the entities it connects.
 */
export function filterGraph(
  entities: readonly Entity[],
  facts: readonly NamedFact[],
  filter: GraphFilter,
): GraphView & { found: Entity[] } {
  const typed = entities.filter((e) => filter.types.has(e.type));
  const typedIds = new Set(typed.map((e) => e.id));
  const edges = toEdges(facts).filter(
    (e) =>
      typedIds.has(e.source) &&
      typedIds.has(e.target) &&
      (filter.showOutdated || !e.outdated) &&
      (filter.predicate === '' || e.predicate === filter.predicate),
  );

  const connected = new Set(edges.flatMap((e) => [e.source, e.target]));
  const pool = filter.predicate === '' ? typed : typed.filter((e) => connected.has(e.id));
  const found = filter.search.trim() ? pool.filter((e) => matchesSearch(e, filter.search)) : pool;
  if (found.length === pool.length) return { entities: pool, edges, found };

  const foundIds = new Set(found.map((e) => e.id));
  const near = edges.filter((e) => foundIds.has(e.source) || foundIds.has(e.target));
  const shown = new Set([...foundIds, ...near.flatMap((e) => [e.source, e.target])]);
  return { entities: pool.filter((e) => shown.has(e.id)), edges: near, found };
}

/** A large graph is slow to draw: keep the most connected entities and always keepId. */
export function limitGraph(view: GraphView, max: number, keepId: number | null): GraphView {
  if (view.entities.length <= max) return view;
  const degree = new Map<number, number>();
  for (const e of view.edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const weight = (e: Entity): number => (e.id === keepId ? Infinity : (degree.get(e.id) ?? 0));
  const entities = [...view.entities].sort((a, b) => weight(b) - weight(a)).slice(0, max);
  const ids = new Set(entities.map((e) => e.id));
  return { entities, edges: view.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}
