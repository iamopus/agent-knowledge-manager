import type { AskEvent } from '@pkm/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { answerQuestion } from '../../core/query/queryAgent.js';
import { AGENT_LIMIT } from '../limits.js';
import { agentErrors, answerSchema } from '../schemas.js';
import { sendEvents } from '../sse.js';

const askBody = z.object({
  question: z.string().min(1, 'question must not be empty').max(2_000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(8_000),
      }),
    )
    .max(20)
    .refine((h) => h.length === 0 || h[0]?.role === 'user', 'the first message must be from user')
    .default([])
    .describe('Earlier chat messages'),
});

export const askRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/ask',
    {
      config: AGENT_LIMIT,
      schema: {
        summary: 'Answer a question from the knowledge base',
        body: askBody,
        response: { 200: answerSchema, ...agentErrors },
      },
    },
    async (req) => answerQuestion({ ...req.body, requestId: req.id }),
  );

  app.post(
    '/ask/stream',
    {
      config: AGENT_LIMIT,
      schema: {
        summary: 'The answer in parts, plus the agent steps',
        description:
          'text/event-stream events: text, reset, tool_start, tool_end. The last one is done or error.',
        body: askBody,
        response: { 200: z.any().describe('text/event-stream'), ...agentErrors },
      },
    },
    async (req, reply) =>
      sendEvents<AskEvent>(req, reply, async (emit, signal) => {
        const answer = await answerQuestion({
          ...req.body,
          requestId: req.id,
          onEvent: emit,
          signal,
        });
        emit({ type: 'done', ...answer });
      }),
  );
};
