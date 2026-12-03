import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { LogController, type FastifyBaseLogger } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { config } from '../core/config.js';
import { query } from '../core/db/client.js';
import { logger } from '../core/logger.js';
import { requireToken } from './auth.js';
import { registerErrorHandlers } from './errors.js';
import { rateLimitError } from './limits.js';
import { askRoutes } from './routes/ask.js';
import { entitiesRoutes } from './routes/entities.js';
import { graphRoutes } from './routes/graph.js';
import { notesRoutes } from './routes/notes.js';

const WEB_DIST = fileURLToPath(new URL('../../../web/dist', import.meta.url));

export interface AppOptions {
  apiToken?: string;
  /** Requests per minute from one address. */
  rateLimitPerMinute?: number;
}

export async function buildApp(options: AppOptions = {}) {
  const apiToken = options.apiToken ?? config.API_TOKEN;

  const app = Fastify({
    loggerInstance: logger as FastifyBaseLogger,
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandlers(app);

  app.addHook('onResponse', (req, reply, done) => {
    req.log.info(
      {
        method: req.method,
        url: req.url,
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
      },
      'api.request',
    );
    done();
  });

  await app.register(rateLimit, {
    max: options.rateLimitPerMinute ?? 300,
    timeWindow: '1 minute',
    errorResponseBuilder: rateLimitError,
  });

  await app.register(swagger, {
    openapi: {
      info: { title: 'PKM API', version: '0.1.0' },
      components: { securitySchemes: { token: { type: 'http', scheme: 'bearer' } } },
      ...(apiToken ? { security: [{ token: [] }] } : {}),
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.get('/health', { schema: { hide: true } }, async (_req, reply) => {
    try {
      await query('SELECT 1');
      return reply.send({ status: 'ok', db: 'ok' });
    } catch (err) {
      app.log.error({ err }, '/health: db check failed');
      return reply.code(503).send({ status: 'degraded', db: 'down' });
    }
  });

  await app.register(
    async (api) => {
      if (apiToken) requireToken(api, apiToken);
      await api.register(notesRoutes);
      await api.register(entitiesRoutes);
      await api.register(graphRoutes);
      await api.register(askRoutes);
    },
    { prefix: '/api' },
  );

  // The built website. During development Vite serves it.
  if (existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, { root: WEB_DIST });
  }

  return app;
}
