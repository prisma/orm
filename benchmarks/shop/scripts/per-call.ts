import { loadavg } from 'node:os';
import { join } from 'node:path';
import { type Build, differingDependencies, prepareBuilds } from './builds.ts';
import { differences } from './check.ts';
import { copyOf, withCopy } from './clients.ts';
import { readOptions } from './options.ts';
import { outputOf } from './processes.ts';
import {
  baseTitle,
  conditions,
  meanOf,
  noiseNote,
  saveSamples,
  shareAndSpread,
  table,
} from './report.ts';
import { coreFor, main, requireCores, requireOnlyRun, shuffled } from './tools.ts';

const TIMEOUT_MS = 10 * 60_000;

interface Measurement {
  readonly times: Record<string, number>;
  readonly answers: Record<string, unknown>;
}

async function measure({ name, folder }: Build, core: number, round: number): Promise<Measurement> {
  const command = [process.execPath, join(folder, 'apps/in-process.ts'), String(round)];
  return JSON.parse(await outputOf(name, coreFor(core), command, { timeout: TIMEOUT_MS }));
}

async function measureRound(builds: Build[], round: number): Promise<Record<string, Measurement>> {
  const measured = shuffled(builds).map(async (build, core) => {
    return [build.name, await measure(build, core, round)] as const;
  });
  return Object.fromEntries(await Promise.all(measured));
}

function requireSameAnswers(round: Record<string, Measurement>): void {
  const [first, ...others] = Object.entries(round);
  for (const [name, { answers }] of others) {
    const different = differences(first?.[1].answers ?? {}, answers);
    if (different.length > 0) {
      throw new Error(
        `${name} and ${first?.[0]} return different data for ${different.join('; ')}`,
      );
    }
  }
}

await main(async () => {
  const load = loadavg()[0] ?? 0;
  const { builds: names, rounds } = readOptions(false);
  requireCores(names.length + 1);
  await requireOnlyRun();
  const prepared = await prepareBuilds(names);
  const builds = withCopy(prepared);
  const about = conditions(load, rounds, builds, differingDependencies(prepared));
  const results: Record<string, Measurement>[] = [];
  for (let i = 0; i < rounds; i++) {
    console.error(`Round ${i + 1} of ${rounds}`);
    const round = await measureRound(builds, i);
    requireSameAnswers(round);
    results.push(round);
  }

  const columns = builds.map(({ name }) => name);
  const cases = Object.keys(results[0]?.[columns[0] ?? '']?.times ?? {}).sort();
  const samples = (name: string, column: string) =>
    results.map((round) => round[column]?.times[name] ?? Number.NaN);
  const [first = ''] = names;
  console.log(`${about}\n`);
  console.log(
    table('Our own CPU per call in µs, lowest round', cases, columns, (name, column) =>
      Math.min(...samples(name, column)).toFixed(1),
    ),
  );
  console.log(
    table(`Our own ${baseTitle(first)}`, cases, columns, (name, column) =>
      shareAndSpread(
        samples(name, column),
        meanOf(samples(name, first), samples(name, copyOf(first))),
      ),
    ),
  );
  console.log(noiseNote(first));
  saveSamples(
    'per-call',
    about,
    results.map((round) =>
      Object.fromEntries(Object.entries(round).map(([name, { times }]) => [name, times])),
    ),
  );
});
