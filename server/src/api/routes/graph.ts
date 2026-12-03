import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { entitiesRepo } from '../../core/db/repositories/entitiesRepo.js';
import { factsRepo } from '../../core/db/repositories/factsRepo.js';
import { commonErrors, graphSchema } from '../schemas.js';

const DEFAULT_USER_ID = 1;

export const graphRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/graph',
    { schema: { summary: 'Graph data', response: { 200: graphSchema, ...commonErrors } } },
    async () => {
      const [entities, facts] = await Promise.all([
        entitiesRepo.listAll(DEFAULT_USER_ID),
        factsRepo.getAll(DEFAULT_USER_ID),
      ]);
      return { entities, facts };
    },
  );
};
