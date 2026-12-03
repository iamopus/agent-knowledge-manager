import type { Entity, EntityMatch, EntityType } from '@pkm/shared';
import { ConflictError } from '../../errors.js';
import { query, toVectorLiteral, type Tx } from '../client.js';

interface EntityRow {
  id: number;
  user_id: number;
  type: EntityType;
  name: string;
  aliases: string[];
  created_at: Date;
  updated_at: Date;
}

const SELECT_ENTITY_COLUMNS = `
  id, user_id, type, name, aliases, created_at, updated_at
`;

function rowToEntity(row: EntityRow): Entity {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    name: row.name,
    aliases: row.aliases ?? [],
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export interface CreateEntityInput {
  userId: number;
  type: EntityType;
  name: string;
  aliases: string[];
  embedding: number[];
}

export interface AddAliasesInput {
  id: number;
  userId: number;
  aliases: string[];
  embedding: number[];
}

export interface FindSimilarInput {
  userId: number;
  name: string;
  type?: EntityType;
  /** Embedding of the query for the semantic step. If missing, step 3 is skipped. */
  queryEmbedding?: number[];
  /** Minimum similarity for a semantic match. Default 0.80, as in the extractor prompt. */
  threshold?: number;
  /** How many candidates the semantic step returns. */
  semanticLimit?: number;
}

export interface ListEntitiesInput {
  userId: number;
  type?: EntityType;
  limit: number;
  offset: number;
}

const DEFAULT_THRESHOLD = 0.8;
const DEFAULT_SEMANTIC_LIMIT = 5;

const dedupAliases = (aliases: ReadonlyArray<string>): string[] =>
  Array.from(new Set(aliases.map((a) => a.trim()).filter(Boolean)));

export const entitiesRepo = {
  /**
   * Locks entities until the end of the transaction and returns the ones that still exist.
   * 'share' keeps them from being deleted, 'update' waits for everyone who refers to them.
   */
  async lock(tx: Tx, ids: readonly number[], mode: 'share' | 'update'): Promise<number[]> {
    if (ids.length === 0) return [];
    const res = await tx.query<{ id: number }>(
      `SELECT id FROM entities WHERE id = ANY($1::int[]) ORDER BY id
       FOR ${mode === 'share' ? 'KEY SHARE' : 'UPDATE'}`,
      [ids],
    );
    return res.rows.map((r) => r.id);
  },

  /** Deletes the listed entities that no note mentions any more. */
  async deleteUnmentioned(tx: Tx, ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.query(
      `DELETE FROM entities e
       WHERE e.id = ANY($1::int[])
         AND NOT EXISTS (SELECT 1 FROM note_entities ne WHERE ne.entity_id = e.id)
         AND NOT EXISTS (
           SELECT 1 FROM facts f WHERE f.subject_id = e.id OR f.object_entity_id = e.id
         )`,
      [ids],
    );
  },

  /**
   * Creates an entity. If one with the same type and name (ignoring case) exists,
   * adds the new aliases to it, so notes saved at the same time create no duplicates.
   */
  async insertOrMerge(
    tx: Tx,
    input: CreateEntityInput,
  ): Promise<{ entity: Entity; created: boolean }> {
    const res = await tx.query<EntityRow & { created: boolean }>(
      `INSERT INTO entities (user_id, type, name, aliases, embedding)
       VALUES ($1, $2, $3, $4::text[], $5::vector)
       ON CONFLICT (user_id, type, lower(name)) DO UPDATE
       SET aliases = ARRAY(
             SELECT DISTINCT a FROM unnest(entities.aliases || EXCLUDED.aliases) AS a ORDER BY a
           ),
           updated_at = now()
       RETURNING ${SELECT_ENTITY_COLUMNS}, (xmax = 0) AS created`,
      [
        input.userId,
        input.type,
        input.name,
        dedupAliases(input.aliases),
        toVectorLiteral(input.embedding),
      ],
    );
    const row = res.rows[0];
    if (!row) throw new Error('entitiesRepo.insertOrMerge: insert returned no row');
    return { entity: rowToEntity(row), created: row.created };
  },

  /** Adds aliases. The main name and the old aliases do not change. */
  async addAliases(tx: Tx, input: AddAliasesInput): Promise<Entity> {
    const res = await tx.query<EntityRow>(
      `UPDATE entities
       SET aliases = ARRAY(
             SELECT DISTINCT a FROM unnest(aliases || $3::text[]) AS a ORDER BY a
           ),
           embedding = $4::vector,
           updated_at = now()
       WHERE id = $1 AND user_id = $2
       RETURNING ${SELECT_ENTITY_COLUMNS}`,
      [input.id, input.userId, dedupAliases(input.aliases), toVectorLiteral(input.embedding)],
    );
    const row = res.rows[0];
    if (!row) throw new ConflictError();
    return rowToEntity(row);
  },

  async findById(id: number, userId: number): Promise<Entity | null> {
    const res = await query<EntityRow>(
      `SELECT ${SELECT_ENTITY_COLUMNS} FROM entities WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    const row = res.rows[0];
    return row ? rowToEntity(row) : null;
  },

  async list(input: ListEntitiesInput): Promise<{ items: Entity[]; total: number }> {
    const typeFilter = input.type ? 'AND type = $4' : '';
    const params: unknown[] = [input.userId, input.limit, input.offset];
    if (input.type) params.push(input.type);

    const [itemsRes, totalRes] = await Promise.all([
      query<EntityRow>(
        `SELECT ${SELECT_ENTITY_COLUMNS}
         FROM entities
         WHERE user_id = $1 ${typeFilter}
         ORDER BY created_at DESC, id DESC
         LIMIT $2 OFFSET $3`,
        params,
      ),
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM entities WHERE user_id = $1 ${
          input.type ? 'AND type = $2' : ''
        }`,
        input.type ? [input.userId, input.type] : [input.userId],
      ),
    ]);
    return {
      items: itemsRes.rows.map(rowToEntity),
      total: Number(totalRes.rows[0]?.count ?? 0),
    };
  },

  /** All entities: the graph must not lose any of them silently. */
  async listAll(userId: number): Promise<Entity[]> {
    const res = await query<EntityRow>(
      `SELECT ${SELECT_ENTITY_COLUMNS} FROM entities WHERE user_id = $1 ORDER BY id`,
      [userId],
    );
    return res.rows.map(rowToEntity);
  },

  async semanticSearch(input: {
    userId: number;
    queryEmbedding: number[];
    type?: EntityType;
    limit: number;
  }): Promise<Array<{ entity: Entity; similarity: number }>> {
    const typeClause = input.type ? 'AND type = $4' : '';
    const params: unknown[] = [
      toVectorLiteral(input.queryEmbedding),
      input.userId,
      input.limit,
      ...(input.type ? [input.type] : []),
    ];
    const res = await query<EntityRow & { similarity: string }>(
      `SELECT ${SELECT_ENTITY_COLUMNS},
              1 - (embedding <=> $1::vector) AS similarity
       FROM entities
       WHERE user_id = $2 ${typeClause}
       ORDER BY embedding <=> $1::vector
       LIMIT $3`,
      params,
    );
    return res.rows.map((r) => ({
      entity: rowToEntity(r),
      similarity: Number(r.similarity),
    }));
  },

  /**
   * Looks for a duplicate of an entity. From most to least reliable:
   *   1) Exact name (ignoring case) → matchType: 'exact', similarity: 1.0
   *   2) Match in aliases (ignoring case) → matchType: 'alias', similarity: 1.0
   *   3) Semantic search by embedding with a threshold → matchType: 'semantic'
   * Returns an array sorted from most to least reliable.
   */
  async findSimilar(input: FindSimilarInput): Promise<EntityMatch[]> {
    const threshold = input.threshold ?? DEFAULT_THRESHOLD;
    const semanticLimit = input.semanticLimit ?? DEFAULT_SEMANTIC_LIMIT;
    const typeClause = input.type ? 'AND type = $3' : '';
    const typeParams = input.type ? [input.type] : [];

    // 1. Exact match
    const exactRes = await query<EntityRow>(
      `SELECT ${SELECT_ENTITY_COLUMNS}
       FROM entities
       WHERE user_id = $1 AND lower(name) = lower($2) ${typeClause}
       LIMIT 5`,
      [input.userId, input.name, ...typeParams],
    );
    if (exactRes.rows.length > 0) {
      return exactRes.rows.map((r) => ({
        entity: rowToEntity(r),
        matchType: 'exact' as const,
        similarity: 1.0,
      }));
    }

    // 2. Aliases
    const aliasRes = await query<EntityRow>(
      `SELECT ${SELECT_ENTITY_COLUMNS}
       FROM entities
       WHERE user_id = $1
         AND EXISTS (
           SELECT 1 FROM unnest(aliases) AS a WHERE lower(a) = lower($2)
         )
         ${typeClause}
       LIMIT 5`,
      [input.userId, input.name, ...typeParams],
    );
    if (aliasRes.rows.length > 0) {
      return aliasRes.rows.map((r) => ({
        entity: rowToEntity(r),
        matchType: 'alias' as const,
        similarity: 1.0,
      }));
    }

    // 3. Semantic search
    if (!input.queryEmbedding) return [];
    const semParams: unknown[] = [
      toVectorLiteral(input.queryEmbedding),
      input.userId,
      semanticLimit,
    ];
    if (input.type) semParams.push(input.type);
    const semRes = await query<EntityRow & { similarity: string }>(
      `SELECT ${SELECT_ENTITY_COLUMNS},
              1 - (embedding <=> $1::vector) AS similarity
       FROM entities
       WHERE user_id = $2 ${input.type ? 'AND type = $4' : ''}
       ORDER BY embedding <=> $1::vector
       LIMIT $3`,
      semParams,
    );
    return semRes.rows
      .map((r) => ({
        entity: rowToEntity(r),
        similarity: Number(r.similarity),
        matchType: 'semantic' as const,
      }))
      .filter((m) => m.similarity >= threshold);
  },
};
