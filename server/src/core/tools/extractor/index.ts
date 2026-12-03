import type { AgentTool } from '../../llm/agentLoop.js';
import { makeAddFactTool } from './addFact.js';
import type { ExtractorContext } from './context.js';
import { makeFindEntityTool } from './findEntity.js';
import { makeSaveNoteTool } from './saveNote.js';
import { makeUpsertEntityTool } from './upsertEntity.js';

export function createExtractorTools(ctx: ExtractorContext): Record<string, AgentTool> {
  return {
    save_note: makeSaveNoteTool(ctx),
    find_entity: makeFindEntityTool(ctx),
    upsert_entity: makeUpsertEntityTool(ctx),
    add_fact: makeAddFactTool(ctx),
  };
}

export type { ExtractorContext } from './context.js';
