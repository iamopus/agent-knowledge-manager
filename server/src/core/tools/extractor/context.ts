import { z } from 'zod';
import type { IngestDraft } from '../../extractor/ingestDraft.js';

export interface ExtractorContext {
  userId: number;
  draft: IngestDraft;
}

export const ENTITY_TYPES = ['person', 'place', 'thing', 'concept'] as const;
export const entityTypeSchema = z.enum(ENTITY_TYPES);
