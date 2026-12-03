import { useEffect, useState } from 'react';

export type Route =
  | { page: 'notes' }
  | { page: 'note'; id: number }
  | { page: 'chat' }
  | { page: 'graph'; entityId: number | null };

/** The address lives after #, so the server does not need to know the website pages. */
export function parseRoute(hash: string): Route {
  const [page, id] = hash.replace(/^#\/?/, '').split('/');
  const number = id && /^\d{1,9}$/.test(id) ? Number(id) : null;
  if (page === 'chat') return { page: 'chat' };
  if (page === 'graph') return { page: 'graph', entityId: number };
  if (page === 'notes' && number !== null) return { page: 'note', id: number };
  return { page: 'notes' };
}

export const links = {
  notes: '#/notes',
  note: (id: number) => `#/notes/${id}`,
  chat: '#/chat',
  graph: '#/graph',
  entity: (id: number) => `#/graph/${id}`,
} as const;

export function useRoute(): Route {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return parseRoute(hash);
}
