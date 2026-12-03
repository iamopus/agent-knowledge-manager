import { config } from '../config.js';
import { NotConfiguredError } from '../errors.js';
import { reportCall } from '../llm/callObserver.js';
import { logger } from '../logger.js';

export const VOYAGE_MODEL = 'voyage-3';
export const EMBEDDING_DIM = 1024;

export type VoyageInputType = 'document' | 'query';

interface VoyageEmbeddingsResponse {
  data: Array<{ embedding: number[]; index: number }>;
  model: string;
  usage: { total_tokens: number };
}

interface VoyageErrorBody {
  error?: { message?: string };
  detail?: string;
}

const VOYAGE_URL = 'https://api.voyageai.com/v1/embeddings';
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 500;
const TIMEOUT_MS = 30_000;

const sleep = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms));

function shouldRetry(status: number | null): boolean {
  if (status === null) return true; // network error
  if (status === 429) return true;
  return status >= 500 && status < 600;
}

async function callVoyage(
  texts: readonly string[],
  inputType: VoyageInputType,
  apiKey: string,
): Promise<VoyageEmbeddingsResponse> {
  const res = await fetch(VOYAGE_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      input: texts,
      model: VOYAGE_MODEL,
      input_type: inputType,
    }),
  });

  if (!res.ok) {
    let body: VoyageErrorBody = {};
    try {
      body = (await res.json()) as VoyageErrorBody;
    } catch {
      // ignore: the body is not JSON
    }
    const message = body.error?.message ?? body.detail ?? res.statusText;
    const err = new Error(`Voyage API ${res.status}: ${message}`);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }

  return (await res.json()) as VoyageEmbeddingsResponse;
}

/** Embedding of one text. See embedMany. */
export async function embed(text: string, inputType: VoyageInputType): Promise<number[]> {
  const [embedding] = await embedMany([text], inputType);
  if (!embedding) throw new Error('Voyage API: unexpected response shape');
  return embedding;
}

/**
 * Returns 1024-dimensional embeddings in the order of the input texts, in one request.
 * `inputType: 'document'` is for indexing, `'query'` is for search queries
 * (Voyage treats the two sides differently, do not mix them up).
 */
export async function embedMany(
  texts: readonly string[],
  inputType: VoyageInputType,
): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (!config.VOYAGE_API_KEY) {
    throw new NotConfiguredError('VOYAGE_API_KEY');
  }
  const apiKey = config.VOYAGE_API_KEY;

  const started = performance.now();
  let lastError: unknown;
  let response: VoyageEmbeddingsResponse | null = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      response = await callVoyage(texts, inputType, apiKey);
      break;
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number }).status ?? null;
      const retryable = shouldRetry(status);
      logger.warn(
        {
          attempt,
          status,
          retryable,
          err: err instanceof Error ? err.message : String(err),
        },
        'voyage.embed failed',
      );
      if (!retryable || attempt === MAX_RETRIES) break;
      // exponential backoff: 500ms, 1000ms, 2000ms (+- jitter ±20%)
      const delay = BASE_DELAY_MS * 2 ** (attempt - 1);
      const jitter = delay * 0.2 * (Math.random() * 2 - 1);
      await sleep(delay + jitter);
    }
  }

  reportCall({
    provider: 'voyage',
    requestedModel: VOYAGE_MODEL,
    model: response?.model ?? null,
    tokens: {
      input: response?.usage?.total_tokens ?? 0,
      output: 0,
      cacheWrite: 0,
      cacheRead: 0,
    },
    ms: Math.round(performance.now() - started),
    stopReason: null,
    request: texts,
    response: null,
    error: response ? null : String(lastError),
  });

  if (!response) {
    throw lastError instanceof Error
      ? lastError
      : new Error(`Voyage embed failed after ${MAX_RETRIES} attempts`);
  }

  // A wrong response shape is NOT retried: the contract changed or the models are incompatible.
  const byIndex = new Map(response.data.map((item) => [item.index, item.embedding]));
  const embeddings = texts.map((_, index) => {
    const embedding = byIndex.get(index);
    if (!Array.isArray(embedding)) {
      throw new Error('Voyage API: unexpected response shape');
    }
    if (embedding.length !== EMBEDDING_DIM) {
      throw new Error(`Voyage API: embedding dim ${embedding.length} ≠ expected ${EMBEDDING_DIM}`);
    }
    return embedding;
  });

  logger.debug(
    {
      model: VOYAGE_MODEL,
      inputType,
      texts: texts.length,
      tokens: response.usage?.total_tokens ?? 0,
      ms: Math.round(performance.now() - started),
    },
    'voyage.embed ok',
  );
  return embeddings;
}
