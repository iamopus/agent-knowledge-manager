import { useEffect, useState } from 'react';
import type { GetNoteResponse } from '@pkm/shared';
import { errorText, fetchNote } from '../api';
import { FactList } from '../components/FactList';
import { NoteCard } from '../components/NoteCard';
import { Spinner } from '../components/Spinner';
import { links } from '../router';

export function NotePage({ id }: { id: number }) {
  const [note, setNote] = useState<GetNoteResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchNote(id)
      .then(setNote)
      .catch((err: unknown) => setError(errorText(err)));
  }, [id]);

  return (
    <>
      <p>
        <a href={links.notes}>← All notes</a>
      </p>
      <h1>Note</h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!note && !error && <Spinner text="Loading the note…" />}
      {note && (
        <>
          <NoteCard
            note={note}
            onDeleted={() => {
              location.hash = links.notes;
            }}
          />
          <section aria-labelledby="facts-title">
            <h2 id="facts-title" className="section-title">
              Facts from this note
            </h2>
            {note.facts.length > 0 ? (
              <FactList facts={note.facts} showSource={false} />
            ) : (
              <p className="empty">No facts</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
