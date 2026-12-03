import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { embed, embedMany, EMBEDDING_DIM } from '../../src/core/embeddings/voyage.js';

const fakeEmbedding = (): number[] => Array.from({ length: EMBEDDING_DIM }, () => 0);

const okResponse = (embedding: number[] = fakeEmbedding()): Response =>
  new Response(
    JSON.stringify({
      data: [{ embedding, index: 0 }],
      model: 'voyage-3',
      usage: { total_tokens: 5 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );

const errorResponse = (status: number, message = 'boom'): Response =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('voyage.embed', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns a 1024-dimensional vector and sends the right body', async () => {
    fetchMock.mockResolvedValueOnce(okResponse());
    const v = await embed('hello', 'document');
    expect(v).toHaveLength(EMBEDDING_DIM);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      input: ['hello'],
      model: 'voyage-3',
      input_type: 'document',
    });
  });

  it('embedMany: one request, ordered by index', async () => {
    const vec = (n: number): number[] => Array.from({ length: EMBEDDING_DIM }, () => n);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            { embedding: vec(2), index: 1 },
            { embedding: vec(1), index: 0 },
          ],
          model: 'voyage-3',
          usage: { total_tokens: 5 },
        }),
        { status: 200 },
      ),
    );
    const [first, second] = await embedMany(['a', 'b'], 'document');
    expect(first?.[0]).toBe(1);
    expect(second?.[0]).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries on 500 and succeeds in the end', async () => {
    fetchMock
      .mockResolvedValueOnce(errorResponse(500, 'internal'))
      .mockResolvedValueOnce(okResponse());
    const v = await embed('hello', 'query');
    expect(v).toHaveLength(EMBEDDING_DIM);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry on 401 (auth error)', async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(401, 'unauthorized'));
    await expect(embed('hi', 'document')).rejects.toThrow(/Voyage API 401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails after MAX_RETRIES when 5xx persists', async () => {
    fetchMock.mockResolvedValue(errorResponse(503, 'unavailable'));
    await expect(embed('hi', 'document')).rejects.toThrow(/Voyage API 503/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws on a wrong dimension', async () => {
    fetchMock.mockResolvedValueOnce(okResponse([0, 0, 0])); // 3 ≠ 1024
    await expect(embed('hi', 'document')).rejects.toThrow(/embedding dim/);
  });
});
