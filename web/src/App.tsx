import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  clearToken,
  errorText,
  fetchNotes,
  hasToken,
  HttpError,
  onUnauthorized,
  saveToken,
} from './api';
import { LoginForm } from './components/LoginForm';
import { Spinner } from './components/Spinner';
import { ChatPage, type ChatTurn } from './pages/ChatPage';
import { NotePage } from './pages/NotePage';
import { NotesPage } from './pages/NotesPage';
import { links, useRoute, type Route } from './router';

// Cytoscape is large and only one page needs it.
const GraphPage = lazy(() => import('./pages/GraphPage'));

type Access = 'checking' | 'ok' | 'login' | 'wrong-token' | 'error';

const NAV: Array<{ href: string; label: string; pages: Array<Route['page']> }> = [
  { href: links.notes, label: 'Notes', pages: ['notes', 'note'] },
  { href: links.chat, label: 'Ask', pages: ['chat'] },
  { href: links.graph, label: 'Graph', pages: ['graph'] },
];

export function App() {
  const route = useRoute();
  const [access, setAccess] = useState<Access>('checking');
  const [error, setError] = useState('');
  // The chat lives here so it survives moving to another page.
  const [turns, setTurns] = useState<ChatTurn[]>([]);

  const check = useCallback(() => {
    setAccess('checking');
    fetchNotes(0, 1)
      .then(() => setAccess('ok'))
      .catch((err: unknown) => {
        if (err instanceof HttpError && err.status === 401) return; // see onUnauthorized
        setError(errorText(err));
        setAccess('error');
      });
  }, []);

  useEffect(() => {
    onUnauthorized((hadToken) => {
      setAccess(hadToken ? 'wrong-token' : 'login');
      clearToken();
    });
    check();
  }, [check]);

  useEffect(() => {
    const current = NAV.find((item) => item.pages.includes(route.page));
    document.title = `${current?.label ?? 'Notes'} — Knowledge base`;
  }, [route.page]);

  if (access === 'checking') return <Spinner text="Loading…" fullScreen />;

  if (access === 'login' || access === 'wrong-token') {
    return (
      <LoginForm
        failed={access === 'wrong-token'}
        onSubmit={(token) => {
          saveToken(token);
          check();
        }}
      />
    );
  }

  if (access === 'error') {
    return (
      <main className="screen">
        <p role="alert" className="error">
          {error}
        </p>
        <button type="button" className="button" onClick={check}>
          Try again
        </button>
      </main>
    );
  }

  return (
    <div className="app">
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          // The part after # is used for navigation, so we move the focus ourselves.
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="header">
        <span className="logo">Knowledge base</span>
        <nav className="nav" aria-label="Sections">
          {NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              aria-current={item.pages.includes(route.page) ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        {hasToken() && (
          <button
            type="button"
            className="button quiet logout"
            onClick={() => {
              clearToken();
              setTurns([]);
              setAccess('login');
            }}
          >
            Log out
          </button>
        )}
      </header>

      <main id="main" tabIndex={-1} className={route.page === 'graph' ? 'main wide' : 'main'}>
        {route.page === 'notes' && <NotesPage />}
        {route.page === 'note' && <NotePage key={route.id} id={route.id} />}
        {route.page === 'chat' && <ChatPage turns={turns} setTurns={setTurns} />}
        {route.page === 'graph' && (
          <Suspense fallback={<Spinner text="Loading the graph…" />}>
            <GraphPage entityId={route.entityId} />
          </Suspense>
        )}
      </main>
    </div>
  );
}
