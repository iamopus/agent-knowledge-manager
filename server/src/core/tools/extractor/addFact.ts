import { z } from 'zod';
import type { Fact } from '@pkm/shared';
import type { AgentTool } from '../../llm/agentLoop.js';
import type { ExtractorContext } from './context.js';

const isSet = (v: unknown): boolean => v !== undefined && v !== null;

const inputSchema = z
  .object({
    subjectRef: z.string(),
    predicate: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[\p{L}0-9_]+$/u, 'predicate must be in snake_case'),
    objectValue: z.unknown().optional(),
    objectRef: z.string().nullish(),
    confidence: z.number().min(0).max(1).optional(),
    occurredOn: z.iso.date('occurredOn must be a YYYY-MM-DD date').nullish(),
    replaces: z.array(z.string()).max(20).nullish(),
  })
  .refine(
    (v) => isSet(v.objectValue) !== isSet(v.objectRef),
    'Exactly one of objectValue / objectRef is required',
  );

/** Adds a fact to the draft. The source of the fact is the current note. */
export function makeAddFactTool(ctx: ExtractorContext): AgentTool {
  return {
    schema: {
      name: 'add_fact',
      description:
        'Records one fact about an entity. Exactly one of the two is required: ' +
        'objectValue (a value) or objectRef (another entity). ' +
        'Take refs from find_entity and upsert_entity results.',
      input_schema: {
        type: 'object',
        properties: {
          subjectRef: { type: 'string', description: 'ref of the entity the fact is about' },
          predicate: {
            type: 'string',
            description: 'Predicate in snake_case: "drinks", "works_at"',
          },
          objectValue: { description: 'The value: an object, a string, a number' },
          objectRef: { type: 'string', description: 'ref of another entity' },
          confidence: {
            type: 'number',
            description: 'Confidence 0..1. 1: stated directly, 0.5..0.8: implied',
          },
          occurredOn: {
            type: 'string',
            description: 'Date of the event, YYYY-MM-DD, only if it is clear',
          },
          replaces: {
            type: 'array',
            items: { type: 'string' },
            description: 'refs of facts from currentFacts that this note makes no longer true',
          },
        },
        required: ['subjectRef', 'predicate'],
      },
    },
    handler: async (rawInput: unknown) => {
      const input = inputSchema.parse(rawInput);
      const added = ctx.draft.addFact({
        subjectRef: input.subjectRef,
        predicate: input.predicate,
        ...(isSet(input.objectValue)
          ? { objectValue: input.objectValue as NonNullable<Fact['objectValue']> }
          : {}),
        ...(input.objectRef ? { objectRef: input.objectRef } : {}),
        confidence: input.confidence ?? 1,
        occurredOn: input.occurredOn ?? null,
        replaces: input.replaces ?? [],
      });
      return added ? { ok: true } : { ok: true, note: 'This fact is already recorded' };
    },
  };
}
