import type { Fact, NamedFact } from '@pkm/shared';
import { query, type Tx } from '../client.js';

interface FactRow {
  id: number;
  user_id: number;
  subject_id: number;
  predicate: string;
  object_value: unknown;
  object_entity_id: number | null;
  source_note_id: number;
  confidence: number;
  occurred_on: string | null;
  superseded_by_id: number | null;
  created_at: Date;
}

interface NamedFactRow extends FactRow {
  subject_name: string;
  object_entity_name: string | null;
}

const SELECT_FACT_COLUMNS = `
  id, user_id, subject_id, predicate, object_value, object_entity_id,
  source_note_id, confidence, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on,
  superseded_by_id, created_at
`;

const NAMED_FACTS = `
  SELECT f.id, f.user_id, f.subject_id, f.predicate, f.object_value, f.object_entity_id,
         f.source_note_id, f.confidence, to_char(f.occurred_on, 'YYYY-MM-DD') AS occurred_on,
         f.superseded_by_id, f.created_at,
         s.name AS subject_name, o.name AS object_entity_name
  FROM facts f
  JOIN entities s ON s.id = f.subject_id
  LEFT JOIN entities o ON o.id = f.object_entity_id
`;

function rowToFact(row: FactRow): Fact {
  return {
    id: row.id,
    userId: row.user_id,
    subjectId: row.subject_id,
    predicate: row.predicate,
    objectValue: (row.object_value ?? null) as Fact['objectValue'],
    objectEntityId: row.object_entity_id,
    sourceNoteId: row.source_note_id,
    confidence: Number(row.confidence),
    occurredOn: row.occurred_on,
    supersededById: row.superseded_by_id,
    createdAt: row.created_at.toISOString(),
  };
}

function rowToNamedFact(row: NamedFactRow): NamedFact {
  return {
    ...rowToFact(row),
    subjectName: row.subject_name,
    objectEntityName: row.object_entity_name,
  };
}

export interface CreateFactInput {
  userId: number;
  subjectId: number;
  predicate: string;
  objectValue?: Fact['objectValue'];
  objectEntityId?: number;
  sourceNoteId: number;
  confidence?: number;
  occurredOn?: string | null;
}

export const factsRepo = {
  async create(tx: Tx, input: CreateFactInput): Promise<Fact> {
    const hasValue = input.objectValue !== undefined && input.objectValue !== null;
    const hasEntity = input.objectEntityId !== undefined && input.objectEntityId !== null;
    if (hasValue === hasEntity) {
      throw new Error(
        'factsRepo.create: exactly one of object_value / object_entity_id must be set',
      );
    }

    const res = await tx.query<FactRow>(
      `INSERT INTO facts (user_id, subject_id, predicate, object_value, object_entity_id,
                          source_note_id, confidence, occurred_on)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::date)
       RETURNING ${SELECT_FACT_COLUMNS}`,
      [
        input.userId,
        input.subjectId,
        input.predicate,
        hasValue ? JSON.stringify(input.objectValue) : null,
        hasEntity ? input.objectEntityId : null,
        input.sourceNoteId,
        input.confidence ?? 1,
        input.occurredOn ?? null,
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error('factsRepo.create: insert returned no row');
    return rowToFact(row);
  },

  /** All facts where the entity is the subject or the object. Current first, then past ones. */
  async getFactsAbout(entityId: number, userId: number): Promise<NamedFact[]> {
    const res = await query<NamedFactRow>(
      `${NAMED_FACTS}
       WHERE f.user_id = $1 AND (f.subject_id = $2 OR f.object_entity_id = $2)
       ORDER BY (f.superseded_by_id IS NOT NULL), f.created_at DESC, f.id DESC`,
      [userId, entityId],
    );
    return res.rows.map(rowToNamedFact);
  },

  /** Current facts about each entity, newest first, at most perSubject for each. */
  async getCurrentBySubjects(
    subjectIds: readonly number[],
    userId: number,
    perSubject: number,
  ): Promise<NamedFact[]> {
    if (subjectIds.length === 0) return [];
    const res = await query<NamedFactRow>(
      `SELECT * FROM (
         SELECT named.*, row_number() OVER (PARTITION BY subject_id ORDER BY id DESC) AS n
         FROM (${NAMED_FACTS}
               WHERE f.user_id = $1 AND f.subject_id = ANY($2::int[])
                 AND f.superseded_by_id IS NULL) AS named
       ) AS ranked
       WHERE n <= $3
       ORDER BY id DESC`,
      [userId, subjectIds, perSubject],
    );
    return res.rows.map(rowToNamedFact);
  },

  async findBySourceNote(noteId: number, userId: number): Promise<NamedFact[]> {
    const res = await query<NamedFactRow>(
      `${NAMED_FACTS} WHERE f.user_id = $1 AND f.source_note_id = $2 ORDER BY f.id`,
      [userId, noteId],
    );
    return res.rows.map(rowToNamedFact);
  },

  async getAll(userId: number): Promise<NamedFact[]> {
    const res = await query<NamedFactRow>(`${NAMED_FACTS} WHERE f.user_id = $1 ORDER BY f.id`, [
      userId,
    ]);
    return res.rows.map(rowToNamedFact);
  },

  /**
   * Marks old facts as replaced. Leaves alone those already replaced.
   * Returns the ids of the facts that really changed.
   */
  async supersede(
    tx: Tx,
    input: { userId: number; factIds: readonly number[]; byFactId: number },
  ): Promise<number[]> {
    if (input.factIds.length === 0) return [];
    const res = await tx.query<{ id: number }>(
      `UPDATE facts SET superseded_by_id = $3
       WHERE user_id = $1 AND id = ANY($2::int[]) AND id <> $3 AND superseded_by_id IS NULL
       RETURNING id`,
      [input.userId, input.factIds, input.byFactId],
    );
    return res.rows.map((r) => r.id);
  },

  /**
   * Prepares a note for deletion. If its fact B was in a chain A → B → C, the chain becomes A → C.
   * Without this A would become current again, although there is a newer fact C.
   */
  async skipFactsOfNote(tx: Tx, noteId: number): Promise<void> {
    await tx.query(
      `UPDATE facts AS older SET superseded_by_id = removed.superseded_by_id
       FROM facts AS removed
       WHERE older.superseded_by_id = removed.id AND removed.source_note_id = $1`,
      [noteId],
    );
  },
};
