import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { entitiesRepo } from '../../core/db/repositories/entitiesRepo.js';
import { factsRepo } from '../../core/db/repositories/factsRepo.js';
import { notFound } from '../errors.js';
import {
  commonErrors,
  entityTypeSchema,
  entityWithFactsSchema,
  errorSchema,
  idParam,
  listEntitiesSchema,
} from '../schemas.js';

const DEFAULT_USER_ID = 1;

export const entitiesRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/entities',
    {
      schema: {
        summary: 'List entities',
        querystring: z.object({
          type: entityTypeSchema.optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        }),
        response: { 200: listEntitiesSchema, ...commonErrors },
      },
    },
    async (req) => {
      const { type, limit, offset } = req.query;
      const { items, total } = await entitiesRepo.list({
        userId: DEFAULT_USER_ID,
        limit,
        offset,
        ...(type ? { type } : {}),
      });
      return { items, total, limit, offset };
    },
  );

  app.get(
    '/entities/:id',
    {
      schema: {
        summary: 'An entity and its facts',
        params: idParam,
        response: { 200: entityWithFactsSchema, 404: errorSchema, ...commonErrors },
      },
    },
    async (req) => {
      const { id } = req.params;
      const entity = await entitiesRepo.findById(id, DEFAULT_USER_ID);
      if (!entity) throw notFound('Entity not found');
      const facts = await factsRepo.getFactsAbout(id, DEFAULT_USER_ID);
      return { entity, facts };
    },
  );
};
