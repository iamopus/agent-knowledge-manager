import type {
  ApiErrorResponse,
  AskEvent,
  AskQuestionRequest,
  GetNoteResponse,
  GraphData,
  IngestSummary,
  ListNotesResponse,
} from '@pkm/shared';
import { readEvents } from './sse';

const TOKEN_KEY = 'pkm-token';

export const hasToken = (): boolean => localStorage.getItem(TOKEN_KEY) !== null;
export const saveToken = (token: string): void => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = (): void => localStorage.removeItem(TOKEN_KEY);

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let unauthorizedListener: (hadToken: boolean) => void = () => undefined;
/** The token may change while the page is open, so any request can lead to the login form. */
export const onUnauthorized = (listener: (hadToken: boolean) => void): void => {
  unauthorizedListener = listener;
};

/** A header holds only ASCII: otherwise the browser throws an error that looks like a lost connection. */
const isSendable = (token: string): boolean => /^[\x21-\x7e]+$/.test(token);

async function send(path: string, options: RequestInit = {}): Promise<Response> {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token !== null && !isSendable(token)) {
    unauthorizedListener(true);
    throw new HttpError(401, 'unauthorized', 'Wrong token');
  }
  let res: Response;
  try {
    res = await fetch(path, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    throw new HttpError(0, 'network', 'Cannot reach the server. Check that the API is running');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorResponse | null;
    if (res.status === 401) unauthorizedListener(token !== null);
    throw new HttpError(
      res.status,
      body?.error?.code ?? 'unknown',
      body?.error?.message ?? `Server error: ${res.status}`,
    );
  }
  return res;
}

const getJson = async <T>(path: string): Promise<T> => (await (await send(path)).json()) as T;

export const errorText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export const fetchGraph = (): Promise<GraphData> => getJson('/api/graph');

export const fetchNotes = (offset: number, limit = 20): Promise<ListNotesResponse> =>
  getJson(`/api/notes?limit=${limit}&offset=${offset}`);

export const fetchNote = (id: number): Promise<GetNoteResponse> => getJson(`/api/notes/${id}`);

export async function createNote(content: string): Promise<IngestSummary> {
  const body = JSON.stringify({ content, source: 'web' });
  return (await (await send('/api/notes', { method: 'POST', body })).json()) as IngestSummary;
}

export async function deleteNote(id: number): Promise<void> {
  await send(`/api/notes/${id}`, { method: 'DELETE' });
}

export async function* ask(
  request: AskQuestionRequest,
  signal: AbortSignal,
): AsyncGenerator<AskEvent> {
  const res = await send('/api/ask/stream', {
    method: 'POST',
    body: JSON.stringify(request),
    signal,
  });
  if (!res.body) throw new HttpError(0, 'network', 'Empty server response');
  yield* readEvents<AskEvent>(res.body);
}
