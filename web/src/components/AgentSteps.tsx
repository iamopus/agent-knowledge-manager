import type { AgentStep } from '@pkm/shared';
import { plural } from '../format';

/** A step that is still running does not know its result. */
export type LiveStep = Pick<AgentStep, 'id' | 'tool' | 'input'> & Partial<AgentStep>;

const LABELS: Record<string, string> = {
  save_note: 'Decided to save the note',
  find_entity: 'Checked if it is already known',
  upsert_entity: 'Added or extended an entity',
  add_fact: 'Recorded a fact',
  semantic_search_notes: 'Searched notes by meaning',
  semantic_search_entities: 'Searched entities by meaning',
  get_entity: 'Opened an entity',
  get_facts_about: 'Read the facts',
  list_recent_notes: 'Looked at recent notes',
};

/** The main part of the input in one line. */
function brief(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const { query, name, predicate, entity_id, id } = input as Record<string, unknown>;
  const value = query ?? name ?? predicate ?? entity_id ?? id;
  if (value === undefined) return '';
  return typeof value === 'number' ? `#${value}` : `"${String(value)}"`;
}

const json = (value: unknown): string => JSON.stringify(value, null, 2) ?? '';

interface Props {
  steps: readonly LiveStep[];
  /** The agent is still working. */
  running?: boolean;
}

export function AgentSteps({ steps, running = false }: Props) {
  if (steps.length === 0) return null;
  return (
    <details className="steps" open={running}>
      <summary>The agent took {plural(steps.length, 'step', 'steps')}</summary>
      <ol>
        {steps.map((step) => (
          <li key={step.id}>
            <details>
              <summary>
                <span className={`step-state ${state(step)}`}>{STATE_TEXT[state(step)]}</span>
                {LABELS[step.tool] ?? step.tool} {brief(step.input)}
                {step.ms !== undefined && <span className="muted small"> {step.ms} ms</span>}
              </summary>
              <p className="muted small">
                Tool <code>{step.tool}</code>. Input:
              </p>
              <pre tabIndex={0} aria-label="Tool input">
                {json(step.input)}
              </pre>
              {state(step) !== 'running' && (
                <>
                  <p className="muted small">Result:</p>
                  <pre tabIndex={0} aria-label="Tool result">
                    {step.ok ? json(step.output) : step.error}
                  </pre>
                </>
              )}
            </details>
          </li>
        ))}
      </ol>
    </details>
  );
}

type State = 'running' | 'ok' | 'failed';

const STATE_TEXT: Record<State, string> = { running: 'running', ok: 'done', failed: 'error' };

const state = (step: LiveStep): State =>
  step.ok === undefined ? 'running' : step.ok ? 'ok' : 'failed';
