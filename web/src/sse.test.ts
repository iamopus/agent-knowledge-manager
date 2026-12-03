import { expect, it } from 'vitest';
import { readEvents } from './sse';

const streamOf = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

it.each([1, 2, 3, 7, 1000])('puts events together from chunks of %i bytes', async (size) => {
  const events = [{ type: 'text', delta: 'latté ☕\n\nmore' }, { type: 'done' }];
  const bytes = new TextEncoder().encode(
    events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
  );
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));

  const received: unknown[] = [];
  for await (const event of readEvents(streamOf(chunks))) received.push(event);
  expect(received).toEqual(events);
});
