import type { AgentTool } from '../../llm/agentLoop.js';
import type { QueryContext } from './context.js';
import { makeSemanticSearchNotesTool } from './semanticSearchNotes.js';
import { makeSemanticSearchEntitiesTool } from './semanticSearchEntities.js';
import { makeGetEntityTool } from './getEntity.js';
import { makeGetFactsAboutTool } from './getFactsAbout.js';
import { makeListRecentNotesTool } from './listRecentNotes.js';

export function createQueryTools(ctx: QueryContext): Record<string, AgentTool> {
  return {
    semantic_search_notes: makeSemanticSearchNotesTool(ctx),
    semantic_search_entities: makeSemanticSearchEntitiesTool(ctx),
    get_entity: makeGetEntityTool(ctx),
    get_facts_about: makeGetFactsAboutTool(ctx),
    list_recent_notes: makeListRecentNotesTool(ctx),
  };
}
