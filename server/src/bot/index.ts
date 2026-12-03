import { closePool } from '../core/db/client.js';
import { logger } from '../core/logger.js';
import { onShutdown } from '../core/shutdown.js';
import { launchBot } from './bot.js';

// The bot as a separate process. Do not run it next to the API with the same token:
// Telegram allows only one connection.
async function main(): Promise<void> {
  const stopBot = await launchBot();
  if (!stopBot) {
    await closePool();
    process.exitCode = 1;
    return;
  }
  onShutdown(async () => {
    stopBot();
    await closePool();
  });
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'bot failed to start');
  process.exitCode = 1;
  void closePool();
});
