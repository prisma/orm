import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism, loadavg } from 'node:os';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';
import type pg from 'pg';
import { prepareBuilds, shop } from './builds.ts';
import { requireSameData } from './check.ts';
import { openDatabase, resetRows } from './database.ts';
import { readOptions } from './options.ts';
import { conditions, medianRatio, percent, table } from './report.ts';
import { largest } from './requests.ts';
import { main, onCores, requireCores, requireOnlyRun, requireTool, shuffled } from './tools.ts';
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

/** Samples by request, and then by version. */
type Round = Record<string, Record<string, Sample>>;

const randomUrls = (server: Server, request: string) =>
  Array.from(
    { length: 3000 },
    () => `${server.url}/${request}?n=${1 + Math.floor(Math.random() * largest(request))}`,
  ).join('\n');

/**
 * Sends one server requests for `ms`, waits for its last answers, because the server's CPU time
 * includes them, and returns how many it answered.
 */
async function drive(server: Server, request: string, ms: number, cores: number[], id: number) {
  const urls = join(shop, '.builds', `urls-${id}`);
  writeFileSync(urls, randomUrls(server, request));
  const [command, args] = onCores(cores, [
    'oha',
    '--no-tui',
    '--wait-ongoing-requests-after-deadline',
    ...['-z', `${ms}ms`, '-c', String(CONNECTIONS), '--output-format', 'json'],
    ...['--urls-from-file', urls],
  ]);
  const load = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const result = Object(await json(load.stdout));
  const { statusCodeDistribution: statuses, errorDistribution: errors } = result;
  if (Object.keys(statuses).join() !== '200' || Object.keys(errors).length > 0) {
    throw new Error(`${request} was answered with ${JSON.stringify({ statuses, errors })}`);
  }
  return { count: Number(statuses['200']), perSecond: Number(result.summary.requestsPerSec) };
}

/**
 * Runs all versions side by side, and returns a sample for each request and version. The versions
 * come in a random order, which decides their cores and who is started and sent requests first.
 */
async function measureRound(versions: Version[], requests: string[], database: pg.Client) {
  const inOrder = shuffled(versions);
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
    for (const [i, version] of inOrder.entries()) {
      servers.push(await startServer(version, [i]));
    }
    for (const request of requests) await driveAll(request, WARM_UP_MS);
    await resetRows(database);
    const samples: Round = {};
    for (const request of requests) {
      await driveAll(request, SETTLE_MS);
      const before = await cpuOfAll();
      const answered = await driveAll(request, MEASURE_MS);
      const after = await cpuOfAll();
      samples[request] = Object.fromEntries(
        inOrder.map(({ name }, i) => {
          const { count, perSecond } = answered[i] ?? { count: 0, perSecond: 0 };
          return [name, { cpu: ((after[i] ?? 0) - (before[i] ?? 0)) / count, perSecond }];
        }),
      );
    }
    return samples;
  } finally {
    for (const server of servers) server.stop();
  }
}

await main(async () => {
  const load = loadavg()[0] ?? 0;
  const { builds: names, rounds, requests } = readOptions(true);
  requireCores(names.length + 3 + 2);
  await requireOnlyRun();
  requireTool('oha', 'Install it from https://github.com/hatoo/oha.');
  const database = await openDatabase();
  try {
    const builds = prepareBuilds(names).map(prisma8);
    await requireSameData([...references(), ...builds], database);

    const versions = [...references(), ...withCopy(builds)];
    const { rows } = await database.query('show server_version');
    const about = `${conditions(load, rounds, versions)}\n- PostgreSQL: ${rows[0].server_version}\n`;
    const results: Round[] = [];
    for (let round = 0; round < rounds; round++) {
      console.error(`Round ${round + 1} of ${rounds}`);
      await resetRows(database);
      results.push(await measureRound(versions, requests, database));
    }

    const columns = versions.map(({ name }) => name);
    const samples = (request: string, column: string, value: keyof Sample) =>
      results.map((round) => round[request]?.[column]?.[value] ?? Number.NaN);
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
