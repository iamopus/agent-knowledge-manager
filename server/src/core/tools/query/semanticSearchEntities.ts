import { z } from 'zod';
import type { AgentTool } from '../../llm/agentLoop.js';
import type { QueryContext } from './context.js';
import { embed } from '../../embeddings/voyage.js';
import { entitiesRepo } from '../../db/repositories/entitiesRepo.js';

const entityTypeSchema = z.enum(['person', 'place', 'thing', 'concept']);

const inputSchema = z.object({
  query: z.string().min(1).max(200),
  type: entityTypeSchema.optional(),
  limit: z.number().int().min(1).max(10).optional(),
});

export function makeSemanticSearchEntitiesTool(ctx: QueryContext): AgentTool {
  return {
    schema: {
      name: 'semantic_search_entities',
      description:
        'Semantic search over entities (people, places, objects, concepts). ' +
        'Use it as the first step when the question is about a specific person, place or object. ' +
        'Returns entities with their ids: use the id for get_facts_about.',
      input_schema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Name or description to look for (for example, "Sveta", "Aroma coffee shop")',
          },
          type: {
            type: 'string',
            enum: ['person', 'place', 'thing', 'concept'],
            description: 'Optional filter by entity type, makes the search more precise',
          },
          limit: {
            type: 'number',
            description: 'Maximum number of results (default 5)',
          },
        },
        required: ['query'],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);
      const queryEmbedding = await embed(input.query, 'query');
      const results = await entitiesRepo.semanticSearch({
        userId: ctx.userId,
        queryEmbedding,
        ...(input.type !== undefined ? { type: input.type } : {}),
        limit: input.limit ?? 5,
      });
      return results.map((r) => ({
        id: r.entity.id,
        type: r.entity.type,
        name: r.entity.name,
        aliases: r.entity.aliases,
        similarity: r.similarity,
      }));
    },
  };
}
