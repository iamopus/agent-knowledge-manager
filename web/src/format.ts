import type { EntityType, NamedFact } from '@pkm/shared';

export const ENTITY_TYPES: readonly EntityType[] = ['person', 'place', 'thing', 'concept'];

export const TYPE_NAMES: Record<EntityType, string> = {
  person: 'People',
  place: 'Places',
  thing: 'Things',
  concept: 'Concepts',
};

export const TYPE_NAME: Record<EntityType, string> = {
  person: 'person',
  place: 'place',
  thing: 'thing',
  concept: 'concept',
};

/** 1 note, 2 notes. */
export const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/** A date without time: "2026-12-01" is a day, a time zone must not shift it. */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { dateStyle: 'medium' });
}

export const formatPredicate = (predicate: string): string => predicate.replace(/_/g, ' ');

export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(formatValue).join(', ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, v]) => `${key}: ${formatValue(v)}`)
      .join(', ');
  }
  return String(value);
}

export const formatObject = (fact: NamedFact): string =>
  fact.objectEntityName ?? formatValue(fact.objectValue);
