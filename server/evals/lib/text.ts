export function normalize(text: string): string {
  return text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim();
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Does the text have a word that starts like this: "lactose" finds "lactose-free".
 * Variants go through a bar: "half marathon|half-marathon". A number must match in full.
 */
export function hasStem(text: string, stem: string): boolean {
  const haystack = normalize(text);
  return stem.split('|').some((variant) => {
    const needle = normalize(variant);
    if (!needle) throw new Error(`Empty variant in "${stem}"`);
    const tail = /\d$/.test(needle) ? '(?!\\d)' : '';
    return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(needle)}${tail}`, 'u').test(haystack);
  });
}

export const sameName = (a: string, b: string): boolean => normalize(a) === normalize(b);

/** The value of a fact in one line: { type: "latte" } → "type latte". */
export function flatten(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(flatten).join(' ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => `${key.replace(/_/g, ' ')} ${flatten(item)}`)
      .join(' ');
  }
  return String(value);
}
