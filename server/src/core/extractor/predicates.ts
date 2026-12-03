/**
 * The single list of predicates. Both the agent prompt and the eval datasets read it,
 * so they cannot drift apart.
 */
export interface Predicate {
  name: string;
  /** Other spellings of the same predicate. */
  forms?: readonly string[];
  meaning: string;
}

export const PREDICATES: readonly Predicate[] = [
  { name: 'likes', meaning: 'enjoys something' },
  { name: 'dislikes', meaning: 'does not like something' },
  { name: 'prefers', meaning: 'chooses one thing over another' },
  { name: 'drinks', meaning: 'a drink they have' },
  { name: 'does_not_drink', meaning: 'a drink they do not have' },
  { name: 'eats', meaning: 'food they eat' },
  { name: 'does_not_eat', meaning: 'food they do not eat' },
  { name: 'cannot_tolerate', meaning: 'an allergy or intolerance' },
  { name: 'reads', meaning: 'a book or an author' },
  { name: 'watches', meaning: 'a film or a series' },
  { name: 'listens_to', meaning: 'music or a podcast' },
  { name: 'has_hobby', meaning: 'a hobby' },
  { name: 'does_activity', meaning: 'a sport or an activity' },
  { name: 'studies', meaning: 'a language, a subject, a field' },
  { name: 'works_at', meaning: 'a company or a workplace' },
  { name: 'job_title', meaning: 'what they work as' },
  { name: 'studies_at', meaning: 'a school, a university, a course' },
  { name: 'lives_in', meaning: 'a city, a country, an address; moving house goes here too' },
  { name: 'visited', forms: ['was_in', 'went_to'], meaning: 'has been to a place' },
  {
    name: 'plans_to_visit',
    forms: ['will_visit'],
    meaning: 'a future trip',
  },
  { name: 'located_in', meaning: 'where a place is' },
  { name: 'offers', meaning: 'what a venue or a shop has' },
  { name: 'is', meaning: 'who or what it is: "the user\'s girlfriend", "a cat"' },
  { name: 'relative_of', meaning: 'family, when both people are named in the note' },
  { name: 'dating', meaning: 'a romantic relationship' },
  { name: 'friend_of', meaning: 'they are friends' },
  { name: 'colleague_of', meaning: 'they work together' },
  { name: 'has', forms: ['owns'], meaning: 'a pet or a thing' },
  { name: 'created', forms: ['wrote'], meaning: 'the author of a book, an album, a project' },
  { name: 'birthday', meaning: 'a date of birth' },
];

const nameByForm = new Map(
  PREDICATES.flatMap((p) => [p.name, ...(p.forms ?? [])].map((form) => [form, p.name] as const)),
);

/** "was_in" → "visited". A predicate that is not in the list is returned as is. */
export function canonicalPredicate(predicate: string): string {
  const key = predicate.trim().toLowerCase();
  return nameByForm.get(key) ?? key;
}

export function describePredicates(): string {
  return PREDICATES.map((p) => {
    const forms = p.forms ? ` (or ${p.forms.join(', ')})` : '';
    return `  ${p.name}${forms} — ${p.meaning}`;
  }).join('\n');
}
