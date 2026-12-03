import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/llm/anthropic.js', () => ({
  createMessage: vi.fn(),
}));

const { createMessage } = await import('../../src/core/llm/anthropic.js');
const { runAgent } = await import('../../src/core/llm/agentLoop.js');

const createMessageMock = vi.mocked(createMessage);

// ── helpers that build the Message objects returned by the Anthropic SDK ──

const textOnlyResponse = (text: string) => ({
  id: 'msg_test',
  type: 'message' as const,
  role: 'assistant' as const,
  model: 'claude-sonnet-4-6',
  content: [{ type: 'text' as const, text, citations: null }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 10,
    output_tokens: 5,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
});

const toolUseResponse = (toolName: string, toolInput: unknown, toolUseId = 'tool_1') => ({
  id: 'msg_test_tu',
  type: 'message' as const,
  role: 'assistant' as const,
  model: 'claude-sonnet-4-6',
  content: [
    {
      type: 'tool_use' as const,
      id: toolUseId,
      name: toolName,
      input: toolInput,
    },
  ],
  stop_reason: 'tool_use',
  stop_sequence: null,
  usage: {
    input_tokens: 20,
    output_tokens: 10,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
});

const dummyTool = (name: string, handler: (input: unknown) => Promise<unknown>) => ({
  schema: {
    name,
    description: `test tool ${name}`,
    input_schema: { type: 'object' as const, properties: {} },
  },
  handler,
});

describe('runAgent', () => {
  beforeEach(() => {
    createMessageMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('returns text without tools if stop_reason="end_turn" at once', async () => {
    createMessageMock.mockResolvedValueOnce(textOnlyResponse('hello world') as never);

    const result = await runAgent({
      systemPrompt: 'test',
      messages: [{ role: 'user', content: 'hi' }],
      tools: {},
    });

    expect(result.finalText).toBe('hello world');
    expect(result.toolCalls).toEqual([]);
    expect(result.stopReason).toBe('end_turn');
    expect(result.iterations).toBe(1);
    expect(createMessageMock).toHaveBeenCalledTimes(1);
  });

  it('calls the tool handler and continues the loop', async () => {
    const fooHandler = vi.fn().mockResolvedValueOnce({ ok: true, value: 42 });
    const tools = { foo: dummyTool('foo', fooHandler) };

    createMessageMock
      .mockResolvedValueOnce(toolUseResponse('foo', { x: 1 }) as never)
      .mockResolvedValueOnce(textOnlyResponse('done') as never);

    const result = await runAgent({
      systemPrompt: 'test',
      messages: [{ role: 'user', content: 'do foo' }],
      tools,
    });

    expect(fooHandler).toHaveBeenCalledWith({ x: 1 });
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]).toMatchObject({
      name: 'foo',
      ok: true,
      output: { ok: true, value: 42 },
      iteration: 1,
    });
    expect(result.finalText).toBe('done');
    expect(result.iterations).toBe(2);
  });

  it('catches an exception from the handler, marks it is_error and continues', async () => {
    const failingHandler = vi.fn().mockRejectedValueOnce(new Error('handler boom'));
    const tools = { foo: dummyTool('foo', failingHandler) };

    createMessageMock
      .mockResolvedValueOnce(toolUseResponse('foo', { x: 1 }) as never)
      .mockResolvedValueOnce(textOnlyResponse('recovered') as never);

    const result = await runAgent({
      systemPrompt: 'test',
      messages: [{ role: 'user', content: 'try foo' }],
      tools,
    });

    expect(failingHandler).toHaveBeenCalledTimes(1);
    expect(result.toolCalls[0]?.ok).toBe(false);
    expect(result.toolCalls[0]?.error).toBe('handler boom');

    // the second createMessage call must get a tool_result with is_error: true
    const secondCallArgs = createMessageMock.mock.calls[1]?.[0];
    const messages = secondCallArgs?.messages ?? [];
    const lastMsg = messages[messages.length - 1];
    expect(lastMsg?.role).toBe('user');
    const toolResultBlock = Array.isArray(lastMsg?.content)
      ? lastMsg.content.find((b: unknown) => (b as { type?: string }).type === 'tool_result')
      : undefined;
    expect((toolResultBlock as { is_error?: boolean })?.is_error).toBe(true);
  });

  it('returns an error for a tool that is not registered', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUseResponse('not_registered', {}) as never)
      .mockResolvedValueOnce(textOnlyResponse('oh well') as never);

    const result = await runAgent({
      systemPrompt: 'test',
      messages: [{ role: 'user', content: 'unknown tool' }],
      tools: {}, // no tools at all
    });

    expect(result.toolCalls[0]).toMatchObject({
      name: 'not_registered',
      ok: false,
    });
    expect(result.toolCalls[0]?.error).toMatch(/is not registered/);
  });

  it('stops at maxIterations if the agent calls tools forever', async () => {
    const fooHandler = vi.fn().mockResolvedValue({ keepGoing: true });
    const tools = { foo: dummyTool('foo', fooHandler) };

    // Always answer tool_use: the loop must end by maxIterations
    createMessageMock.mockResolvedValue(toolUseResponse('foo', {}) as never);

    const result = await runAgent({
      systemPrompt: 'test',
      messages: [{ role: 'user', content: 'loop' }],
      tools,
      maxIterations: 3,
    });

    expect(result.iterations).toBe(3);
    expect(result.toolCalls).toHaveLength(3);
    expect(createMessageMock).toHaveBeenCalledTimes(3);
    expect(result.finalText).toBe(''); // no final text: stopped by the limit
    expect(result.status).toBe('max_iterations');
  });

  it('answerOnLimit forbids tools only on the last step', async () => {
    const tools = { foo: dummyTool('foo', async () => ({})) };
    createMessageMock
      .mockResolvedValueOnce(toolUseResponse('foo', {}) as never)
      .mockResolvedValueOnce(textOnlyResponse('what I found') as never);

    const result = await runAgent({
      systemPrompt: 'test',
      messages: [{ role: 'user', content: 'q' }],
      tools,
      maxIterations: 2,
      answerOnLimit: true,
    });

    expect(createMessageMock.mock.calls[0]?.[0].tool_choice).toBeUndefined();
    expect(createMessageMock.mock.calls[1]?.[0].tool_choice).toEqual({ type: 'none' });
    expect(result).toMatchObject({ status: 'completed', finalText: 'what I found' });
  });

  it.each([
    ['max_tokens', 'truncated'],
    ['refusal', 'refused'],
    ['end_turn', 'completed'],
  ])('stop_reason %s → status %s', async (stopReason, status) => {
    createMessageMock.mockResolvedValueOnce({
      ...textOnlyResponse('x'),
      stop_reason: stopReason,
    } as never);
    const result = await runAgent({ systemPrompt: 'test', messages: [], tools: {} });
    expect(result.status).toBe(status);
  });

  it('caches the instructions and the history', async () => {
    createMessageMock.mockResolvedValueOnce(textOnlyResponse('x') as never);
    await runAgent({ systemPrompt: 'instructions', messages: [], tools: {} });
    expect(createMessageMock.mock.calls[0]?.[0]).toMatchObject({
      system: [{ text: 'instructions', cache_control: { type: 'ephemeral' } }],
      cache_control: { type: 'ephemeral' },
    });
  });
});
