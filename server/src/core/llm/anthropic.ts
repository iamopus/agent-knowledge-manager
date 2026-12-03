import Anthropic from '@anthropic-ai/sdk';
import type {
  Message,
  MessageCreateParamsNonStreaming,
  Usage,
} from '@anthropic-ai/sdk/resources/messages.js';
import { config } from '../config.js';
import { NotConfiguredError } from '../errors.js';
import { logger } from '../logger.js';
import { reportCall } from './callObserver.js';
import { recordUsage } from './usage.js';

let client: Anthropic | null = null;

function getClient(): Anthropic {
  if (!client) {
    if (!config.ANTHROPIC_API_KEY) {
      throw new NotConfiguredError('ANTHROPIC_API_KEY');
    }
    client = new Anthropic({
      apiKey: config.ANTHROPIC_API_KEY,
      maxRetries: 3, // the SDK retries 429/5xx itself with exponential backoff
      timeout: 120_000,
    });
  }
  return client;
}

export interface CreateMessageOptions {
  /** If set, the response is streamed and every piece of it comes here. */
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

type Params = MessageCreateParamsNonStreaming;

/**
 * Waits for the whole response but hands out the text as it appears.
 * An interrupted response is also paid for. We count what Claude managed to report.
 */
async function streamMessage(
  c: Anthropic,
  params: Params,
  onText: (delta: string) => void,
  signal: AbortSignal | undefined,
): Promise<Message> {
  let usage: Usage | undefined;
  const stream = c.messages
    .stream(params, { signal })
    .on('streamEvent', (_event, snapshot) => {
      usage = snapshot.usage;
    })
    .on('text', onText);
  try {
    return await stream.finalMessage();
  } catch (err) {
    if (usage) await recordUsage(usage);
    throw err;
  }
}

/**
 * A thin wrapper around client.messages:
 *  - takes the model from the config if none is passed
 *  - logs tokens, latency, stop_reason
 *  - leaves retries to the SDK (maxRetries: 3)
 */
export async function createMessage(
  params: Omit<Params, 'model'> & { model?: string },
  options: CreateMessageOptions = {},
): Promise<Message> {
  const c = getClient();
  const model = params.model ?? config.ANTHROPIC_MODEL;
  const started = performance.now();
  const report = (response: Message | null, error: string | null): void =>
    reportCall({
      provider: 'anthropic',
      requestedModel: model,
      model: response?.model ?? null,
      tokens: {
        input: response?.usage.input_tokens ?? 0,
        output: response?.usage.output_tokens ?? 0,
        cacheWrite: response?.usage.cache_creation_input_tokens ?? 0,
        cacheRead: response?.usage.cache_read_input_tokens ?? 0,
      },
      ms: Math.round(performance.now() - started),
      stopReason: response?.stop_reason ?? null,
      // Earlier messages are already in the previous calls.
      request: params.messages.at(-1)?.content,
      response: response?.content ?? null,
      error,
    });

  try {
    const { onText, signal } = options;
    const response = onText
      ? await streamMessage(c, { ...params, model }, onText, signal)
      : await c.messages.create({ ...params, model }, { signal });
    report(response, null);
    const { usage } = response;
    await recordUsage(usage);
    logger.debug(
      {
        model,
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        cacheWrite: usage.cache_creation_input_tokens ?? 0,
        cacheRead: usage.cache_read_input_tokens ?? 0,
        stopReason: response.stop_reason,
        ms: Math.round(performance.now() - started),
      },
      'anthropic.messages.create ok',
    );
    return response;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    report(null, error);
    logger.error(
      { model, ms: Math.round(performance.now() - started), err: error },
      'anthropic.messages.create failed',
    );
    throw err;
  }
}

export { Anthropic };
