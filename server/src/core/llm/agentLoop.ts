import type {
  ContentBlock,
  MessageParam,
  TextBlock,
  Tool,
  ToolResultBlockParam,
  ToolUseBlock,
} from '@anthropic-ai/sdk/resources/messages.js';
import type { AgentStep } from '@pkm/shared';
import { logger } from '../logger.js';
import { createMessage } from './anthropic.js';

/**
 * A tool: schema goes to the Anthropic API, handler is our implementation.
 */
export interface AgentTool<Input = unknown, Output = unknown> {
  schema: Tool;
  handler: (input: Input) => Promise<Output>;
}

export interface ToolCallRecord {
  iteration: number;
  toolUseId: string;
  name: string;
  input: unknown;
  output: unknown;
  ok: boolean;
  error?: string;
  ms: number;
}

/** What happens inside the agent while it works. */
export type AgentEvent =
  | { type: 'text'; delta: string }
  /** The text so far was a thought before a tool call, not the answer. */
  | { type: 'reset' }
  | { type: 'tool_start'; id: string; tool: string; input: unknown }
  | { type: 'tool_end'; step: AgentStep };

export interface AgentRunInput {
  /** System prompt. */
  systemPrompt: string;
  /** Starting messages. Usually one user message with a note or a question. */
  messages: MessageParam[];
  /** Tools the agent can use. */
  tools: Record<string, AgentTool>;
  /** Maximum loop iterations. Default 10: enough for the extractor and query agents. */
  maxIterations?: number;
  /** max_tokens limit for one response. */
  maxTokens?: number;
  /** Optional model, otherwise the one from the config. */
  model?: string;
  /** On the last step forbid tools, so the model answers with what it has found. */
  answerOnLimit?: boolean;
  /** If set, the answer is streamed and every step is reported at once. */
  onEvent?: (event: AgentEvent) => void;
  /** Stops the work, for example when the person closed the page. */
  signal?: AbortSignal;
}

/**
 * How the work ended:
 *  - completed: the model finished its answer
 *  - max_iterations: no steps left
 *  - truncated: the answer was cut off by the token limit
 *  - refused: the model refused to answer
 */
export type AgentStatus = 'completed' | 'max_iterations' | 'truncated' | 'refused';

/** The agent did not finish, its result cannot be used. */
export class AgentIncompleteError extends Error {
  readonly status: AgentStatus;
  constructor(status: AgentStatus) {
    super(`agent did not finish: ${status}`);
    this.name = 'AgentIncompleteError';
    this.status = status;
  }
}

function toStatus(stopReason: string | null): AgentStatus {
  switch (stopReason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'completed';
    case 'refusal':
      return 'refused';
    default:
      return 'truncated';
  }
}

export interface TokenTotals {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export interface AgentRunResult {
  status: AgentStatus;
  /** Final text of the assistant (the text blocks of the last response joined). */
  finalText: string;
  /** All tool calls in call order. */
  toolCalls: ToolCallRecord[];
  /** The same, for showing to a person. */
  steps: AgentStep[];
  /** Why the last response stopped: 'end_turn' | 'max_tokens' | 'tool_use' | ... */
  stopReason: string | null;
  /** All messages after the loop (for debugging and tests). */
  messages: MessageParam[];
  /** How many iterations really ran. */
  iterations: number;
  /** Total tokens over all iterations. */
  tokens: TokenTotals;
}

const DEFAULT_MAX_ITERATIONS = 10;
const DEFAULT_MAX_TOKENS = 16_000;

function extractText(content: ContentBlock[]): string {
  return content
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

function toStep(record: ToolCallRecord): AgentStep {
  return {
    id: record.toolUseId,
    tool: record.name,
    input: record.input,
    output: record.output,
    ok: record.ok,
    ...(record.error !== undefined ? { error: record.error } : {}),
    ms: record.ms,
  };
}

/** Calls a tool. Returns an error instead of throwing it: the agent reads it and corrects itself. */
async function callTool(
  tools: Record<string, AgentTool>,
  block: ToolUseBlock,
  iteration: number,
): Promise<ToolCallRecord> {
  const started = performance.now();
  const base = { iteration, toolUseId: block.id, name: block.name, input: block.input };
  try {
    const tool = tools[block.name];
    if (!tool) throw new Error(`Tool "${block.name}" is not registered`);
    const output = await tool.handler(block.input);
    const ms = Math.round(performance.now() - started);
    logger.debug({ iteration, toolName: block.name, ms, toolUseId: block.id }, 'agentLoop.tool.ok');
    return { ...base, output, ok: true, ms };
  } catch (err) {
    const ms = Math.round(performance.now() - started);
    const error = err instanceof Error ? err.message : String(err);
    logger.warn({ iteration, toolName: block.name, ms, err: error }, 'agentLoop.tool.fail');
    return { ...base, output: null, ok: false, error, ms };
  }
}

/**
 * Generic agent loop with tool use.
 *
 * How it works:
 *   1. Send the current messages to Claude together with the list of tools.
 *   2. If stop_reason !== 'tool_use', leave the loop and return the final text.
 *   3. Otherwise call the handler of every tool_use block.
 *   4. Add the results as a user message with tool_result blocks. GOTO 1.
 *
 * Every step is logged. If a tool handler throws, we catch the error and put
 * `is_error: true` into tool_result: the agent decides what to do next.
 */
export async function runAgent(input: AgentRunInput): Promise<AgentRunResult> {
  const { onEvent, signal } = input;
  const maxIterations = input.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const maxTokens = input.maxTokens ?? DEFAULT_MAX_TOKENS;
  const toolSchemas = Object.values(input.tools).map((t) => t.schema);

  const messages: MessageParam[] = [...input.messages];
  const toolCalls: ToolCallRecord[] = [];
  const tokens: TokenTotals = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  let stopReason: string | null = null;
  let status: AgentStatus = 'max_iterations';
  let finalText = '';
  let iteration = 0;

  for (iteration = 1; iteration <= maxIterations; iteration++) {
    signal?.throwIfAborted();
    logger.debug(
      { iteration, messagesCount: messages.length, tools: toolSchemas.map((t) => t.name) },
      'agentLoop.iteration.start',
    );

    let streamedText = false;
    const response = await createMessage(
      {
        ...(input.model ? { model: input.model } : {}),
        max_tokens: maxTokens,
        // Order in the request: tools → system → messages. The mark on system caches the tools
        // and instructions, the top-level cache_control also caches the history of steps.
        system: [{ type: 'text', text: input.systemPrompt, cache_control: { type: 'ephemeral' } }],
        cache_control: { type: 'ephemeral' },
        tools: toolSchemas,
        ...(input.answerOnLimit && iteration === maxIterations
          ? { tool_choice: { type: 'none' as const } }
          : {}),
        // Pass a copy of the array, so that outside observers (loggers, test mocks)
        // see the state at the time of the call, not the push() below.
        messages: [...messages],
      },
      {
        ...(onEvent
          ? {
              onText: (delta: string) => {
                streamedText = true;
                onEvent({ type: 'text', delta });
              },
            }
          : {}),
        ...(signal ? { signal } : {}),
      },
    );

    stopReason = response.stop_reason;

    const { usage } = response;
    tokens.input += usage.input_tokens;
    tokens.output += usage.output_tokens;
    tokens.cacheWrite += usage.cache_creation_input_tokens ?? 0;
    tokens.cacheRead += usage.cache_read_input_tokens ?? 0;

    // Put the assistant response back into messages: tool use requires it.
    messages.push({ role: 'assistant', content: response.content });

    if (stopReason !== 'tool_use') {
      finalText = extractText(response.content);
      status = toStatus(stopReason);
      logger.debug({ iteration, stopReason, tokens }, 'agentLoop.done');
      break;
    }

    if (streamedText) onEvent?.({ type: 'reset' });

    // Collect the tool_use blocks and run them in parallel.
    const toolUseBlocks = response.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');

    const records = await Promise.all(
      toolUseBlocks.map(async (block) => {
        onEvent?.({ type: 'tool_start', id: block.id, tool: block.name, input: block.input });
        const record = await callTool(input.tools, block, iteration);
        toolCalls.push(record);
        onEvent?.({ type: 'tool_end', step: toStep(record) });
        return record;
      }),
    );

    const toolResults: ToolResultBlockParam[] = records.map((r) => ({
      type: 'tool_result',
      tool_use_id: r.toolUseId,
      content: r.ok ? JSON.stringify(r.output) : `Error: ${r.error}`,
      ...(r.ok ? {} : { is_error: true }),
    }));
    messages.push({ role: 'user', content: toolResults });
  }

  if (iteration > maxIterations) {
    logger.warn({ maxIterations, toolCalls: toolCalls.length }, 'agentLoop.maxIterationsReached');
    // Return what we have: the caller decides whether this is an error.
  }

  return {
    status,
    finalText,
    toolCalls,
    steps: toolCalls.map(toStep),
    stopReason,
    messages,
    iterations: Math.min(iteration, maxIterations),
    tokens,
  };
}
