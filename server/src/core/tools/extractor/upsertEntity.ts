import { z } from 'zod';
import { entitiesRepo } from '../../db/repositories/entitiesRepo.js';
import type { EntityDraft } from '../../extractor/ingestDraft.js';
import type { AgentTool } from '../../llm/agentLoop.js';
import { ENTITY_TYPES, entityTypeSchema, type ExtractorContext } from './context.js';
import { describeCurrentFacts } from './currentFacts.js';

const inputSchema = z.object({
  type: entityTypeSchema,
  name: z.string().trim().min(1).max(200),
  aliases: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  ref: z.string().optional(),
});

type Input = z.infer<typeof inputSchema>;

/** Adds an entity to the draft, or adds aliases to an existing one. */
export function makeUpsertEntityTool(ctx: ExtractorContext): AgentTool {
  async function findOrAdd(input: Input): Promise<EntityDraft> {
    if (input.ref !== undefined) {
      const draft = ctx.draft.resolve(input.ref);
      if (draft.type !== input.type) {
        throw new Error(
          `${input.ref} is "${draft.name}" of type ${draft.type}, not ${input.type}. Check the ref`,
        );
      }
      return draft;
    }

    const matches = await entitiesRepo.findSimilar({
      userId: ctx.userId,
      name: input.name,
      type: input.type,
    });
    // Look at the draft again after await: a parallel call may have added the entity.
    const drafted = ctx.draft.findByName(input.type, input.name);
    if (drafted) return drafted;
    const match = matches[0];
    return match ? ctx.draft.addExisting(match.entity) : ctx.draft.addNew(input.type, input.name);
  }

  return {
    schema: {
      name: 'upsert_entity',
      description:
        'Adds an entity or extends an existing one and returns its ref. ' +
        'If find_entity found the same entity, pass its ref. ' +
        'The main name of an existing entity does not change: a new name becomes an alias.',
      input_schema: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: [...ENTITY_TYPES], description: 'Entity type' },
          name: { type: 'string', description: 'Name, for example "Svetlana" or "Aroma Kava"' },
          aliases: {
            type: 'array',
            items: { type: 'string' },
            description: 'Other names of this entity used in the note',
          },
          ref: { type: 'string', description: 'ref from find_entity if the entity was found' },
        },
        required: ['type', 'name'],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);
      const draft = await findOrAdd(input);
      ctx.draft.addNames(draft, [input.name, ...(input.aliases ?? [])]);
      // If the agent passed a ref, it has already seen these facts in find_entity.
      const known =
        draft.existing && input.ref === undefined
          ? await describeCurrentFacts(ctx, [draft.existing.id])
          : null;
      return {
        ref: draft.ref,
        name: draft.name,
        aliases: [...(draft.existing?.aliases ?? []), ...draft.newAliases],
        isNew: draft.existing === null,
        ...(known && draft.existing ? { currentFacts: known.get(draft.existing.id) ?? [] } : {}),
      };
    },
  };
}
