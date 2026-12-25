import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { type Build, prepareBuilds } from './builds.ts';
import { readOptions } from './options.ts';
import { conditions, medianRatio, percent, table } from './report.ts';
import { main, onCores, requireCores } from './tools.ts';
import { withCopy } from './versions.ts';

async function measure({ name, folder }: Build, core: number): Promise<Record<string, number>> {
  const [command, args] = onCores([core], [process.execPath, join(folder, 'apps/per-call.ts')]);
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  return json(child.stdout).then(Object, () => {
    throw new Error(`The measurement of ${name} failed`);
  });
}

await main(async () => {
  const { builds: names, rounds } = readOptions();
  requireCores(names.length + 1);
  const builds = withCopy(prepareBuilds(names));
  const about = conditions(rounds, builds);
  const results: Record<string, number>[][] = [];
  for (let round = 0; round < rounds; round++) {
    console.error(`Round ${round + 1} of ${rounds}`);
    results.push(
      await Promise.all(builds.map((build, i) => measure(build, (i + round) % builds.length))),
    );
  }

  const columns = builds.map(({ name }) => name);
  const cases = Object.keys(results[0]?.[0] ?? {});
  const samples = (name: string, column: string) =>
    results.map((round) => round[columns.indexOf(column)]?.[name] ?? Number.NaN);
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
