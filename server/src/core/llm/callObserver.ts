import { AsyncLocalStorage } from 'node:async_hooks';

/** One call to an external model with all its content. For evals; texts are never logged. */
export interface ModelCall {
  provider: 'anthropic' | 'voyage';
  requestedModel: string;
  /** The model from the response: the service may answer with another one. */
  model: string | null;
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number };
  ms: number;
  stopReason: string | null;
  request: unknown;
  response: unknown;
  error: string | null;
}

const storage = new AsyncLocalStorage<(call: ModelCall) => void>();

/** Reports every model call inside fn. Does nothing outside observeCalls. */
export function observeCalls<T>(
  onCall: (call: ModelCall) => void,
  fn: () => Promise<T>,
): Promise<T> {
  return storage.run(onCall, fn);
}

export function reportCall(call: ModelCall): void {
  storage.getStore()?.(call);
}
