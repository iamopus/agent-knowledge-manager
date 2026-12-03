import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  deleteNote,
  getNote,
  ingestNote,
  listNotes,
  searchNotes,
} from '../../core/services/notesService.js';
import { notFound } from '../errors.js';
import { AGENT_LIMIT } from '../limits.js';
import {
  agentErrors,
  commonErrors,
  errorSchema,
  idParam,
  ingestSummarySchema,
  listNotesSchema,
  noteDetailsSchema,
  noteSourceSchema,
  searchNotesSchema,
} from '../schemas.js';

export const notesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/notes',
    {
      config: AGENT_LIMIT,
      schema: {
        summary: 'Create a note',
        body: z.object({
          content: z.string().min(1, 'content must not be empty').max(20_000),
          source: noteSourceSchema.default('api'),
          tags: z.array(z.string().min(1).max(64)).max(32).optional(),
        }),
        response: {
          201: ingestSummarySchema,
          409: errorSchema,
          422: errorSchema,
          ...agentErrors,
        },
      },
    },
    async (req, reply) => {
      const { content, source, tags } = req.body;
      const summary = await ingestNote({
        content,
        source,
        requestId: req.id,
        ...(tags ? { tags } : {}),
      });
      return reply.code(201).send(summary);
    },
  );

  app.get(
    '/notes',
    {
      schema: {
        summary: 'List notes, newest first',
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(100).default(20),
          offset: z.coerce.number().int().min(0).default(0),
        }),
        response: { 200: listNotesSchema, ...commonErrors },
      },
    },
    async (req) => listNotes(req.query),
  );

  app.get(
    '/notes/:id',
    {
      schema: {
        summary: 'One note with its entities and facts',
        params: idParam,
        response: { 200: noteDetailsSchema, 404: errorSchema, ...commonErrors },
      },
    },
    async (req) => {
      const note = await getNote(req.params.id);
      if (!note) throw notFound('Note not found');
      return note;
    },
  );

  app.delete(
    '/notes/:id',
    {
      schema: {
        summary: 'Delete a note, its facts, and entities that appear nowhere else',
        params: idParam,
        response: { 204: z.null(), 404: errorSchema, ...commonErrors },
      },
    },
    async (req, reply) => {
      if (!(await deleteNote(req.params.id))) throw notFound('Note not found');
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/notes/search',
    {
      config: AGENT_LIMIT,
      schema: {
        summary: 'Search notes by meaning',
        body: z.object({
          query: z.string().min(1).max(2_000),
          limit: z.number().int().min(1).max(50).default(10),
        }),
        response: { 200: searchNotesSchema, ...agentErrors },
      },
    },
    async (req) => ({ items: await searchNotes(req.body) }),
  );
};
