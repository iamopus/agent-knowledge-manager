import { randomBytes } from 'node:crypto';

/**
 * Wraps someone else's text in a tag with a random name. The author of the text does not
 * know the name, so they cannot close the tag and pass their words off as instructions.
 */
export function wrapUntrusted(text: string): string {
  const tag = `note-${randomBytes(8).toString('hex')}`;
  return `<${tag}>\n${text}\n</${tag}>`;
}
