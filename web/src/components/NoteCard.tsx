import { useState } from 'react';
import type { NoteWithEntities } from '@pkm/shared';
import { deleteNote, errorText } from '../api';
import { formatDateTime } from '../format';
import { links } from '../router';
import { ConfirmDialog } from './ConfirmDialog';
import { EntityChips } from './EntityChips';

const SOURCE_NAMES: Record<NoteWithEntities['source'], string> = {
  web: 'website',
  telegram: 'Telegram',
  api: 'API',
};

interface Props {
  note: NoteWithEntities;
  onDeleted: () => void;
}

export function NoteCard({ note, onDeleted }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const remove = () => {
    setConfirming(false);
    setDeleting(true);
    setError('');
    deleteNote(note.id)
      .then(onDeleted)
      .catch((err: unknown) => {
        setError(errorText(err));
        setDeleting(false);
      });
  };

  return (
    <article className="card note" aria-busy={deleting}>
      <p className="note-text">{note.content}</p>
      <EntityChips entities={note.entities} />
      {note.tags.length > 0 && (
        <p className="muted small">{note.tags.map((t) => `#${t}`).join(' ')}</p>
      )}
      <footer className="row between muted small">
        <a href={links.note(note.id)}>
          <time dateTime={note.createdAt}>{formatDateTime(note.createdAt)}</time>
        </a>
        <span className="row">
          {SOURCE_NAMES[note.source]}
          <button
            type="button"
            className="button quiet"
            disabled={deleting}
            onClick={() => setConfirming(true)}
          >
            {deleting ? 'Deleting…' : 'Delete'}
          </button>
        </span>
      </footer>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {confirming && (
        <ConfirmDialog
          title="Delete this note?"
          text="Its facts will be deleted too, and so will entities no other note mentions. This cannot be undone."
          confirmLabel="Delete"
          onConfirm={remove}
          onCancel={() => setConfirming(false)}
        />
      )}
    </article>
  );
}
