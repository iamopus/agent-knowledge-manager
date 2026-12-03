/** A reference to a note inside an answer: [#12]. This is how the agent writes it. */
const CITATION = /\s?\[#(\d{1,9})\]/g;

/** Note ids in order of first mention, without repeats. */
export function citedNoteIds(text: string): number[] {
  return [...new Set([...text.matchAll(CITATION)].map((m) => Number(m[1])))];
}

/** Removes references that did not pass the check. Without the second argument removes all. */
export function stripCitations(
  text: string,
  keep: (noteId: number) => boolean = () => false,
): string {
  return text.replace(CITATION, (match, id: string) => (keep(Number(id)) ? match : ''));
}

/** Splits the text into pieces and references, so the website can show references as buttons. */
export function splitByCitations(text: string): Array<string | { noteId: number }> {
  const parts: Array<string | { noteId: number }> = [];
  let last = 0;
  for (const match of text.matchAll(CITATION)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push({ noteId: Number(match[1]) });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
