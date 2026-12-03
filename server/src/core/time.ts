import { config } from './config.js';

/** "2026-12-02, Wednesday (Europe/Kyiv)": the date in the user's time zone, not the server's. */
export function describeToday(now: Date = new Date(), timeZone: string = config.TIMEZONE): string {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(now);
  return `${date}, ${weekday} (${timeZone})`;
}

/** "2026-12-02 01:30" in the user's time zone. In UTC a note after midnight would count as yesterday. */
export function toLocalTime(iso: string, timeZone: string = config.TIMEZONE): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export const toLocalDate = (iso: string, timeZone?: string): string =>
  toLocalTime(iso, timeZone).slice(0, 10);
