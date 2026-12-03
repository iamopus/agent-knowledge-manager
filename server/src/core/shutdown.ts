import { logger } from './logger.js';

/** Calls stop once on SIGINT or SIGTERM and ends the process. */
export function onShutdown(stop: () => Promise<void>): void {
  let stopping = false;

  const handle = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    stop().then(
      () => process.exit(0),
      (err: unknown) => {
        logger.error({ err }, 'error during shutdown');
        process.exit(1);
      },
    );
  };

  process.on('SIGINT', () => handle('SIGINT'));
  process.on('SIGTERM', () => handle('SIGTERM'));
}
