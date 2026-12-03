// Domain types and API request/response shapes.
// Grouped by milestone:
//   M2 — Note, Tag, NoteSource + endpoints for /api/notes and /api/notes/search
//   M3 — Entity, EntityType, Fact, IngestSummary
//
// The single source of truth for the data that travels between the server and the website.

// ── M2 ────────────────────────────────────────────────────────────────────────

export type NoteSource = 'telegram' | 'web' | 'api';

export interface Note {
  id: number;
  userId: number;
  content: string;
  source: NoteSource;
  embeddingModel: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
  tags: string[]; // tag names (an empty array if there are none)
}

/** An entity in short form: for links from a note. */
export interface EntityRef {
  id: number;
  type: EntityType;
  name: string;
}

/** A note and the entities it mentions. */
export interface NoteWithEntities extends Note {
  entities: EntityRef[];
}

export interface Tag {
  id: number;
  userId: number;
  name: string;
  createdAt: string; // ISO
}

// POST /api/notes returns an IngestSummary (note + entities + facts).
export interface CreateNoteRequest {
  content: string;
  source?: NoteSource; // the server uses 'api' by default
  tags?: string[];
}

// CreateNoteResponse is defined below as an alias of IngestSummary (see section M3).

// GET /api/notes?limit=&offset=
export interface ListNotesQuery {
  limit?: number;
  offset?: number;
}

export interface ListNotesResponse {
  items: NoteWithEntities[];
  total: number;
  limit: number;
  offset: number;
}

// GET /api/notes/:id
export interface GetNoteResponse extends NoteWithEntities {
  facts: NamedFact[];
}

// POST /api/notes/search
export interface SearchNotesRequest {
  query: string;
  limit?: number;
}

export interface SearchNotesResultItem {
  note: Note;
  similarity: number; // [0,1], higher is closer
}

export interface SearchNotesResponse {
  items: SearchNotesResultItem[];
}

// ── M3 ────────────────────────────────────────────────────────────────────────

export type EntityType = 'person' | 'place' | 'thing' | 'concept';

export interface Entity {
  id: number;
  userId: number;
  type: EntityType;
  name: string;
  aliases: string[];
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

/**
 * A candidate found by find_entity / findSimilar.
 * `matchType` shows HOW it was found, and the agent decides based on that:
 *   - 'exact':    the name is the same (ignoring case). Safe to use.
 *   - 'alias':    found in the aliases of another entity. Almost always the same one.
 *   - 'semantic': by embedding only. similarity is from 0.80 to 1.0.
 *                 0.92+: most likely the same object; 0.80–0.92: a grey area.
 */
export type EntityMatchType = 'exact' | 'alias' | 'semantic';

export interface EntityMatch {
  entity: Entity;
  matchType: EntityMatchType;
  similarity: number; // [0,1]; 1.0 for exact and alias
}

/**
 * An atomic fact about an entity. Exactly one of object_value / object_entity_id is set.
 * - object_value (jsonb): an attribute, for example `{ "type": "latte", "milk": "lactose-free" }`
 * - object_entity_id: a relation between entities, for example Sveta → works_at → Acme
 *
 * predicate is in snake_case ("likes", "drinks"). See predicates.ts for the recommended list.
 */
export interface Fact {
  id: number;
  userId: number;
  subjectId: number;
  predicate: string;
  objectValue: Record<string, unknown> | string | number | boolean | null;
  objectEntityId: number | null;
  sourceNoteId: number;
  confidence: number; // [0,1]
  occurredOn: string | null; // YYYY-MM-DD, when it happened; null: date unknown
  supersededById: number | null; // which fact replaced this one; null: still true
  createdAt: string; // ISO
}

/** A fact with entity names: can be shown without extra requests. */
export interface NamedFact extends Fact {
  subjectName: string;
  objectEntityName: string | null;
}

/**
 * What the extractor agent returns after processing a note.
 * - noteId: id of the created note
 * - entities: ALL entities this note touched, both created and found.
 *             `created` tells whether the entity is new or existing
 * - facts: ALL facts added by this note
 * - replacedFacts: old facts that are no longer true
 * - steps: which tools the agent called
 */
export interface IngestSummary {
  noteId: number;
  note: Note;
  entities: Array<{ entity: Entity; created: boolean }>;
  facts: NamedFact[];
  replacedFacts: NamedFact[];
  steps: AgentStep[];
}

/** One tool call by the agent. */
export interface AgentStep {
  id: string;
  tool: string;
  input: unknown;
  output: unknown;
  ok: boolean;
  error?: string | undefined;
  ms: number;
}

/** Returned by POST /api/notes. */
export type CreateNoteResponse = IngestSummary;

// API: /api/entities
export interface ListEntitiesQuery {
  type?: EntityType;
  limit?: number;
  offset?: number;
}

export interface ListEntitiesResponse {
  items: Entity[];
  total: number;
  limit: number;
  offset: number;
}

export interface GetEntityResponse {
  entity: Entity;
  facts: NamedFact[];
}

// GET /api/graph
export interface GraphData {
  entities: Entity[];
  facts: NamedFact[];
}

// ── M4 ────────────────────────────────────────────────────────────────────────

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// POST /api/ask and /api/ask/stream
export interface AskQuestionRequest {
  question: string;
  /** Earlier chat messages, so the agent understands follow-up questions. */
  history?: ChatMessage[];
}

/** A note the answer refers to. */
export interface AnswerSource {
  noteId: number;
  content: string;
  createdAt: string; // ISO
}

export interface AskQuestionResponse {
  /** Note references are right in the text: "Latte [#12]", where 12 is the note id. */
  answer: string;
  sources: AnswerSource[];
  steps: AgentStep[];
}

/** Events of POST /api/ask/stream. The last one is always done or error. */
export type AskEvent =
  /** The next piece of the answer */
  | { type: 'text'; delta: string }
  /** The previous text was not the answer but a thought before a tool call */
  | { type: 'reset' }
  | { type: 'tool_start'; id: string; tool: string; input: unknown }
  | { type: 'tool_end'; step: AgentStep }
  | ({ type: 'done' } & AskQuestionResponse)
  | ({ type: 'error' } & ApiErrorResponse['error']);

// Any API error
export interface ApiErrorResponse {
  error: {
    /** Code for programs: validation_error, unauthorized, not_found and others */
    code: string;
    /** Text for people */
    message: string;
    /** Which fields are wrong, only for validation_error */
    details?: Array<{ path: string; message: string }> | undefined;
  };
}
