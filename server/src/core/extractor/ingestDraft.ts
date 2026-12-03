import type { Entity, EntityType, Fact, NamedFact } from '@pkm/shared';

/** A reference to an entity for the agent: `entity:12` is in the database, `new:1` only in the draft. */
export type EntityRef = string;

/** A reference to a fact from the database: `fact:12`. */
export type FactRef = string;

export interface EntityDraft {
  ref: EntityRef;
  /** The database row; null means the entity is new. */
  existing: Entity | null;
  type: EntityType;
  name: string;
  /** For an entity from the database: only the new aliases. */
  newAliases: string[];
}

export interface FactDraft {
  subjectRef: EntityRef;
  predicate: string;
  objectValue?: NonNullable<Fact['objectValue']>;
  objectRef?: EntityRef;
  confidence: number;
  occurredOn: string | null;
  /** Old facts that this fact replaces. */
  replaces: FactRef[];
}

const normalize = (value: string): string => value.trim().toLowerCase();

/**
 * The draft of one note. The agent's tools change only the draft, never the database.
 * The methods are synchronous, so parallel tool calls create no duplicates.
 */
export class IngestDraft {
  readonly tags: string[];
  accepted = false;

  private readonly entityDrafts = new Map<EntityRef, EntityDraft>();
  private readonly factDrafts = new Map<string, FactDraft>();
  /** Database entities the agent has seen but not used yet. */
  private readonly known = new Map<EntityRef, Entity>();
  /** Database facts the agent has seen. Only these can be replaced. */
  private readonly knownFacts = new Map<FactRef, NamedFact>();
  private newCount = 0;

  constructor(tags: readonly string[] = []) {
    this.tags = [...tags];
  }

  get entities(): EntityDraft[] {
    return [...this.entityDrafts.values()];
  }

  get facts(): FactDraft[] {
    return [...this.factDrafts.values()];
  }

  accept(tags: readonly string[] = []): void {
    this.accepted = true;
    for (const tag of tags) {
      if (!this.tags.some((t) => normalize(t) === normalize(tag))) this.tags.push(tag);
    }
  }

  remember(entity: Entity): EntityRef {
    const ref = `entity:${entity.id}`;
    if (!this.known.has(ref)) this.known.set(ref, entity);
    return ref;
  }

  rememberFact(fact: NamedFact): FactRef {
    const ref = `fact:${fact.id}`;
    this.knownFacts.set(ref, fact);
    return ref;
  }

  resolveFact(ref: FactRef): NamedFact {
    const fact = this.knownFacts.get(ref);
    if (!fact) {
      throw new Error(`Unknown fact "${ref}". Take the ref from currentFacts`);
    }
    return fact;
  }

  findByName(type: EntityType, name: string): EntityDraft | null {
    const target = normalize(name);
    return (
      this.entities.find(
        (e) =>
          e.type === type &&
          [e.name, ...e.newAliases, ...(e.existing?.aliases ?? [])].some(
            (n) => normalize(n) === target,
          ),
      ) ?? null
    );
  }

  /** Returns a draft by its ref. An unknown ref is an error, not a new entity. */
  resolve(ref: EntityRef): EntityDraft {
    const draft = this.entityDrafts.get(ref);
    if (draft) return draft;
    const entity = this.known.get(ref);
    if (!entity) {
      throw new Error(
        `Unknown ref "${ref}". Take the ref from a find_entity or upsert_entity result`,
      );
    }
    return this.addExisting(entity);
  }

  addExisting(entity: Entity): EntityDraft {
    const ref = this.remember(entity);
    const current = this.entityDrafts.get(ref);
    if (current) return current;
    const draft: EntityDraft = {
      ref,
      existing: entity,
      type: entity.type,
      name: entity.name,
      newAliases: [],
    };
    this.entityDrafts.set(ref, draft);
    return draft;
  }

  addNew(type: EntityType, name: string): EntityDraft {
    const draft: EntityDraft = {
      ref: `new:${++this.newCount}`,
      existing: null,
      type,
      name: name.trim(),
      newAliases: [],
    };
    this.entityDrafts.set(draft.ref, draft);
    return draft;
  }

  /** Another name becomes an alias. The main name never changes. */
  addNames(draft: EntityDraft, names: readonly string[]): void {
    const taken = new Set(
      [draft.name, ...draft.newAliases, ...(draft.existing?.aliases ?? [])].map(normalize),
    );
    for (const raw of names) {
      const name = raw.trim();
      if (!name || taken.has(normalize(name))) continue;
      taken.add(normalize(name));
      draft.newAliases.push(name);
    }
  }

  /** Returns false if the draft already has this fact. */
  addFact(fact: FactDraft): boolean {
    this.resolve(fact.subjectRef);
    if (fact.objectRef !== undefined) this.resolve(fact.objectRef);
    for (const ref of fact.replaces) this.checkReplaces(fact, this.resolveFact(ref));
    const key = JSON.stringify([
      fact.subjectRef,
      fact.predicate,
      fact.objectRef ?? null,
      fact.objectValue ?? null,
      fact.occurredOn,
    ]);
    if (this.factDrafts.has(key)) return false;
    this.factDrafts.set(key, fact);
    return true;
  }

  /** A note about one person cannot cancel a fact about another, nor old news cancel new. */
  private checkReplaces(fact: FactDraft, old: NamedFact): void {
    if (fact.subjectRef !== `entity:${old.subjectId}`) {
      throw new Error(
        `fact:${old.id} is about another entity ("${old.subjectName}") and cannot be replaced`,
      );
    }
    if (fact.occurredOn && old.occurredOn && fact.occurredOn < old.occurredOn) {
      throw new Error(
        `fact:${old.id} is newer (${old.occurredOn}) and cannot be replaced. Add the fact without replaces`,
      );
    }
  }
}
