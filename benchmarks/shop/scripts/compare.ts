import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import { prepareBuilds, shop } from './builds.ts';
import { requireSameData } from './check.ts';
import { openDatabase } from './database.ts';
import { readOptions } from './options.ts';
import { conditions, medianRatio, percent, table } from './report.ts';
import { largest } from './requests.ts';
import { main, onCores, requireCores, requireTool } from './tools.ts';
import {
  prisma8,
  references,
  type Server,
  startServer,
  type Version,
  withCopy,
} from './versions.ts';

const CONNECTIONS = 10;
const WARM_UP_MS = 1000;
const SETTLE_MS = 400;
const MEASURE_MS = 2000;

interface Sample {
  readonly cpu: number;
  readonly perSecond: number;
}

const randomUrls = (server: Server, request: string) =>
  Array.from(
    { length: 3000 },
    () => `${server.url}/${request}?n=${1 + Math.floor(Math.random() * largest(request))}`,
  ).join('\n');

/** Sends one server requests for `ms`, and returns how many it answered. */
async function drive(server: Server, request: string, ms: number, cores: number[], id: number) {
  const urls = join(shop, '.builds', `urls-${id}`);
  writeFileSync(urls, randomUrls(server, request));
  const [command, args] = onCores(cores, [
    'oha',
    '--no-tui',
    ...['-z', `${ms}ms`, '-c', String(CONNECTIONS), '--output-format', 'json'],
    ...['--urls-from-file', urls],
  ]);
  const load = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const { statusCodeDistribution: statuses } = Object(await json(load.stdout));
  if (Object.keys(statuses).join() !== '200') {
    throw new Error(`${request} was answered with ${JSON.stringify(statuses)}`);
  }
  return Number(statuses['200']);
}

/** Runs all versions side by side, and returns a sample of each version for each request. */
async function measureRound(versions: Version[], requests: string[], round: number) {
  const cores = availableParallelism();
  const loadCores = Array.from(
    { length: Math.max(2, Math.floor((cores - versions.length) / 2)) },
    (_, i) => cores - 1 - i,
  );
  const servers: Server[] = [];
  const driveAll = (request: string, ms: number) =>
    Promise.all(servers.map((server, i) => drive(server, request, ms, loadCores, i)));
  const cpuOfAll = () =>
    Promise.all(servers.map(async (server) => Number(await server.get('cpu'))));
  try {
    for (const [i, version] of versions.entries()) {
      servers.push(await startServer(version, [(i + round) % versions.length]));
    }
    for (const request of requests) await driveAll(request, WARM_UP_MS);
    const samples: Record<string, Sample[]> = {};
    for (const request of requests) {
      await driveAll(request, SETTLE_MS);
      const before = await cpuOfAll();
      const answered = await driveAll(request, MEASURE_MS);
      const after = await cpuOfAll();
      samples[request] = answered.map((count, i) => ({
        cpu: ((after[i] ?? 0) - (before[i] ?? 0)) / count,
        perSecond: (count * 1000) / MEASURE_MS,
      }));
    }
    return samples;
  } finally {
    for (const server of servers) server.stop();
  }
}

await main(async () => {
  const { builds: names, rounds, requests } = readOptions();
  requireCores(names.length + 3 + 2);
  requireTool('oha', 'Install it from https://github.com/hatoo/oha.');
  const database = await openDatabase();
  try {
    const builds = prepareBuilds(names).map(prisma8);
    await requireSameData([...references(), ...builds], database);
    await database.query('vacuum analyze');

    const versions = [...references(), ...withCopy(builds)];
    const { rows } = await database.query('show server_version');
    const about = `${conditions(rounds, versions)}\n- PostgreSQL: ${rows[0].server_version}\n`;
    const results: Record<string, Sample[]>[] = [];
    for (let round = 0; round < rounds; round++) {
      console.error(`Round ${round + 1} of ${rounds}`);
      results.push(await measureRound(versions, requests, round));
    }

    const columns = versions.map(({ name }) => name);
    const samples = (request: string, column: string, value: keyof Sample) =>
      results.map((round) => round[request]?.[columns.indexOf(column)]?.[value] ?? Number.NaN);
    console.log(about);
    console.log(
      table('Node CPU per request in µs, lowest round', requests, columns, (request, column) =>
        Math.min(...samples(request, column, 'cpu')).toFixed(0),
      ),
    );
    console.log(
      table('Requests per second, highest round', requests, columns, (request, column) =>
        Math.max(...samples(request, column, 'perSecond')).toFixed(0),
      ),
    );
    const [first = ''] = names;
    for (const base of ['pg', 'prisma7', first]) {
      const title = `Node CPU as a share of ${base}, median of the rounds`;
      console.log(
        table(title, requests, columns, (request, column) =>
          percent(medianRatio(samples(request, column, 'cpu'), samples(request, base, 'cpu'))),
        ),
      );
    }
    console.log(`"${first} (copy)" is the same build as "${first}", so the difference is noise.`);
  } finally {
    await database.end();
  }
});
