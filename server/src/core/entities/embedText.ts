import type { EntityType } from '@pkm/shared';

/**
 * The text that is embedded for an entity:
 *   "{type}: {name} ({aliases.join(', ')})"
 * The type matters: "Apple" as a person and "Apple" as a thing mean different things.
 */
export function buildEntityEmbedText(input: {
  type: EntityType;
  name: string;
  aliases: ReadonlyArray<string>;
}): string {
  const aliases = input.aliases.filter((a) => a.trim().length > 0);
  const aliasPart = aliases.length > 0 ? ` (${aliases.join(', ')})` : '';
  return `${input.type}: ${input.name}${aliasPart}`;
}
