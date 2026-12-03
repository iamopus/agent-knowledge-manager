import type {
  EntityRef,
  Note,
  NoteSource,
  NoteWithEntities,
  SearchNotesResultItem,
} from '@pkm/shared';
import { query, toVectorLiteral, withTransaction, type Tx } from '../client.js';
import { entitiesRepo } from './entitiesRepo.js';
import { factsRepo } from './factsRepo.js';

interface NoteRow {
  id: number;
  user_id: number;
  content: string;
  source: NoteSource;
  embedding_model: string;
  created_at: Date;
  updated_at: Date;
  tags: string[];
}

const SELECT_NOTE_COLUMNS = `
  n.id, n.user_id, n.content, n.source, n.embedding_model,
  n.created_at, n.updated_at,
  COALESCE(
    (SELECT array_agg(t.name ORDER BY t.name)
     FROM note_tags nt
     JOIN tags t ON t.id = nt.tag_id
     WHERE nt.note_id = n.id),
    ARRAY[]::text[]
  ) AS tags
`;

interface NoteWithEntitiesRow extends NoteRow {
  entities: EntityRef[];
}

const SELECT_NOTE_ENTITIES = `
  COALESCE(
    (SELECT json_agg(json_build_object('id', e.id, 'type', e.type, 'name', e.name) ORDER BY e.id)
     FROM note_entities ne
     JOIN entities e ON e.id = ne.entity_id
     WHERE ne.note_id = n.id),
    '[]'::json
  ) AS entities
`;

function rowToNote(row: NoteRow): Note {
  return {
    id: row.id,
    userId: row.user_id,
    content: row.content,
    source: row.source,
    embeddingModel: row.embedding_model,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    tags: row.tags ?? [],
  };
}

export interface CreateNoteInput {
  userId: number;
  content: string;
  source: NoteSource;
  embedding: number[];
  embeddingModel: string;
  tags?: string[];
}

export interface ListNotesInput {
  userId: number;
  limit: number;
  offset: number;
}

export interface SemanticSearchInput {
  userId: number;
  queryEmbedding: number[];
  limit: number;
}

export const notesRepo = {
  async create(tx: Tx, input: CreateNoteInput): Promise<Note> {
    const insertRes = await tx.query<{ id: number }>(
      `INSERT INTO notes (user_id, content, embedding, embedding_model, source)
       VALUES ($1, $2, $3::vector, $4, $5)
       RETURNING id`,
      [
        input.userId,
        input.content,
        toVectorLiteral(input.embedding),
        input.embeddingModel,
        input.source,
      ],
    );
    const noteId = insertRes.rows[0]?.id;
    if (noteId === undefined) throw new Error('notesRepo.create: insert returned no id');

    // Sorting gives notes saved at the same time one locking order.
    const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    for (const name of tags.sort()) {
      await tx.query(
        `WITH tag AS (
           INSERT INTO tags (user_id, name) VALUES ($1, $2)
           ON CONFLICT (user_id, name) DO UPDATE SET name = EXCLUDED.name
           RETURNING id
         )
         INSERT INTO note_tags (note_id, tag_id) SELECT $3, id FROM tag
         ON CONFLICT DO NOTHING`,
        [input.userId, name, noteId],
      );
    }

    const fetchRes = await tx.query<NoteRow>(
      `SELECT ${SELECT_NOTE_COLUMNS} FROM notes n WHERE n.id = $1`,
      [noteId],
    );
    const row = fetchRes.rows[0];
    if (!row) throw new Error('notesRepo.create: note not found after insert');
    return rowToNote(row);
  },

  async linkEntities(tx: Tx, noteId: number, entityIds: readonly number[]): Promise<void> {
    await tx.query(
      `INSERT INTO note_entities (note_id, entity_id)
       SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING`,
      [noteId, entityIds],
    );
  },

  async findById(id: number, userId: number): Promise<NoteWithEntities | null> {
    const res = await query<NoteWithEntitiesRow>(
      `SELECT ${SELECT_NOTE_COLUMNS}, ${SELECT_NOTE_ENTITIES}
       FROM notes n WHERE n.id = $1 AND n.user_id = $2`,
      [id, userId],
    );
    const row = res.rows[0];
    return row ? { ...rowToNote(row), entities: row.entities } : null;
  },

  async findByIds(ids: readonly number[], userId: number): Promise<Note[]> {
    if (ids.length === 0) return [];
    const res = await query<NoteRow>(
      `SELECT ${SELECT_NOTE_COLUMNS}
       FROM notes n WHERE n.user_id = $1 AND n.id = ANY($2::int[])`,
      [userId, ids],
    );
    return res.rows.map(rowToNote);
  },

  async list(input: ListNotesInput): Promise<{ items: NoteWithEntities[]; total: number }> {
    const [itemsRes, totalRes] = await Promise.all([
      query<NoteWithEntitiesRow>(
        `SELECT ${SELECT_NOTE_COLUMNS}, ${SELECT_NOTE_ENTITIES}
         FROM notes n
         WHERE n.user_id = $1
         ORDER BY n.created_at DESC, n.id DESC
         LIMIT $2 OFFSET $3`,
        [input.userId, input.limit, input.offset],
      ),
      query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM notes WHERE user_id = $1`, [
        input.userId,
      ]),
    ]);
    const total = Number(totalRes.rows[0]?.count ?? 0);
    return {
      items: itemsRes.rows.map((row) => ({ ...rowToNote(row), entities: row.entities })),
      total,
    };
  },

  /**
   * Deletes a note, its facts, and the entities that appear nowhere else.
   * Entities are locked first: if another note is mentioning them right now,
   * we wait for it and see the new link.
   */
  async delete(id: number, userId: number): Promise<boolean> {
    return withTransaction(async (tx) => {
      const note = await tx.query(
        `SELECT id FROM notes WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [id, userId],
      );
      if (note.rows.length === 0) return false;
      const links = await tx.query<{ entity_id: number }>(
        `SELECT entity_id FROM note_entities WHERE note_id = $1`,
        [id],
      );
      const entityIds = links.rows.map((r) => r.entity_id);
      await entitiesRepo.lock(tx, entityIds, 'update');
      await factsRepo.skipFactsOfNote(tx, id);
      await tx.query(`DELETE FROM notes WHERE id = $1`, [id]);
      await entitiesRepo.deleteUnmentioned(tx, entityIds);
      return true;
    });
  },

  async listRecent(input: { userId: number; limit: number; since?: Date }): Promise<Note[]> {
    const res = await query<NoteRow>(
      `SELECT ${SELECT_NOTE_COLUMNS}
       FROM notes n
       WHERE n.user_id = $1 AND ($3::timestamptz IS NULL OR n.created_at >= $3)
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT $2`,
      [input.userId, input.limit, input.since ?? null],
    );
    return res.rows.map(rowToNote);
  },

  async semanticSearch(input: SemanticSearchInput): Promise<SearchNotesResultItem[]> {
    const res = await query<NoteRow & { similarity: string }>(
      `SELECT ${SELECT_NOTE_COLUMNS},
              1 - (n.embedding <=> $1::vector) AS similarity
       FROM notes n
       WHERE n.user_id = $2
       ORDER BY n.embedding <=> $1::vector
       LIMIT $3`,
      [toVectorLiteral(input.queryEmbedding), input.userId, input.limit],
    );
    return res.rows.map((row) => ({
      note: rowToNote(row),
      similarity: Number(row.similarity),
    }));
  },
};
