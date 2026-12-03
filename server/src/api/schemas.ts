import { z } from 'zod';
import type {
  AgentStep,
  ApiErrorResponse,
  AskQuestionResponse,
  Entity,
  GetEntityResponse,
  GetNoteResponse,
  GraphData,
  IngestSummary,
  ListEntitiesResponse,
  ListNotesResponse,
  NamedFact,
  Note,
  SearchNotesResponse,
} from '@pkm/shared';

// The type z.ZodType<X> keeps each schema in line with its type from @pkm/shared.

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const noteSourceSchema = z.enum(['telegram', 'web', 'api']);
export const entityTypeSchema = z.enum(['person', 'place', 'thing', 'concept']);

const noteFields = z.object({
  id: z.number(),
  userId: z.number(),
  content: z.string(),
  source: noteSourceSchema,
  embeddingModel: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  tags: z.array(z.string()),
});

export const noteSchema: z.ZodType<Note> = noteFields;

const noteWithEntities = noteFields.extend({
  entities: z.array(z.object({ id: z.number(), type: entityTypeSchema, name: z.string() })),
});

export const entitySchema: z.ZodType<Entity> = z.object({
  id: z.number(),
  userId: z.number(),
  type: entityTypeSchema,
  name: z.string(),
  aliases: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const factSchema: z.ZodType<NamedFact> = z.object({
  id: z.number(),
  userId: z.number(),
  subjectId: z.number(),
  predicate: z.string(),
  objectValue: z.any().describe('The fact value: any JSON or null'),
  objectEntityId: z.number().nullable(),
  sourceNoteId: z.number(),
  confidence: z.number(),
  occurredOn: z.string().nullable(),
  supersededById: z.number().nullable().describe('Which fact replaced this one. null: still true'),
  createdAt: z.string(),
  subjectName: z.string(),
  objectEntityName: z.string().nullable(),
});

export const agentStepSchema: z.ZodType<AgentStep> = z.object({
  id: z.string(),
  tool: z.string(),
  input: z.any(),
  output: z.any(),
  ok: z.boolean(),
  error: z.string().optional(),
  ms: z.number(),
});

export const answerSchema: z.ZodType<AskQuestionResponse> = z.object({
  answer: z.string().describe('Note references are inside the text: [#12]'),
  sources: z.array(z.object({ noteId: z.number(), content: z.string(), createdAt: z.string() })),
  steps: z.array(agentStepSchema),
});

export const noteDetailsSchema: z.ZodType<GetNoteResponse> = noteWithEntities.extend({
  facts: z.array(factSchema),
});

export const ingestSummarySchema: z.ZodType<IngestSummary> = z.object({
  noteId: z.number(),
  note: noteSchema,
  entities: z.array(z.object({ entity: entitySchema, created: z.boolean() })),
  facts: z.array(factSchema),
  replacedFacts: z.array(factSchema),
  steps: z.array(agentStepSchema),
});

export const listNotesSchema: z.ZodType<ListNotesResponse> = z.object({
  items: z.array(noteWithEntities),
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
});

export const searchNotesSchema: z.ZodType<SearchNotesResponse> = z.object({
  items: z.array(z.object({ note: noteSchema, similarity: z.number() })),
});

export const listEntitiesSchema: z.ZodType<ListEntitiesResponse> = z.object({
  items: z.array(entitySchema),
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
});

export const entityWithFactsSchema: z.ZodType<GetEntityResponse> = z.object({
  entity: entitySchema,
  facts: z.array(factSchema),
});

export const graphSchema: z.ZodType<GraphData> = z.object({
  entities: z.array(entitySchema),
  facts: z.array(factSchema),
});

export const errorSchema: z.ZodType<ApiErrorResponse> = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .describe('Error');

/** Errors that any /api route can return. */
export const commonErrors = {
  400: errorSchema,
  401: errorSchema,
  429: errorSchema,
  500: errorSchema,
} as const;

/** Plus the errors of routes that call Claude and Voyage. */
export const agentErrors = { ...commonErrors, 502: errorSchema, 503: errorSchema } as const;
