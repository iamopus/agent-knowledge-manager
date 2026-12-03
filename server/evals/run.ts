/**
 * npm run evals -- [extractor|answers|duplicates] [--model M] [--reps N] [--only id1,id2]
 *                  [--timeout seconds] [--max-cost dollars]
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { evalsDatabaseUrl, recreateDatabase } from './lib/database.js';
import { hasPrice } from './lib/prices.js';
import type { ExampleResult } from './lib/runner.js';

const SUITES = ['extractor', 'answers', 'duplicates'] as const;
const TIMEZONE = 'Europe/Kyiv';

function readOptions() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      model: { type: 'string' },
      reps: { type: 'string', default: '1' },
      only: { type: 'string' },
      timeout: { type: 'string', default: '180' },
      'max-cost': { type: 'string', default: '5' },
    },
  });
  return {
    suites: z.array(z.enum(SUITES)).parse(positionals.length > 0 ? positionals : [...SUITES]),
    model: values.model,
    reps: z.coerce.number().int().positive().parse(values.reps),
    only: values.only?.split(',').map((id) => id.trim()),
    timeoutMs: z.coerce.number().positive().parse(values.timeout) * 1000,
    maxCost: z.coerce.number().positive().parse(values['max-cost']),
  };
}

/** Code version, to know what exactly was measured. */
function currentCommit(): string {
  try {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf-8' }).trim();
    const dirty = git('status', '--porcelain') ? ' + uncommitted changes' : '';
    return git('rev-parse', '--short', 'HEAD') + dirty;
  } catch {
    return 'unknown';
  }
}

async function main(): Promise<void> {
  const options = readOptions();

  loadDotenv({ path: new URL('../../.env', import.meta.url), quiet: true });
  const missing = ['DATABASE_URL', 'ANTHROPIC_API_KEY', 'VOYAGE_API_KEY'].filter(
    (key) => !process.env[key],
  );
  if (missing.length > 0) throw new Error(`Add to .env: ${missing.join(', ')}`);

  // config.ts reads the settings on first import, so we change them before that.
  const databaseUrl = evalsDatabaseUrl(process.env.DATABASE_URL ?? '');
  process.env.DATABASE_URL = databaseUrl;
  process.env.DAILY_TOKEN_LIMIT = '0';
  process.env.TIMEZONE = TIMEZONE;
  process.env.LOG_LEVEL = 'fatal';
  if (options.model) process.env.ANTHROPIC_MODEL = options.model;

  const { config } = await import('../src/core/config.js');
  if (!hasPrice(config.ANTHROPIC_MODEL)) {
    throw new Error(
      `No price for ${config.ANTHROPIC_MODEL}, so the cost limit will not work. Add it to prices.ts`,
    );
  }

  console.log('Preparing the pkm_evals database…');
  await recreateDatabase(databaseUrl);

  const { closePool } = await import('../src/core/db/client.js');
  const { runSuite } = await import('./lib/runner.js');
  const { summarize, writeReport } = await import('./lib/report.js');
  const suites = {
    extractor: (await import('./suites/extractor.js')).extractorSuite,
    answers: (await import('./suites/answers.js')).answersSuite,
    duplicates: (await import('./suites/duplicates.js')).duplicatesSuite,
  };
  const resultsDir = fileURLToPath(new URL('./results', import.meta.url));

  let allValid = true;
  try {
    for (const name of options.suites) {
      console.log(`\n${name}, model ${config.ANTHROPIC_MODEL}`);
      const info = {
        model: config.ANTHROPIC_MODEL,
        startedAt: new Date().toISOString(),
        commit: currentCommit(),
        reps: options.reps,
        timezone: TIMEZONE,
      };
      const runOptions = {
        reps: options.reps,
        timeoutMs: options.timeoutMs,
        maxCost: options.maxCost,
        ...(options.only ? { only: options.only } : {}),
        onResult: (r: ExampleResult, done: number, total: number) => {
          const mark = r.outcome === 'error' ? 'failure' : r.passed ? 'pass' : 'wrong';
          console.log(`[${done}/${total}] ${r.id}: ${mark}, ${(r.ms / 1000).toFixed(1)} s`);
          for (const p of [...(r.error ? [r.error] : []), ...(r.score?.problems ?? [])]) {
            console.log(`    ${p}`);
          }
        },
      };
      // Every suite has its own example type, so the choice is explicit.
      const run =
        name === 'extractor'
          ? await runSuite(suites.extractor, runOptions)
          : name === 'answers'
            ? await runSuite(suites.answers, runOptions)
            : await runSuite(suites.duplicates, runOptions);

      const summary = summarize(run, info);
      allValid &&= summary.valid;
      const { passed, total } = summary.passed;
      console.log(`\nPassed examples: ${passed} of ${total}. Failures: ${summary.errors}.`);
      if (run.stopped) console.log(`Stopped: ${run.stopped}`);
      console.log(`Report: ${await writeReport(resultsDir, run, info)}`);
    }
  } finally {
    await closePool();
  }
  // An incomplete run is not a result.
  if (!allValid) process.exitCode = 2;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
