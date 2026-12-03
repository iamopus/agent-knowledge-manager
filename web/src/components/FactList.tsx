import type { NamedFact } from '@pkm/shared';
import { formatDay, formatObject, formatPredicate } from '../format';
import { links } from '../router';

interface Props {
  facts: readonly NamedFact[];
  /** The link to the note is not needed on the page of that note. */
  showSource?: boolean;
}

export function FactList({ facts, showSource = true }: Props) {
  return (
    <ul className="facts">
      {facts.map((f) => (
        <li key={f.id} className={f.supersededById === null ? 'fact' : 'fact outdated'}>
          <span className="fact-text">
            <strong>{f.subjectName}</strong>{' '}
            <span className="predicate">{formatPredicate(f.predicate)}</span> {formatObject(f)}
          </span>
          <span className="muted small">
            {f.supersededById !== null && 'No longer true. '}
            {f.occurredOn && `${formatDay(f.occurredOn)}. `}
            {f.confidence < 1 && `Confidence ${Math.round(f.confidence * 100)}%. `}
            {showSource && <a href={links.note(f.sourceNoteId)}>From a note</a>}
          </span>
        </li>
      ))}
    </ul>
  );
}
