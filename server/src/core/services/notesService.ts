import type {
  GetNoteResponse,
  IngestSummary,
  ListNotesResponse,
  NoteSource,
  SearchNotesResultItem,
} from '@pkm/shared';
import { embed } from '../embeddings/voyage.js';
import { factsRepo } from '../db/repositories/factsRepo.js';
import { notesRepo } from '../db/repositories/notesRepo.js';
import { extractFromNote } from '../extractor/extractorAgent.js';

const DEFAULT_USER_ID = 1;

export interface IngestNoteInput {
  content: string;
  source: NoteSource;
  tags?: string[];
  userId?: number;
  requestId?: string;
}

/**
 * Runs the extractor agent, which builds the note, entities and facts
 * with the tools save_note, find_entity, upsert_entity and add_fact.
 * Returns an IngestSummary.
 */
export async function ingestNote(input: IngestNoteInput): Promise<IngestSummary> {
  return extractFromNote({
    userId: input.userId ?? DEFAULT_USER_ID,
    content: input.content,
    source: input.source,
    ...(input.tags ? { tags: input.tags } : {}),
    ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
  });
}

export interface SearchNotesInput {
  query: string;
  limit?: number;
  userId?: number;
}

export async function searchNotes(input: SearchNotesInput): Promise<SearchNotesResultItem[]> {
  const userId = input.userId ?? DEFAULT_USER_ID;
  const limit = input.limit ?? 10;
  const queryEmbedding = await embed(input.query, 'query');
  return notesRepo.semanticSearch({ userId, queryEmbedding, limit });
}

export interface ListNotesInput {
  limit?: number;
  offset?: number;
  userId?: number;
}

export async function listNotes(input: ListNotesInput = {}): Promise<ListNotesResponse> {
  const userId = input.userId ?? DEFAULT_USER_ID;
  const limit = input.limit ?? 20;
  const offset = input.offset ?? 0;
  const { items, total } = await notesRepo.list({ userId, limit, offset });
  return { items, total, limit, offset };
}

export async function getNote(
  id: number,
  userId: number = DEFAULT_USER_ID,
): Promise<GetNoteResponse | null> {
  const note = await notesRepo.findById(id, userId);
  return note && { ...note, facts: await factsRepo.findBySourceNote(id, userId) };
}

export async function deleteNote(id: number, userId: number = DEFAULT_USER_ID): Promise<boolean> {
  return notesRepo.delete(id, userId);
}
