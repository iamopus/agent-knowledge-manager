import { z } from 'zod';
import { entitiesRepo } from '../../db/repositories/entitiesRepo.js';
import { embed } from '../../embeddings/voyage.js';
import { buildEntityEmbedText } from '../../entities/embedText.js';
import type { AgentTool } from '../../llm/agentLoop.js';
import { logger } from '../../logger.js';
import { ENTITY_TYPES, entityTypeSchema, type ExtractorContext } from './context.js';
import { describeCurrentFacts } from './currentFacts.js';

const inputSchema = z.object({
  query: z.string().trim().min(1).max(200),
  type: entityTypeSchema,
});

/** Looks for an entity: in the draft first, then in the database (name → alias → similarity). */
export function makeFindEntityTool(ctx: ExtractorContext): AgentTool {
  return {
    schema: {
      name: 'find_entity',
      description:
        'Looks for an existing entity by name. Returns candidates with ref, matchType ' +
        '("exact"/"alias"/"semantic"), similarity and currentFacts (what is already known about it). ' +
        'Call it before upsert_entity. ' +
        'An empty array means there is no such entity.',
      input_schema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Name to look for, for example "Sveta" or "Aroma Kava"',
          },
          type: { type: 'string', enum: [...ENTITY_TYPES], description: 'Entity type' },
        },
        required: ['query', 'type'],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);

      const drafted = ctx.draft.findByName(input.type, input.query);
      if (drafted) {
        return {
          matches: [
            {
              ref: drafted.ref,
              type: drafted.type,
              name: drafted.name,
              aliases: [...(drafted.existing?.aliases ?? []), ...drafted.newAliases],
              matchType: 'exact',
              similarity: 1,
            },
          ],
        };
      }

      let queryEmbedding: number[] | undefined;
      try {
        queryEmbedding = await embed(
          buildEntityEmbedText({ type: input.type, name: input.query, aliases: [] }),
          'query',
        );
      } catch (err) {
        // Without Voyage, search by name and aliases still works.
        logger.warn({ err }, 'find_entity: semantic search skipped');
      }

      const matches = await entitiesRepo.findSimilar({
        userId: ctx.userId,
        name: input.query,
        type: input.type,
        ...(queryEmbedding ? { queryEmbedding } : {}),
      });

      const factsById = await describeCurrentFacts(
        ctx,
        matches.map((m) => m.entity.id),
      );

      return {
        matches: matches.map((m) => ({
          ref: ctx.draft.remember(m.entity),
          type: m.entity.type,
          name: m.entity.name,
          aliases: m.entity.aliases,
          matchType: m.matchType,
          similarity: m.similarity,
          currentFacts: factsById.get(m.entity.id) ?? [],
        })),
      };
    },
  };
}
