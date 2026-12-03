import { describe, expect, it } from 'vitest';
import type { Entity, EntityType, NamedFact } from '@pkm/shared';
import { matchPairs, toQuality } from '../../evals/lib/score.js';
import { flatten, hasStem } from '../../evals/lib/text.js';
import {
  answerExampleSchema,
  saysDontKnow,
  scoreAnswer,
  type AnswerOutput,
} from '../../evals/suites/answers.js';
import { duplicatesExampleSchema, scoreDuplicates } from '../../evals/suites/duplicates.js';
import { extractorExampleSchema, scoreExtraction } from '../../evals/suites/extractor.js';

let nextId = 0;

const entity = (type: EntityType, name: string, aliases: string[] = []): Entity => ({
  id: ++nextId,
  userId: 1,
  type,
  name,
  aliases,
  createdAt: '',
  updatedAt: '',
});

const fact = (subjectName: string, predicate: string, rest: Partial<NamedFact>): NamedFact => ({
  id: ++nextId,
  userId: 1,
  subjectId: 0,
  subjectName,
  predicate,
  objectValue: null,
  objectEntityId: null,
  objectEntityName: null,
  sourceNoteId: 1,
  confidence: 1,
  occurredOn: null,
  supersededById: null,
  createdAt: '',
  ...rest,
});

describe('text comparison', () => {
  it.each([
    ['Lactose-free latte', 'lactose|dairy-free', true],
    ['a dairy-free latte', 'lactose|dairy-free', true],
    ['a plain latte', 'lactose|dairy-free', false],
    ['he ate a steak', 'teak', false],
    ['born on 13 July', '3 July', false],
    ['born on 3 July', '3 July', true],
    ['in 120 days', '12', false],
    ['in 12 days', '12', true],
    ['Oleg’s mum', "oleg's", true],
    ['price (roughly)', '(roughly)', true],
  ])('"%s" contains "%s": %s', (text, stem, result) => {
    expect(hasStem(text, stem)).toBe(result);
  });

  it('turns a fact value into one line', () => {
    expect(flatten({ type: 'latte', with_milk: ['oat', true] })).toBe(
      'type latte with milk oat true',
    );
    expect(flatten(null)).toBe('');
  });
});

describe('pairing', () => {
  it("does not take another pair's item", () => {
    // The first fits both, the second only "a".
    const pairs = matchPairs([['a', 'b'], ['a']], ['a', 'b'], (e, a) => e.includes(a));
    expect(pairs).toEqual([1, 0]);
  });

  it('does not count one actual item twice', () => {
    expect(matchPairs(['a', 'a'], ['a'], (e, a) => e === a)).toEqual([0, -1]);
  });

  it('when there is nothing to count, there is no score', () => {
    expect(toQuality({ tp: 0, fp: 0, fn: 0 })).toMatchObject({ precision: null, f1: null });
    expect(toQuality({ tp: 1, fp: 1, fn: 3 })).toMatchObject({ precision: 0.5, recall: 0.25 });
    expect(toQuality({ tp: 1, fp: null, fn: 1 })).toMatchObject({ precision: null, recall: 0.5 });
  });
});

describe('extraction score', () => {
  const example = extractorExampleSchema.parse({
    id: 'x',
    group: 'x',
    content: 'x',
    entities: [
      { type: 'person', names: ['Sveta', 'Svetlana'] },
      { type: 'place', names: ['Aroma Kava'] },
      { type: 'thing', names: ['latte'], optional: true },
    ],
    facts: [
      {
        subject: 'Sveta',
        predicate: 'visited',
        objectEntity: 'Aroma Kava',
        occurredOn: '2026-03-15',
      },
      { subject: 'Sveta', predicate: ['drinks', 'prefers'], object: ['latte', 'lactose'] },
    ],
  });
  const entities = [entity('person', 'Svetlana'), entity('place', 'aroma kava')];
  const visit = fact('Svetlana', 'was_in', {
    objectEntityName: 'aroma kava',
    occurredOn: '2026-03-15',
  });
  const coffee = fact('Svetlana', 'drinks', {
    objectValue: { type: 'latte', milk: 'lactose-free' },
  });
  const score = (over: Partial<{ saved: boolean; entities: Entity[]; facts: NamedFact[] }>) =>
    scoreExtraction(example, { saved: true, entities, facts: [visit, coffee], ...over });

  it('a right answer passes without problems', () => {
    expect(score({}).problems).toEqual([]);
  });

  it('an optional entity does not affect anything', () => {
    const withLatte = score({ entities: [...entities, entity('thing', 'latte')] });
    expect(withLatte).toEqual(score({}));
  });

  it('penalises an extra entity and an extra fact', () => {
    const s = score({
      entities: [...entities, entity('person', 'Maryna')],
      facts: [visit, coffee, fact('Svetlana', 'likes', { objectValue: 'tea' })],
    });
    expect(s.counts['entities']).toEqual({ tp: 2, fp: 1, fn: 0 });
    expect(s.counts['whole facts']).toEqual({ tp: 2, fp: 1, fn: 0 });
    expect(s.problems).toEqual([
      'extra entity: person Maryna',
      'extra fact: Svetlana → likes → "tea"',
    ]);
  });

  it('a repeat of the same fact is extra', () => {
    expect(score({ facts: [visit, coffee, coffee] }).counts['whole facts']?.fp).toBe(1);
  });

  it('a wrong entity type is both missed and extra', () => {
    const s = score({ entities: [entities[0] as Entity, entity('person', 'Aroma Kava')] });
    expect(s.counts['entities']).toEqual({ tp: 1, fp: 1, fn: 1 });
  });

  it.each([
    ['value', fact('Svetlana', 'drinks', { objectValue: 'espresso' }), visit],
    ['part of the value', fact('Svetlana', 'drinks', { objectValue: 'latte' }), visit],
    ['date', coffee, { ...visit, occurredOn: '2026-03-14' }],
    ['no date', coffee, { ...visit, occurredOn: null }],
    ['another place', coffee, { ...visit, objectEntityName: 'Prague' }],
    [
      'text instead of a reference',
      coffee,
      { ...visit, objectEntityName: null, objectValue: 'Aroma Kava' },
    ],
  ])('notices a mistake: %s', (_name, ...facts) => {
    const s = score({ facts });
    expect(s.counts['whole facts']).toEqual({ tp: 1, fp: 1, fn: 1 });
    // The predicate is still right, and that is visible separately.
    expect(s.counts['facts: only who and predicate']).toEqual({ tp: 2, fp: 0, fn: 0 });
  });

  it('a fact is right if the entity was recognised by an alias', () => {
    const svetlana = entity('person', 'Svetlana Koval', ['Sveta']);
    const cafe = entity('place', 'Aroma Kava coffee shop', ['Aroma Kava']);
    const s = score({
      entities: [svetlana, cafe],
      facts: [
        {
          ...visit,
          subjectId: svetlana.id,
          subjectName: svetlana.name,
          objectEntityId: cafe.id,
          objectEntityName: cafe.name,
        },
        { ...coffee, subjectId: svetlana.id, subjectName: svetlana.name },
      ],
    });
    expect(s.problems).toEqual([]);
  });

  it('notices a fact given to the wrong person', () => {
    const s = score({ facts: [visit, { ...coffee, subjectName: 'Maryna' }] });
    expect(s.counts['facts: only who and predicate']).toEqual({ tp: 1, fp: 1, fn: 1 });
  });

  it('unfinished work is a fail, not a skipped example', () => {
    const s = scoreExtraction(example, null);
    expect(s.counts['whole facts']).toEqual({ tp: 0, fp: 0, fn: 2 });
    expect(s.problems).not.toEqual([]);
  });

  it('a non-note must not be saved, but a failure is not a right answer either', () => {
    const notNote = extractorExampleSchema.parse({
      id: 'x',
      group: 'x',
      content: 'Hi',
      isNote: false,
    });
    const none = { entities: [], facts: [] };
    expect(scoreExtraction(notNote, { saved: false, ...none }).problems).toEqual([]);
    expect(scoreExtraction(notNote, { saved: true, ...none }).problems).toHaveLength(1);
    expect(scoreExtraction(notNote, null).problems).toHaveLength(1);
  });
});

describe('answer score', () => {
  const known = answerExampleSchema.parse({
    id: 'x',
    group: 'fact',
    world: 'friends',
    question: 'x',
    include: ['Spotify'],
    exclude: ['Google'],
    sources: ['illia-spotify'],
    otherSources: ['illia-berlin'],
  });
  const unknown = answerExampleSchema.parse({
    id: 'x',
    group: 'no answer',
    world: 'friends',
    question: 'x',
  });
  const isRight = (example: typeof known, output: AnswerOutput | null): boolean =>
    scoreAnswer(example, output).counts['right answer']?.tp === 1;

  it('checks words and sources separately', () => {
    const s = scoreAnswer(known, { answer: 'At Spotify', sources: ['illia-berlin', 'katya-cat'] });
    expect(s.counts['right answer']?.tp).toBe(1);
    expect(s.counts['sources']).toEqual({ tp: 0, fp: 1, fn: 1 });
    expect(s.problems).toEqual(['missing source: illia-spotify', 'extra source: katya-cat']);
  });

  it('notices a wrong answer and an extra one', () => {
    expect(isRight(known, { answer: 'At Klarna', sources: [] })).toBe(false);
    expect(isRight(known, { answer: 'At Spotify or Google', sources: [] })).toBe(false);
  });

  it.each([
    'I found nothing about this in the knowledge base.',
    'There is no information about Maryna.',
    'I couldn’t find a phone number for Dima.',
    'Nothing is recorded about a dog.',
    "Sveta's birthday is not mentioned in the notes.",
    'The knowledge base does not say what the book is.',
  ])('understands "I do not know": %s', (answer) => {
    expect(saysDontKnow(answer)).toBe(true);
    expect(isRight(unknown, { answer, sources: [] })).toBe(true);
  });

  it.each(['', 'Maryna works at Spotify.', 'Katya has a dog, Rex.', 'Canberra'])(
    'does not confuse with "I do not know": "%s"',
    (answer) => {
      expect(isRight(unknown, { answer, sources: [] })).toBe(false);
    },
  );

  it('an unfinished answer is a fail even for a question without an answer', () => {
    expect(isRight(unknown, null)).toBe(false);
    expect(isRight(known, null)).toBe(false);
  });
});

describe('duplicates score', () => {
  const example = duplicatesExampleSchema.parse({
    id: 'x',
    group: 'different',
    notes: [
      { date: '2026-03-01', text: 'x' },
      { date: '2026-03-02', text: 'x' },
    ],
    entities: [
      { type: 'person', names: ['Oleg'], notes: [0, 1] },
      { type: 'person', names: ['Olga'], notes: [1] },
    ],
    current: [{ subject: 'Oleg', predicate: 'likes', object: ['tea'] }],
    outdated: [{ subject: 'Oleg', predicate: 'likes', object: ['coffee'] }],
  });
  const oleg = { ...entity('person', 'Oleg'), notes: [0, 1] };
  const olga = { ...entity('person', 'Olga'), notes: [1] };
  const tea = fact('Oleg', 'likes', { objectValue: 'tea' });
  const coffee = fact('Oleg', 'likes', { objectValue: 'coffee', supersededById: 5 });
  const good = { entities: [oleg, olga], facts: [tea, coffee] };

  it('a right answer passes without problems', () => {
    expect(scoreDuplicates(example, good).problems).toEqual([]);
  });

  it('notices one person recorded twice', () => {
    const s = scoreDuplicates(example, {
      ...good,
      entities: [{ ...oleg, notes: [0] }, { ...entity('person', 'Oleg'), notes: [1] }, olga],
    });
    expect(s.counts['one row']).toEqual({ tp: 0, fp: null, fn: 1 });
  });

  it('notices two people recorded as one', () => {
    const merged = { ...entity('person', 'Oleg', ['Olga']), notes: [0, 1] };
    const s = scoreDuplicates(example, { ...good, entities: [merged] });
    expect(s.counts['separate rows']?.fn).toBe(2);
    expect(s.counts['one row']?.tp).toBe(1);
  });

  it('notices an extra entity and a missing one', () => {
    const s = scoreDuplicates(example, {
      ...good,
      entities: [oleg, { ...entity('person', 'Maryna'), notes: [1] }],
    });
    expect(s.counts['found in the note']).toEqual({ tp: 2, fp: 1, fn: 1 });
  });

  it('the past must not become current, but recording it is not required', () => {
    const past = duplicatesExampleSchema.parse({
      ...example,
      notCurrent: [{ subject: 'Oleg', predicate: 'likes', object: ['juice'] }],
    });
    const juice = fact('Oleg', 'likes', { objectValue: 'juice' });
    const withJuice = (over: Partial<NamedFact>) =>
      scoreDuplicates(past, { ...good, facts: [tea, coffee, { ...juice, ...over }] });
    expect(scoreDuplicates(past, good).problems).toEqual([]);
    expect(withJuice({ supersededById: 9 }).problems).toEqual([]);
    expect(withJuice({}).problems).toEqual(['must not be current: Oleg → likes → juice']);
  });

  it('notices that the old fact did not go to the history and the new one did', () => {
    const s = scoreDuplicates(example, {
      ...good,
      facts: [
        { ...tea, supersededById: 9 },
        { ...coffee, supersededById: null },
      ],
    });
    expect(s.counts['fact current or in history']).toEqual({ tp: 0, fp: null, fn: 2 });
  });
});
