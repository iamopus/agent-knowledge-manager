import { z } from 'zod';
import type { AgentTool } from '../../llm/agentLoop.js';
import type { ExtractorContext } from './context.js';

const inputSchema = z.object({
  tags: z.array(z.string().min(1).max(64)).max(32).optional(),
});

/**
 * The agent decides whether this is a note. It does not pass the text itself: the original
 * goes to the database, so the model cannot distort it.
 */
export function makeSaveNoteTool(ctx: ExtractorContext): AgentTool {
  return {
    schema: {
      name: 'save_note',
      description:
        "Confirms that the user's text is a note to save. " +
        'Do not pass the text: the original is saved. Call it once.',
      input_schema: {
        type: 'object',
        properties: {
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Tags, if the user wrote them in the text',
          },
        },
        required: [],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);
      ctx.draft.accept(input.tags);
      return { ok: true };
    },
  };
}
