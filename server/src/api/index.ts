import { launchBot } from '../bot/bot.js';
import { config } from '../core/config.js';
import { closePool } from '../core/db/client.js';
import { logger } from '../core/logger.js';
import { onShutdown } from '../core/shutdown.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const app = await buildApp();
  let stopBot: (() => void) | null = null;

  onShutdown(async () => {
    stopBot?.();
    await app.close();
    await closePool();
  });

  await app.listen({ host: config.HOST, port: config.PORT });

  try {
    stopBot = await launchBot();
  } catch (err) {
    // The API is useful without the bot, so a Telegram error does not stop it.
    logger.error({ err }, 'bot: failed to start, API keeps running');
  }
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'API failed to start');
  process.exitCode = 1;
  void closePool();
});
