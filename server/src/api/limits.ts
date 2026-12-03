import { ApiError } from './errors.js';

/** A separate limit for routes that call Claude and Voyage, which cost money. */
export const AGENT_LIMIT = { rateLimit: { max: 20, timeWindow: '1 minute' } } as const;

export const rateLimitError = (): ApiError =>
  new ApiError(429, 'rate_limited', 'Too many requests, try again in a minute');
