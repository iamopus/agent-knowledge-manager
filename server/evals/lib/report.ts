import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withoutDate } from './prices.js';
import type { ExampleResult, RunResult } from './runner.js';
import { sumCounts, toQuality, type Quality } from './score.js';

export interface RunInfo {
  model: string;
  startedAt: string;
  commit: string;
  reps: number;
  timezone: string;
}

interface Share {
  passed: number;
  total: number;
}

export interface Summary {
  suite: string;
  info: RunInfo;
  planned: number;
  /** How many examples were scored: without failures. */
  scored: number;
  incomplete: number;
  errors: number;
  stopped: string | null;
  /** The run is complete, without failures, and the right model answered. Otherwise do not compare the numbers. */
  valid: boolean;
  servedModels: string[];
  sameModel: boolean;
  passed: Share;
  /** Share of passed examples in each repeat. Shows how random the number is. */
  passRateByRep: number[];
  groups: Record<string, Share>;
  quality: Record<string, Quality>;
  cost: number | null;
  costPerExample: number | null;
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number };
  ms: { p50: number; p95: number; max: number } | null;
}

/** The nearest value from above: p95 of 20 is the nineteenth. */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

const share = (results: readonly ExampleResult[]): Share => ({
  passed: results.filter((r) => r.passed).length,
  total: results.length,
});

export function summarize(run: RunResult, info: RunInfo): Summary {
  const scored = run.results.filter((r) => r.score !== null);
  const calls = run.results.flatMap((r) => r.calls);
  const claude = calls.filter((c) => c.provider === 'anthropic');
  const served = [...new Set(claude.flatMap((c) => (c.model ? [c.model] : [])))].sort();
  const sameModel = served.every((m) => withoutDate(m) === withoutDate(info.model));
  const errors = run.results.length - scored.length;
  const costs = run.results.map((r) => r.cost);
  const cost = costs.includes(null) ? null : costs.reduce<number>((s, c) => s + (c ?? 0), 0);

  const groups: Record<string, Share> = {};
  for (const name of new Set(scored.map((r) => r.group))) {
    groups[name] = share(scored.filter((r) => r.group === name));
  }
  const passRateByRep: number[] = [];
  for (let rep = 1; rep <= info.reps; rep++) {
    const { passed, total } = share(scored.filter((r) => r.rep === rep));
    if (total > 0) passRateByRep.push(passed / total);
  }

  const tokens = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  for (const call of claude) {
    tokens.input += call.tokens.input;
    tokens.output += call.tokens.output;
    tokens.cacheWrite += call.tokens.cacheWrite;
    tokens.cacheRead += call.tokens.cacheRead;
  }
  const times = scored.map((r) => r.ms);

  return {
    suite: run.suite,
    info,
    planned: run.planned,
    scored: scored.length,
    incomplete: run.results.filter((r) => r.outcome === 'incomplete').length,
    errors,
    stopped: run.stopped,
    valid: errors === 0 && scored.length === run.planned && sameModel,
    servedModels: served,
    sameModel,
    passed: share(scored),
    passRateByRep,
    groups,
    quality: Object.fromEntries(
      Object.entries(sumCounts(scored.flatMap((r) => (r.score ? [r.score.counts] : [])))).map(
        ([name, counts]) => [name, toQuality(counts)],
      ),
    ),
    cost,
    costPerExample: cost === null || run.results.length === 0 ? null : cost / run.results.length,
    tokens,
    ms:
      times.length === 0
        ? null
        : { p50: percentile(times, 50), p95: percentile(times, 95), max: Math.max(...times) },
  };
}

const percent = (value: number | null): string =>
  value === null ? '—' : `${(value * 100).toFixed(1)}%`;
const percentOf = ({ passed, total }: Share): string =>
  `${percent(total === 0 ? null : passed / total)} (${passed} of ${total})`;
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const dollars = (value: number | null, digits: number): string =>
  value === null ? 'unknown, the model price is not in prices.ts' : `$${value.toFixed(digits)}`;

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export function toMarkdown(s: Summary, results: readonly ExampleResult[]): string {
  const lines = [
    `# Evals: ${s.suite}`,
    '',
    ...(s.valid
      ? []
      : [
          `> **The numbers are incomplete, do not compare them.** ${[
            s.stopped ? `Stopped: ${s.stopped}.` : '',
            s.errors > 0 ? `Failures: ${s.errors}.` : '',
            s.sameModel ? '' : 'A different model answered.',
            `Scored ${s.scored} of ${s.planned}.`,
          ]
            .filter(Boolean)
            .join(' ')}`,
          '',
        ]),
    '| | |',
    '| --- | --- |',
    `| Model | ${s.info.model} (answered: ${s.servedModels.join(', ') || 'none'}) |`,
    `| Started | ${s.info.startedAt} |`,
    `| Commit | ${s.info.commit} |`,
    `| Repeats | ${s.info.reps} |`,
    `| **Passed examples** | **${percentOf(s.passed)}** |`,
    ...(s.passRateByRep.length > 1
      ? [
          `| Spread between repeats | ${percent(Math.min(...s.passRateByRep))} … ${percent(Math.max(...s.passRateByRep))} |`,
        ]
      : []),
    `| Agent did not finish | ${s.incomplete} |`,
    `| Failures, not scored | ${s.errors} |`,
    `| Cost of the run | ${dollars(s.cost, 4)} |`,
    `| Cost per example | ${dollars(s.costPerExample, 5)} |`,
    `| Time per example | ${s.ms ? `median ${seconds(s.ms.p50)}, p95 ${seconds(s.ms.p95)}, max ${seconds(s.ms.max)}` : '—'} |`,
    `| Claude tokens | input ${s.tokens.input}, output ${s.tokens.output}, cache write ${s.tokens.cacheWrite}, cache read ${s.tokens.cacheRead} |`,
    '',
    '## What was checked',
    '',
    '| | Precision | Recall | F1 | Correct | Extra | Missed |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...Object.entries(s.quality).map(
      ([name, q]) =>
        `| ${name} | ${percent(q.precision)} | ${percent(q.recall)} | ${percent(q.f1)} | ${q.tp} | ${q.fp ?? '—'} | ${q.fn} |`,
    ),
    '',
    '## By group',
    '',
    '| Group | Passed examples |',
    '| --- | --- |',
    ...Object.entries(s.groups).map(([name, g]) => `| ${name} | ${percentOf(g)} |`),
  ];

  const bad = results.filter((r) => !r.passed);
  if (bad.length > 0) {
    lines.push(
      '',
      '## What went wrong',
      '',
      '| Example | Repeat | What happened |',
      '| --- | --- | --- |',
    );
    for (const r of bad) {
      const reasons = [...(r.error ? [r.error] : []), ...(r.score?.problems ?? [])];
      lines.push(`| ${r.id} | ${r.rep} | ${reasons.map(cell).join('<br>')} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Writes a short report (.md) and a full one with all agent steps (.json). */
export async function writeReport(dir: string, run: RunResult, info: RunInfo): Promise<string> {
  const summary = summarize(run, info);
  const stamp = info.startedAt.replace(/[:.]/g, '-');
  const base = path.join(dir, `${stamp}_${run.suite}_${info.model.replace(/[^\w.-]/g, '_')}`);
  await mkdir(dir, { recursive: true });
  await writeFile(`${base}.json`, JSON.stringify({ summary, results: run.results }, null, 2));
  await writeFile(`${base}.md`, toMarkdown(summary, run.results));
  return `${base}.md`;
}
