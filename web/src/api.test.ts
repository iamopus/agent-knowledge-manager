import { afterEach, expect, it, vi } from 'vitest';
import { fetchNotes, onUnauthorized, type HttpError } from './api';

afterEach(() => vi.unstubAllGlobals());

it.each(['pässword-with-an-umlaut', 'with space'])(
  'token "%s" is a wrong token, not a lost connection',
  async (token) => {
    const unauthorized = vi.fn();
    onUnauthorized(unauthorized);
    vi.stubGlobal('localStorage', { getItem: () => token });
    vi.stubGlobal('fetch', (_path: string, options: RequestInit) => {
      new Headers(options.headers); // like a browser: a non-ASCII header throws
      return Promise.resolve(Response.json({ items: [] }));
    });

    await expect(fetchNotes(0)).rejects.toMatchObject({ status: 401 } satisfies Partial<HttpError>);
    expect(unauthorized).toHaveBeenCalledWith(true);
  },
);
