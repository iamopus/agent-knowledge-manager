import type { EntityRef } from '@pkm/shared';
import { TYPE_NAME } from '../format';
import { links } from '../router';

export function EntityChips({ entities }: { entities: readonly EntityRef[] }) {
  if (entities.length === 0) return null;
  return (
    <ul className="chips" aria-label="Mentioned">
      {entities.map((e) => (
        <li key={e.id}>
          <a className={`chip ${e.type}`} href={links.entity(e.id)}>
            {e.name}
            <span className="visually-hidden">, {TYPE_NAME[e.type]}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
