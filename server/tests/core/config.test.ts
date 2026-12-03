import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const load = async (env: Record<string, string>) => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.resetModules();
  return (await import('../../src/core/config.js')).config;
};

describe('config: an open address needs a token', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('without a token: this computer only', async () => {
    expect((await load({ HOST: '127.0.0.1', API_TOKEN: '' })).HOST).toBe('127.0.0.1');
  });

  it.each([
    ['an empty', ''],
    ['a short', 'short'],
    ['a non-ASCII', 'é'.repeat(24)],
  ])('0.0.0.0 and %s token: does not start', async (_name, token) => {
    await expect(load({ HOST: '0.0.0.0', API_TOKEN: token })).rejects.toThrow('exit');
  });

  it('0.0.0.0 with a token: starts', async () => {
    const config = await load({ HOST: '0.0.0.0', API_TOKEN: 'x'.repeat(24) });
    expect(config.HOST).toBe('0.0.0.0');
  });
});
