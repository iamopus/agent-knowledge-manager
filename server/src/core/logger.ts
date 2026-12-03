import pino from 'pino';
import { config } from './config.js';

/**
 * Readable output in development, JSON to stdout in other modes.
 * Texts of notes, questions and answers are never logged: they are personal data.
 */
export const logger = pino({
  level: config.LOG_LEVEL,
  ...(config.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l' },
        },
      }
    : {}),
});

export type Logger = typeof logger;
