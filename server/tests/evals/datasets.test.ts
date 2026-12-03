import { describe, expect, it } from 'vitest';
import {
  canonicalPredicate,
  describePredicates,
  PREDICATES,
} from '../../src/core/extractor/predicates.js';
import { hasStem, sameName } from '../../evals/lib/text.js';
import { answersSuite, worlds } from '../../evals/suites/answers.js';
import { duplicatesSuite } from '../../evals/suites/duplicates.js';
import { extractorExampleSchema, extractorSuite } from '../../evals/suites/extractor.js';

const extractor = await extractorSuite.load();
const answers = await answersSuite.load();
const duplicates = await duplicatesSuite.load();

describe('list of predicates', () => {
  it('no repeats, snake_case, each one is in the prompt', () => {
    const forms = PREDICATES.flatMap((p) => [p.name, ...(p.forms ?? [])]);
    expect(new Set(forms).size).toBe(forms.length);
    for (const form of forms) {
      expect(form).toMatch(/^[\p{L}0-9_]+$/u);
      expect(describePredicates()).toContain(form);
    }
  });

  it('brings all forms of a predicate to one', () => {
    expect(canonicalPredicate('Was_in')).toBe('visited');
    expect(canonicalPredicate('own_predicate')).toBe('own_predicate');
  });

  it('a dataset with a predicate that is not in the list does not load', () => {
    const result = extractorExampleSchema.safeParse({
      id: 'x',
      group: 'x',
      content: 'x',
      facts: [{ subject: 'Sveta', predicate: 'drinks_coffee' }],
    });
    expect(result.error?.issues[0]?.message).toContain('drinks_coffee');
  });
});

describe('datasets', () => {
  it('facts speak only about the listed entities', () => {
    const all = [
      ...extractor.map((e) => ({ id: e.id, entities: e.entities, facts: e.facts })),
      ...duplicates.map((e) => ({
        id: e.id,
        entities: e.entities,
        facts: [...e.current, ...e.outdated, ...e.notCurrent],
      })),
    ];
    for (const { id, entities, facts } of all) {
      const names = entities.flatMap((e) => e.names);
      for (const f of facts) {
        for (const name of [f.subject, ...(f.objectEntity ? [f.objectEntity] : [])]) {
          expect(
            names.some((n) => sameName(n, name)),
            `${id}: ${name}`,
          ).toBe(true);
        }
      }
    }
  });

  it('one name does not fit two entities of the same type', () => {
    for (const { id, entities } of [...extractor, ...duplicates]) {
      const keys = entities.flatMap((e) => e.type.flatMap((t) => e.names.map((n) => `${t}:${n}`)));
      expect(new Set(keys).size, id).toBe(keys.length);
    }
  });

  it('a required fact always checks the value too', () => {
    const facts = [
      ...extractor.flatMap((e) => e.facts),
      ...duplicates.flatMap((e) => [...e.current, ...e.outdated, ...e.notCurrent]),
    ];
    for (const f of facts.filter((x) => !x.optional)) {
      expect(f.object ?? f.objectEntity, f.subject).toBeDefined();
    }
  });

  it('there are examples of both kinds', () => {
    expect(extractor.filter((e) => !e.isNote).length).toBeGreaterThanOrEqual(3);
    expect(answers.filter((e) => e.group === 'no answer').length).toBeGreaterThanOrEqual(8);
    for (const group of ['same', 'different', 'change', 'unchanged']) {
      const count = duplicates.filter((e) => e.group === group).length;
      expect(count, group).toBeGreaterThanOrEqual(3);
    }
  });

  it('the question does not give away the answer', () => {
    for (const e of answers) {
      for (const stem of e.include) expect(hasStem(e.question, stem), e.id).toBe(false);
    }
  });

  it('a forbidden word is not among the required ones', () => {
    for (const e of answers) {
      const required = e.include.join(' | ');
      for (const stem of e.exclude) expect(hasStem(required, stem), e.id).toBe(false);
    }
  });

  it('the notes of the world contain the words of the right answer', () => {
    // These answers must be worked out, they are not written anywhere.
    const computed = ['age', 'visit-date', 'prague-date'];
    for (const e of answers.filter((x) => !computed.includes(x.id))) {
      const sources = [...e.sources, ...e.otherSources];
      const text = (worlds[e.world]?.notes ?? [])
        .filter((n) => sources.includes(n.key))
        .map((n) => n.text)
        .join('\n');
      for (const stem of e.include) expect(hasStem(text, stem), `${e.id}: ${stem}`).toBe(true);
    }
  });

  it('no note appears in the prompt examples', async () => {
    const { readFile } = await import('node:fs/promises');
    const url = new URL('../../src/core/extractor/extractorAgent.ts', import.meta.url);
    const prompt = await readFile(url, 'utf-8');
    for (const e of extractor) expect(prompt, e.id).not.toContain(e.content);
  });
});
