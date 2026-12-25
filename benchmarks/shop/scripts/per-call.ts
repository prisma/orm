import { spawn } from 'node:child_process';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { type Build, prepareBuilds } from './builds.ts';
import { differences } from './check.ts';
import { readOptions } from './options.ts';
import { conditions, medianRatio, percent, table } from './report.ts';
import { main, onCores, requireCores, requireOnlyRun, shuffled } from './tools.ts';
import { withCopy } from './versions.ts';

interface Measurement {
  readonly times: Record<string, number>;
  readonly answers: Record<string, unknown>;
}

async function measure({ name, folder }: Build, core: number, round: number): Promise<Measurement> {
  const [command, args] = onCores(
    [core],
    [process.execPath, join(folder, 'apps/per-call.ts'), String(round)],
  );
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  return json(child.stdout).then(Object, () => {
    throw new Error(`The measurement of ${name} failed`);
  });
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
  const builds = withCopy(prepareBuilds(names));
  const about = conditions(load, rounds, builds);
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
    table(`As a share of ${first}, median of the rounds`, cases, columns, (name, column) =>
      percent(medianRatio(samples(name, column), samples(name, first))),
    ),
  );
  console.log(`"${first} (copy)" is the same build as "${first}", so the difference is noise.`);
});
