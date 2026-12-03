import { z } from 'zod';
import type { AgentTool } from '../../llm/agentLoop.js';
import { toLocalTime } from '../../time.js';
import type { QueryContext } from './context.js';
import { entitiesRepo } from '../../db/repositories/entitiesRepo.js';

const inputSchema = z.object({
  id: z.number().int().positive(),
});

export function makeGetEntityTool(ctx: QueryContext): AgentTool {
  return {
    schema: {
      name: 'get_entity',
      description:
        'Get the details of one entity by id: name, type, aliases. ' +
        'Use it to check what the entity is before getting facts about it.',
      input_schema: {
        type: 'object',
        properties: {
          id: {
            type: 'number',
            description: 'Entity id (from semantic_search_entities results)',
          },
        },
        required: ['id'],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);
      const entity = await entitiesRepo.findById(input.id, ctx.userId);
      if (!entity) return { error: `Entity with id=${input.id} not found` };
      return {
        id: entity.id,
        type: entity.type,
        name: entity.name,
        aliases: entity.aliases,
        createdAt: toLocalTime(entity.createdAt),
      };
    },
  };
}
