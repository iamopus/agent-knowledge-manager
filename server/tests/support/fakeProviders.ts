/**
 * Fake Claude and Voyage at the network level. The project code and the SDK stay real:
 * both the request format and the stream parsing are tested.
 */

export interface FakeRequest {
  model: string;
  stream?: boolean;
  system: Array<{ text: string }>;
  messages: Array<{ role: 'user' | 'assistant'; content: unknown }>;
  tools: Array<{ name: string }>;
}

export interface FakeReply {
  text?: string;
  tools?: Array<[name: string, input: Record<string, unknown>]>;
  stopReason?: string;
  /** Answer with an error. A 4xx code, so that the SDK does not retry. */
  status?: number;
  /** Break the stream after the text. */
  breakStream?: boolean;
}

export interface FakeOptions {
  /** A pause between pieces of text, so the stream can be seen. */
  chunkDelayMs?: number;
  /** Voyage response code, 200 by default. */
  voyageStatus?: () => number;
}

const USAGE = { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const OUTPUT_TOKENS = 20;

let nextId = 0;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Similar texts get similar vectors: we count common letter triples. */
export function fakeEmbedding(text: string): number[] {
  const vector = Array.from({ length: 1024 }, () => 0);
  const normalized = ` ${text.toLowerCase()} `;
  for (let i = 0; i + 3 <= normalized.length; i++) {
    let hash = 7;
    for (const ch of normalized.slice(i, i + 3)) hash = (hash * 31 + ch.charCodeAt(0)) % 1024;
    vector[hash] = (vector[hash] ?? 0) + 1;
  }
  return vector;
}

function toBlocks(reply: FakeReply) {
  return [
    ...(reply.text ? [{ type: 'text' as const, text: reply.text }] : []),
    ...(reply.tools ?? []).map(([name, input]) => ({
      type: 'tool_use' as const,
      id: `toolu_${++nextId}`,
      name,
      input,
    })),
  ];
}

const stopReasonOf = (reply: FakeReply): string =>
  reply.stopReason ?? (reply.tools?.length ? 'tool_use' : 'end_turn');

async function* streamEvents(model: string, reply: FakeReply, options: FakeOptions) {
  const message = {
    id: `msg_${++nextId}`,
    type: 'message',
    role: 'assistant',
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { ...USAGE, output_tokens: 1 },
  };
  yield { type: 'message_start', message };
  for (const [index, block] of toBlocks(reply).entries()) {
    if (block.type === 'text') {
      yield { type: 'content_block_start', index, content_block: { type: 'text', text: '' } };
      for (const text of block.text.match(/\S+\s*/gu) ?? []) {
        if (options.chunkDelayMs) await sleep(options.chunkDelayMs);
        yield { type: 'content_block_delta', index, delta: { type: 'text_delta', text } };
      }
    } else {
      yield { type: 'content_block_start', index, content_block: { ...block, input: {} } };
      const partial_json = JSON.stringify(block.input);
      yield {
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json },
      };
    }
    if (reply.breakStream) throw new Error('connection reset');
    yield { type: 'content_block_stop', index };
  }
  yield {
    type: 'message_delta',
    delta: { stop_reason: stopReasonOf(reply), stop_sequence: null },
    usage: { output_tokens: OUTPUT_TOKENS },
  };
  yield { type: 'message_stop' };
}

function streamResponse(events: AsyncGenerator<{ type: string }>, signal?: AbortSignal | null) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener('abort', () => controller.error(signal.reason));
    },
    async pull(controller) {
      try {
        const { value, done } = await events.next();
        if (signal?.aborted) return;
        if (done) controller.close();
        else {
          const chunk = `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`;
          controller.enqueue(encoder.encode(chunk));
        }
      } catch (err) {
        controller.error(err);
      }
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

/** Replaces fetch. Returns a function that restores the real one. */
export function installFakeProviders(
  respond: (request: FakeRequest) => FakeReply | Promise<FakeReply>,
  options: FakeOptions = {},
): () => void {
  const realFetch = globalThis.fetch;

  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);

    if (url.startsWith('https://api.voyageai.com/')) {
      const status = options.voyageStatus?.() ?? 200;
      if (status !== 200) return Response.json({ detail: 'fake error' }, { status });
      const { input: texts } = JSON.parse(String(init?.body)) as { input: string[] };
      return Response.json({
        data: texts.map((text, index) => ({ index, embedding: fakeEmbedding(text) })),
        model: 'voyage-3',
        usage: { total_tokens: texts.length },
      });
    }

    if (url.startsWith('https://api.anthropic.com/')) {
      const request = JSON.parse(String(init?.body)) as FakeRequest;
      const reply = await respond(request);
      if (reply.status) return Response.json({ error: {} }, { status: reply.status });
      if (request.stream) {
        return streamResponse(streamEvents(request.model, reply, options), init?.signal);
      }
      return Response.json({
        id: `msg_${++nextId}`,
        type: 'message',
        role: 'assistant',
        model: request.model,
        content: toBlocks(reply),
        stop_reason: stopReasonOf(reply),
        stop_sequence: null,
        usage: { ...USAGE, output_tokens: OUTPUT_TOKENS },
      });
    }

    return realFetch(input, init);
  };

  return () => {
    globalThis.fetch = realFetch;
  };
}
