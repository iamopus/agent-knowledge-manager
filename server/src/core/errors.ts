/** The key of an external service is not set. */
export class NotConfiguredError extends Error {
  constructor(key: string) {
    super(`${key} is not set in .env`);
    this.name = 'NotConfiguredError';
  }
}

/** The daily token limit is used up. */
export class DailyLimitError extends Error {
  constructor() {
    super('The daily limit is used up. Try tomorrow or raise DAILY_TOKEN_LIMIT');
    this.name = 'DailyLimitError';
  }
}

/** Data the agent relied on was deleted while it worked. The note is not saved. */
export class ConflictError extends Error {
  constructor() {
    super('The database changed while the agent was working. Send the note again');
    this.name = 'ConflictError';
  }
}
