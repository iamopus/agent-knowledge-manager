import { expect, it } from 'vitest';
import { describeToday, toLocalDate, toLocalTime } from '../../src/core/time.js';

it("takes the date in the user's time zone, not in UTC", () => {
  const lateEvening = new Date('2026-12-01T23:30:00Z');
  expect(describeToday(lateEvening, 'UTC')).toBe('2026-12-01, Tuesday (UTC)');
  expect(describeToday(lateEvening, 'Europe/Kyiv')).toBe('2026-12-02, Wednesday (Europe/Kyiv)');
});

it('a note after midnight is from today, although in UTC it is still yesterday', () => {
  const afterMidnight = '2026-12-01T23:30:00.000Z';
  expect(toLocalTime(afterMidnight, 'Europe/Kyiv')).toBe('2026-12-02 01:30');
  expect(toLocalDate(afterMidnight, 'Europe/Kyiv')).toBe('2026-12-02');
  expect(toLocalTime(afterMidnight, 'UTC')).toBe('2026-12-01 23:30');
});
