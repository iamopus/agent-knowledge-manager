import { useCallback, useEffect, useMemo, useState } from 'react';
import type { EntityType, GraphData } from '@pkm/shared';
import { errorText, fetchGraph } from '../api';
import { EntityPanel } from '../components/EntityPanel';
import { KnowledgeGraph } from '../components/KnowledgeGraph';
import { Spinner } from '../components/Spinner';
import { ENTITY_TYPES, formatPredicate, plural, TYPE_NAME, TYPE_NAMES } from '../format';
import { filterGraph, limitGraph } from '../graph';
import { links } from '../router';

const MAX_NODES = 300;
const LIST_STEP = 50;

const select = (id: number | null): void => {
  location.hash = id === null ? links.graph : links.entity(id);
};

export default function GraphPage({ entityId }: { entityId: number | null }) {
  const [data, setData] = useState<GraphData | null>(null);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [types, setTypes] = useState<ReadonlySet<EntityType>>(() => new Set(ENTITY_TYPES));
  const [predicate, setPredicate] = useState('');
  const [showOutdated, setShowOutdated] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [listSize, setListSize] = useState(LIST_STEP);
  // On a phone the filters would cover half the screen.
  const [startOpen] = useState(() => matchMedia('(min-width: 761px)').matches);

  const load = useCallback(() => {
    setError('');
    fetchGraph()
      .then(setData)
      .catch((err: unknown) => setError(errorText(err)));
  }, []);
  useEffect(load, [load]);

  const predicates = useMemo(
    () =>
      [
        ...new Set(
          data?.facts.filter((f) => f.objectEntityId !== null).map((f) => f.predicate) ?? [],
        ),
      ].sort((a, b) => a.localeCompare(b, 'en')),
    [data],
  );

  const filtered = useMemo(
    () =>
      filterGraph(data?.entities ?? [], data?.facts ?? [], {
        search,
        types,
        predicate,
        showOutdated,
      }),
    [data, search, types, predicate, showOutdated],
  );
  const limited = useMemo(() => limitGraph(filtered, MAX_NODES, null), [filtered]);
  // Something not on screen was picked from the list, so add it. Other picks do not rebuild the graph.
  const isIn = (list: GraphData['entities']) => list.some((e) => e.id === entityId);
  const hiddenId = isIn(filtered.entities) && !isIn(limited.entities) ? entityId : null;
  const view = useMemo(() => {
    if (showAll) return filtered;
    return hiddenId === null ? limited : limitGraph(filtered, MAX_NODES, hiddenId);
  }, [filtered, limited, showAll, hiddenId]);

  if (error) {
    return (
      <p role="alert" className="error">
        {error}{' '}
        <button type="button" className="button" onClick={load}>
          Try again
        </button>
      </p>
    );
  }
  if (!data) return <Spinner text="Loading the graph…" />;

  const selected = data.entities.find((e) => e.id === entityId) ?? null;
  const list = [...filtered.found].sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const toggleType = (type: EntityType) => {
    const next = new Set(types);
    if (!next.delete(type)) next.add(type);
    setTypes(next);
  };

  return (
    <div className="graph-page">
      <h1 className="visually-hidden">Knowledge graph</h1>

      <section className="graph-controls" aria-label="Search and filters">
        <label htmlFor="graph-search" className="small muted">
          Search by name
        </label>
        <input
          id="graph-search"
          type="search"
          value={search}
          placeholder="Sveta, Aroma Kava…"
          onChange={(e) => {
            setSearch(e.target.value);
            setListSize(LIST_STEP);
          }}
        />

        <details className="filters" open={startOpen}>
          <summary>Filters and list</summary>
          <fieldset className="types">
            <legend className="small muted">Show</legend>
            {ENTITY_TYPES.map((type) => (
              <label key={type} className="check">
                <input
                  type="checkbox"
                  checked={types.has(type)}
                  onChange={() => toggleType(type)}
                />
                <span className={`dot ${type}`} aria-hidden="true" />
                {TYPE_NAMES[type]}
              </label>
            ))}
          </fieldset>

          <label htmlFor="graph-predicate" className="small muted">
            Relation
          </label>
          <select
            id="graph-predicate"
            value={predicate}
            onChange={(e) => setPredicate(e.target.value)}
          >
            <option value="">any</option>
            {predicates.map((p) => (
              <option key={p} value={p}>
                {formatPredicate(p)}
              </option>
            ))}
          </select>

          <label className="check">
            <input
              type="checkbox"
              checked={showOutdated}
              onChange={(e) => setShowOutdated(e.target.checked)}
            />
            Show outdated relations
          </label>

          <p className="small muted" role="status">
            Found: {plural(filtered.found.length, 'entity', 'entities')}
          </p>
          <ul className="entity-list" aria-label="Entities found">
            {list.slice(0, listSize).map((e) => (
              <li key={e.id}>
                <a href={links.entity(e.id)} aria-current={e.id === entityId ? 'true' : undefined}>
                  <span className={`dot ${e.type}`} aria-hidden="true" />
                  {e.name}
                  <span className="visually-hidden">, {TYPE_NAME[e.type]}</span>
                </a>
              </li>
            ))}
          </ul>
          {list.length > listSize && (
            <button
              type="button"
              className="button wide-button"
              onClick={() => setListSize((n) => n + LIST_STEP)}
            >
              Show more
            </button>
          )}
        </details>
      </section>

      <div className="graph-canvas">
        {data.entities.length === 0 ? (
          <p className="empty">
            The graph is empty. Add a note, and people, places and links will appear.
          </p>
        ) : (
          <KnowledgeGraph view={view} selectedId={entityId} onSelect={select} />
        )}
        {view.entities.length < filtered.entities.length && (
          <p className="graph-limit small">
            Showing the {view.entities.length} most connected of {filtered.entities.length}.{' '}
            <button type="button" className="button" onClick={() => setShowAll(true)}>
              Show all
            </button>
          </p>
        )}
      </div>

      {entityId !== null && (
        <EntityPanel
          key={entityId}
          entity={selected}
          facts={data.facts}
          onClose={() => select(null)}
        />
      )}
    </div>
  );
}
