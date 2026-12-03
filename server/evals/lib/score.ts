/** tp: correct, fp: extra, fn: missed. fp = null for yes/no checks: they have nothing extra. */
export interface Counts {
  tp: number;
  fp: number | null;
  fn: number;
}

/** The score of one example. An example passes if it has no problems. */
export interface Score {
  counts: Record<string, Counts>;
  problems: string[];
}

export interface Quality extends Counts {
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : part / whole);

/** null: nothing to count. It is neither zero nor 100%. */
export function toQuality({ tp, fp, fn }: Counts): Quality {
  return {
    tp,
    fp,
    fn,
    precision: fp === null ? null : ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    f1: fp === null ? null : ratio(2 * tp, 2 * tp + fp + fn),
  };
}

export function sumCounts(all: ReadonlyArray<Record<string, Counts>>): Record<string, Counts> {
  const total: Record<string, Counts> = {};
  for (const counts of all) {
    for (const [name, c] of Object.entries(counts)) {
      const t = (total[name] ??= { tp: 0, fp: null, fn: 0 });
      t.tp += c.tp;
      if (c.fp !== null) t.fp = (t.fp ?? 0) + c.fp;
      t.fn += c.fn;
    }
  }
  return total;
}

/**
 * Finds the largest number of expected–actual pairs, each used at most once.
 * A greedy choice could take another pair's item and count a right answer as a mistake.
 * Returns the index of the actual item for each expected one, or -1.
 */
export function matchPairs<E, A>(
  expected: readonly E[],
  actual: readonly A[],
  fits: (e: E, a: A) => boolean,
): number[] {
  const ownerOf = new Map<number, number>();
  const assign = (e: number, tried: Set<number>): boolean => {
    for (const [a, candidate] of actual.entries()) {
      if (tried.has(a) || !fits(expected[e] as E, candidate)) continue;
      tried.add(a);
      const owner = ownerOf.get(a);
      if (owner === undefined || assign(owner, tried)) {
        ownerOf.set(a, e);
        return true;
      }
    }
    return false;
  };
  for (const e of expected.keys()) assign(e, new Set());
  const result = expected.map(() => -1);
  for (const [a, e] of ownerOf) result[e] = a;
  return result;
}
