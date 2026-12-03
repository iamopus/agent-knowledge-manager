import { z } from 'zod';
import type { AgentTool } from '../../llm/agentLoop.js';
import { toLocalTime } from '../../time.js';
import type { QueryContext } from './context.js';
import { notesRepo } from '../../db/repositories/notesRepo.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const inputSchema = z.object({
  limit: z.number().int().min(1).max(20).optional(),
  days: z.number().int().min(1).max(365).optional(),
});

export function makeListRecentNotesTool(ctx: QueryContext): AgentTool {
  return {
    schema: {
      name: 'list_recent_notes',
      description:
        "List the user's latest notes, newest first. " +
        'Use it for questions such as "what have I written recently", "latest notes", "what happened this week".',
      input_schema: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: 'How many notes to return (default 10, maximum 20)',
          },
          days: {
            type: 'number',
            description: 'Only notes from the last N days (optional)',
          },
        },
        required: [],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);
      const notes = await notesRepo.listRecent({
        userId: ctx.userId,
        limit: input.limit ?? 10,
        ...(input.days !== undefined
          ? { since: new Date(ctx.now.getTime() - input.days * DAY_MS) }
          : {}),
      });
      for (const n of notes) ctx.seenNotes.add(n.id);
      return notes.map((n) => ({
        noteId: n.id,
        content: n.content,
        createdAt: toLocalTime(n.createdAt),
        tags: n.tags,
      }));
    },
  };
}
