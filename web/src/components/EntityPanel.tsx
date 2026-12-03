import { useEffect, useRef } from 'react';
import type { Entity, NamedFact } from '@pkm/shared';
import { plural, TYPE_NAME } from '../format';
import { FactList } from './FactList';

interface Props {
  /** null: the entity was deleted but a link to it remained. */
  entity: Entity | null;
  facts: readonly NamedFact[];
  onClose: () => void;
}

export function EntityPanel({ entity, facts, onClose }: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  // The panel opened, so move the focus: with a keyboard it is far away otherwise.
  useEffect(() => title.current?.focus({ preventScroll: true }), []);

  const about = facts.filter((f) => f.subjectId === entity?.id || f.objectEntityId === entity?.id);
  const current = about.filter((f) => f.supersededById === null);
  const outdated = about.filter((f) => f.supersededById !== null);

  return (
    <aside
      className="entity-panel"
      aria-labelledby="entity-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <button type="button" className="button quiet close" onClick={onClose} aria-label="Close">
        ×
      </button>
      <h2 id="entity-title" ref={title} tabIndex={-1}>
        {entity?.name ?? 'Not found'}
      </h2>
      {!entity && <p className="muted">This entity no longer exists.</p>}
      {entity && (
        <>
          <p className="row small">
            <span className={`chip ${entity.type}`}>{TYPE_NAME[entity.type]}</span>
            {entity.aliases.length > 0 && (
              <span className="muted">also: {entity.aliases.join(', ')}</span>
            )}
          </p>
          <h3>Facts</h3>
          {current.length > 0 ? <FactList facts={current} /> : <p className="muted">No facts</p>}
          {outdated.length > 0 && (
            <details>
              <summary>History: {plural(outdated.length, 'old fact', 'old facts')}</summary>
              <FactList facts={outdated} />
            </details>
          )}
        </>
      )}
    </aside>
  );
}
