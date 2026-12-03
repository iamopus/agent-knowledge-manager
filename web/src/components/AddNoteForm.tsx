import { useState, type FormEvent, type KeyboardEvent } from 'react';
import type { IngestSummary } from '@pkm/shared';
import { createNote, errorText } from '../api';
import { plural } from '../format';
import { AgentSteps } from './AgentSteps';
import { EntityChips } from './EntityChips';
import { FactList } from './FactList';
import { Spinner } from './Spinner';

const MAX_LENGTH = 20_000;

export function AddNoteForm({ onAdded }: { onAdded: (summary: IngestSummary) => void }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<IngestSummary | null>(null);

  const save = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    setError('');
    setResult(null);
    try {
      const summary = await createNote(text);
      setText('');
      setResult(summary);
      onAdded(summary);
    } catch (err) {
      setError(errorText(err)); // the text stays in the field so it can be corrected
    } finally {
      setSaving(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void save();
  };

  return (
    <section className="card" aria-labelledby="add-title">
      <form onSubmit={submit} className="stack">
        <h2 id="add-title">
          <label htmlFor="note-text">New note</label>
        </h2>
        <textarea
          id="note-text"
          rows={4}
          maxLength={MAX_LENGTH}
          placeholder="Went to Aroma Kava with Sveta yesterday, she had a lactose-free latte"
          value={text}
          readOnly={saving}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="row between">
          <span className="muted small desktop-only">Ctrl + Enter to save</span>
          <button type="submit" className="button primary" disabled={saving || !text.trim()}>
            Save
          </button>
        </div>
      </form>

      <div aria-live="polite">
        {saving && (
          <Spinner text="The agent is reading the note. It usually takes a few seconds…" />
        )}
        {error && <p className="error">{error}</p>}
        {result && <Result summary={result} />}
      </div>
    </section>
  );
}

function Result({ summary }: { summary: IngestSummary }) {
  const { entities, facts, replacedFacts, steps } = summary;
  return (
    <div className="result stack">
      <p>
        Saved: {plural(entities.length, 'entity', 'entities')} and{' '}
        {plural(facts.length, 'fact', 'facts')}.
      </p>
      <EntityChips entities={entities.map((e) => e.entity)} />
      {facts.length > 0 && <FactList facts={facts} showSource={false} />}
      {replacedFacts.length > 0 && (
        <>
          <h3>No longer true</h3>
          <FactList facts={replacedFacts} />
        </>
      )}
      <AgentSteps steps={steps} />
    </div>
  );
}
