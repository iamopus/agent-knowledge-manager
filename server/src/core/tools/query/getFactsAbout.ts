import { z } from 'zod';
import type { AgentTool } from '../../llm/agentLoop.js';
import { toLocalTime } from '../../time.js';
import type { QueryContext } from './context.js';
import { entitiesRepo } from '../../db/repositories/entitiesRepo.js';
import { factsRepo } from '../../db/repositories/factsRepo.js';

const inputSchema = z.object({
  entity_id: z.number().int().positive(),
});

export function makeGetFactsAboutTool(ctx: QueryContext): AgentTool {
  return {
    schema: {
      name: 'get_facts_about',
      description:
        'Get all facts about an entity: what is known about it (preferences, habits, relations). ' +
        'Takes entity_id from semantic_search_entities. ' +
        'Every fact has a subject (who it is about) and an object. The entity can be either: ' +
        'for a place, this includes facts about the people connected with it. ' +
        'status "outdated" means it used to be true but has changed.',
      input_schema: {
        type: 'object',
        properties: {
          entity_id: {
            type: 'number',
            description: 'Entity id (from semantic_search_entities or get_entity results)',
          },
        },
        required: ['entity_id'],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);

      const [entity, facts] = await Promise.all([
        entitiesRepo.findById(input.entity_id, ctx.userId),
        factsRepo.getFactsAbout(input.entity_id, ctx.userId),
      ]);

      if (!entity) return { error: `Entity with id=${input.entity_id} not found` };

      for (const f of facts) ctx.seenNotes.add(f.sourceNoteId);

      return {
        entity: {
          id: entity.id,
          type: entity.type,
          name: entity.name,
          aliases: entity.aliases,
        },
        facts: facts.map((f) => ({
          id: f.id,
          status: f.supersededById === null ? 'current' : 'outdated',
          subject: { id: f.subjectId, name: f.subjectName },
          predicate: f.predicate,
          object:
            f.objectEntityId !== null
              ? { id: f.objectEntityId, name: f.objectEntityName }
              : f.objectValue,
          occurredOn: f.occurredOn,
          confidence: f.confidence,
          sourceNoteId: f.sourceNoteId,
          createdAt: toLocalTime(f.createdAt),
        })),
      };
    },
  };
}
