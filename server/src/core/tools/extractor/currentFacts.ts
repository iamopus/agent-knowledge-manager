import { factsRepo } from '../../db/repositories/factsRepo.js';
import { toLocalDate } from '../../time.js';
import type { ExtractorContext } from './context.js';

const MAX_FACTS_PER_ENTITY = 20;

/** What is already known about the entities. The agent can replace an outdated fact by its ref. */
export async function describeCurrentFacts(
  ctx: ExtractorContext,
  entityIds: readonly number[],
): Promise<Map<number, unknown[]>> {
  const facts = await factsRepo.getCurrentBySubjects(entityIds, ctx.userId, MAX_FACTS_PER_ENTITY);
  const bySubject = new Map<number, unknown[]>();
  for (const f of facts) {
    const list = bySubject.get(f.subjectId) ?? [];
    list.push({
      ref: ctx.draft.rememberFact(f),
      predicate: f.predicate,
      object: f.objectEntityName ?? f.objectValue,
      occurredOn: f.occurredOn,
      recordedAt: toLocalDate(f.createdAt),
    });
    bySubject.set(f.subjectId, list);
  }
  return bySubject;
}
