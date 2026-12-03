import { z } from 'zod';
import type { AgentTool } from '../../llm/agentLoop.js';
import { toLocalTime } from '../../time.js';
import type { QueryContext } from './context.js';
import { embed } from '../../embeddings/voyage.js';
import { notesRepo } from '../../db/repositories/notesRepo.js';

const inputSchema = z.object({
  query: z.string().min(1).max(500),
  limit: z.number().int().min(1).max(20).optional(),
});

export function makeSemanticSearchNotesTool(ctx: QueryContext): AgentTool {
  return {
    schema: {
      name: 'semantic_search_notes',
      description:
        "Semantic search over the user's notes. Use it to find events, context and mentions, " +
        'when you need the raw text of the notes. Returns notes sorted ' +
        'by relevance.',
      input_schema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search query in natural language',
          },
          limit: {
            type: 'number',
            description: 'Maximum number of results (default 5, maximum 20)',
          },
        },
        required: ['query'],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);
      const queryEmbedding = await embed(input.query, 'query');
      const results = await notesRepo.semanticSearch({
        userId: ctx.userId,
        queryEmbedding,
        limit: input.limit ?? 5,
      });
      for (const r of results) ctx.seenNotes.add(r.note.id);
      return results.map((r) => ({
        noteId: r.note.id,
        content: r.note.content,
        similarity: r.similarity,
        createdAt: toLocalTime(r.note.createdAt),
        tags: r.note.tags,
      }));
    },
  };
}
