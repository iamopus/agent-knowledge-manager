import { beforeEach, expect, it, vi } from 'vitest';

const launch = vi.fn();
const stop = vi.fn();
const onError = vi.fn();

vi.mock('telegraf', () => ({
  Telegraf: class {
    use = vi.fn();
    catch = onError;
    command = vi.fn();
    on = vi.fn();
    launch = launch;
    stop = stop;
  },
}));
vi.mock('../../src/core/config.js', () => ({
  config: {
    TELEGRAM_BOT_TOKEN: 'token',
    TELEGRAM_ALLOWED_USER_ID: 1,
    DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
    LOG_LEVEL: 'fatal',
    NODE_ENV: 'test',
  },
}));

const { launchBot } = await import('../../src/bot/bot.js');

beforeEach(() => {
  launch.mockReset();
  stop.mockReset();
});

it('returns right after the start, not after the bot stops', async () => {
  launch.mockImplementation((onLaunch: () => void) => {
    onLaunch();
    return new Promise(() => undefined);
  });
  const stopBot = await launchBot();
  stopBot?.();
  stopBot?.();
  expect(stop).toHaveBeenCalledTimes(1);
});

it('reports a wrong token', async () => {
  launch.mockRejectedValueOnce(new Error('401: Unauthorized'));
  await expect(launchBot()).rejects.toThrow('401');
});

it('an error in one message does not stop the bot', async () => {
  launch.mockImplementation((onLaunch: () => void) => {
    onLaunch();
    return new Promise(() => undefined);
  });
  await launchBot();
  const handler = onError.mock.lastCall?.[0] as (err: unknown) => void;
  expect(() => handler(new Error('timeout'))).not.toThrow();
});
