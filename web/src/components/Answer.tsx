import { citedNoteIds, splitByCitations, type AnswerSource } from '@pkm/shared';
import { formatDateTime } from '../format';
import { links } from '../router';

interface Props {
  text: string;
  sources: readonly AnswerSource[];
  streaming: boolean;
}

/** A reference can arrive in parts: hide an unfinished tail such as "[#1" for now. */
const hidePartialCitation = (text: string): string => text.replace(/\s?\[(#\d*)?$/, '');

/** Database ids mean nothing to a person, so we show 1, 2, 3. */
export function Answer({ text, sources, streaming }: Props) {
  const visible = streaming ? hidePartialCitation(text) : text;
  const order = citedNoteIds(visible);

  return (
    <>
      <p className="answer-text">
        {splitByCitations(visible).map((part, i) =>
          typeof part === 'string' ? (
            part
          ) : (
            <a
              key={i}
              className="citation"
              href={links.note(part.noteId)}
              aria-label={`Source ${order.indexOf(part.noteId) + 1}`}
            >
              {order.indexOf(part.noteId) + 1}
            </a>
          ),
        )}
      </p>
      {sources.length > 0 && (
        <div className="sources">
          <h2 className="small muted">Sources</h2>
          <ol>
            {sources.map((s) => (
              <li key={s.noteId}>
                <a href={links.note(s.noteId)}>{s.content}</a>
                <span className="muted small"> {formatDateTime(s.createdAt)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}
