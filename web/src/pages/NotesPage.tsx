import { useCallback, useEffect, useState } from 'react';
import type { IngestSummary, NoteWithEntities } from '@pkm/shared';
import { errorText, fetchNotes } from '../api';
import { AddNoteForm } from '../components/AddNoteForm';
import { NoteCard } from '../components/NoteCard';
import { Spinner } from '../components/Spinner';
import { plural } from '../format';

export function NotesPage() {
  const [notes, setNotes] = useState<NoteWithEntities[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback((offset: number) => {
    setLoading(true);
    setError('');
    fetchNotes(offset)
      .then((page) => {
        setTotal(page.total);
        setNotes((old) => {
          if (offset === 0) return page.items;
          // New notes may appear while scrolling: never show the same one twice.
          const known = new Set(old.map((n) => n.id));
          return [...old, ...page.items.filter((n) => !known.has(n.id))];
        });
      })
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => load(0), [load]);

  const added = ({ note, entities }: IngestSummary) => {
    const refs = entities.map(({ entity: { id, type, name } }) => ({ id, type, name }));
    setNotes((old) => [{ ...note, entities: refs }, ...old]);
    setTotal((n) => n + 1);
  };

  const removed = (id: number) => {
    setNotes((old) => old.filter((n) => n.id !== id));
    setTotal((n) => n - 1);
  };

  return (
    <>
      <h1 className="visually-hidden">Notes</h1>
      <AddNoteForm onAdded={added} />

      <section aria-labelledby="feed-title">
        <h2 id="feed-title" className="section-title">
          {total > 0 ? plural(total, 'note', 'notes') : 'Notes'}
        </h2>
        {notes.map((note) => (
          <NoteCard key={note.id} note={note} onDeleted={() => removed(note.id)} />
        ))}
        {!loading && !error && notes.length === 0 && (
          <p className="empty">
            Nothing here yet. Write your first note, for example about meeting a friend.
          </p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}{' '}
            <button type="button" className="button" onClick={() => load(notes.length)}>
              Try again
            </button>
          </p>
        )}
        {loading && <Spinner text="Loading notes…" />}
        {!loading && !error && notes.length < total && (
          <button type="button" className="button wide-button" onClick={() => load(notes.length)}>
            Show more
          </button>
        )}
      </section>
    </>
  );
}
