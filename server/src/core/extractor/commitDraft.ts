import type { Entity, IngestSummary, NamedFact, NoteSource } from '@pkm/shared';
import { withTransaction } from '../db/client.js';
import { entitiesRepo } from '../db/repositories/entitiesRepo.js';
import { factsRepo } from '../db/repositories/factsRepo.js';
import { notesRepo } from '../db/repositories/notesRepo.js';
import { embedMany, VOYAGE_MODEL } from '../embeddings/voyage.js';
import { buildEntityEmbedText } from '../entities/embedText.js';
import { ConflictError } from '../errors.js';
import type { EntityDraft, EntityRef, IngestDraft } from './ingestDraft.js';

export interface CommitDraftInput {
  userId: number;
  content: string;
  source: NoteSource;
  draft: IngestDraft;
}

const isChanged = (e: EntityDraft): boolean => e.existing === null || e.newAliases.length > 0;

/** One write order, so that notes saved at the same time do not block each other. */
function compareDrafts(a: EntityDraft, b: EntityDraft): number {
  if (a.existing && b.existing) return a.existing.id - b.existing.id;
  if (a.existing) return -1;
  if (b.existing) return 1;
  const left = `${a.type}:${a.name.toLowerCase()}`;
  const right = `${b.type}:${b.name.toLowerCase()}`;
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Writes the note, entities and facts in one transaction: all or nothing.
 * Embeddings are computed first, so the transaction does not stay open during the Voyage call.
 */
export async function commitDraft(input: CommitDraftInput): Promise<Omit<IngestSummary, 'steps'>> {
  const { userId, draft } = input;
  const entities = draft.entities.sort(compareDrafts);
  const changed = entities.filter(isChanged);

  const [noteEmbedding, ...entityEmbeddings] = await embedMany(
    [
      input.content,
      ...changed.map((e) =>
        buildEntityEmbedText({
          type: e.type,
          name: e.name,
          aliases: [...(e.existing?.aliases ?? []), ...e.newAliases],
        }),
      ),
    ],
    'document',
  );
  if (!noteEmbedding) throw new Error('commitDraft: no embedding for note');
  const embeddingByRef = new Map(changed.map((e, i) => [e.ref, entityEmbeddings[i]]));

  return withTransaction(async (tx) => {
    // While the agent was thinking, an entity could be deleted with its last note.
    const existingIds = entities.flatMap((e) => (e.existing ? [e.existing.id] : []));
    const alive = await entitiesRepo.lock(tx, existingIds, 'share');
    if (alive.length < existingIds.length) throw new ConflictError();

    const note = await notesRepo.create(tx, {
      userId,
      content: input.content,
      source: input.source,
      embedding: noteEmbedding,
      embeddingModel: VOYAGE_MODEL,
      tags: draft.tags,
    });

    const idByRef = new Map<EntityRef, number>();
    const saved = new Map<number, { entity: Entity; created: boolean }>();

    for (const e of entities) {
      const result = await saveEntity(e);
      idByRef.set(e.ref, result.entity.id);
      saved.set(result.entity.id, result);
    }

    await notesRepo.linkEntities(tx, note.id, [...saved.keys()]);

    const toEntity = (ref: EntityRef): Entity => {
      const found = saved.get(idByRef.get(ref) ?? -1);
      if (!found) throw new Error(`commitDraft: unresolved ref ${ref}`);
      return found.entity;
    };

    const facts: NamedFact[] = [];
    const replacedFacts: NamedFact[] = [];
    for (const f of draft.facts) {
      const subject = toEntity(f.subjectRef);
      const object = f.objectRef !== undefined ? toEntity(f.objectRef) : null;
      const fact = await factsRepo.create(tx, {
        userId,
        subjectId: subject.id,
        predicate: f.predicate,
        ...(f.objectValue !== undefined ? { objectValue: f.objectValue } : {}),
        ...(object ? { objectEntityId: object.id } : {}),
        sourceNoteId: note.id,
        confidence: f.confidence,
        occurredOn: f.occurredOn,
      });
      facts.push({ ...fact, subjectName: subject.name, objectEntityName: object?.name ?? null });

      const old = f.replaces.map((ref) => draft.resolveFact(ref));
      const replacedIds = await factsRepo.supersede(tx, {
        userId,
        factIds: old.map((o) => o.id),
        byFactId: fact.id,
      });
      for (const o of old) {
        if (replacedIds.includes(o.id)) replacedFacts.push({ ...o, supersededById: fact.id });
      }
    }

    return { noteId: note.id, note, entities: [...saved.values()], facts, replacedFacts };

    async function saveEntity(e: EntityDraft): Promise<{ entity: Entity; created: boolean }> {
      if (e.existing && !isChanged(e)) return { entity: e.existing, created: false };
      const embedding = embeddingByRef.get(e.ref);
      if (!embedding) throw new Error(`commitDraft: no embedding for ${e.ref}`);
      if (e.existing) {
        const entity = await entitiesRepo.addAliases(tx, {
          id: e.existing.id,
          userId,
          aliases: e.newAliases,
          embedding,
        });
        return { entity, created: false };
      }
      return entitiesRepo.insertOrMerge(tx, {
        userId,
        type: e.type,
        name: e.name,
        aliases: e.newAliases,
        embedding,
      });
    }
  });
}
