import { writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { differingDependencies, prepareBuilds, shop } from './builds.ts';
import { type Answers, requireAnswers, requireSameData } from './check.ts';
import {
  type Client,
  copyOf,
  prepareReferences,
  prisma8,
  REQUEST_TIMEOUT_MS,
  type Server,
  startServer,
  withCopy,
} from './clients.ts';
import { openDatabase, resetRows } from './database.ts';
import { readOptions } from './options.ts';
import { outputOf } from './processes.ts';
import {
  baseTitle,
  conditions,
  meanOf,
  noiseNote,
  saveSamples,
  share,
  shareAndSpread,
  table,
} from './report.ts';
import { largest } from './requests.ts';
import { allowedCores, coreFor, main, requireCores, requireOnlyRun, shuffled } from './tools.ts';

const CONNECTIONS = 10;
const WARM_UP_MS = 1000;
const SETTLE_MS = 400;
const MEASURE_MS = 2000;

interface Sample {
  readonly cpu: number;
  readonly perSecond: number;
}

/** Samples by request, and then by client. */
type Round = Record<string, Record<string, Sample>>;

const randomUrls = (server: Server, request: string) =>
  Array.from(
    { length: 3000 },
    () => `${server.url}/${request}?n=${1 + Math.floor(Math.random() * largest(request))}`,
  ).join('\n');

const oha = (ms: number, ...target: string[]) => [
  ...['oha', '--no-tui', '--output-format', 'json', '-c', String(CONNECTIONS)],
  ...['-z', `${ms}ms`, '--wait-ongoing-requests-after-deadline'],
  ...['-t', `${REQUEST_TIMEOUT_MS}ms`, ...target],
];

/** Tries every option before anything is built, on a port where nothing listens. */
async function requireOha(): Promise<void> {
  try {
    JSON.parse(
      await outputOf('oha', [], oha(1, 'http://127.0.0.1:1/'), { timeout: REQUEST_TIMEOUT_MS }),
    );
  } catch (error) {
    throw new Error(
      `This command needs oha 1.17 or later, from https://github.com/hatoo/oha. ${error instanceof Error ? error.message : error}`,
    );
  }
}

/**
 * Sends one server requests for `ms`, waits for its last answers, because the server's CPU time
 * includes them, and returns how many it answered.
 */
async function drive(server: Server, request: string, ms: number, cores: number[], id: number) {
  // No build can have a name that starts with a dot.
  const urls = join(shop, '.builds', `.urls-${id}`);
  writeFileSync(urls, randomUrls(server, request));
  const command = oha(ms, '--urls-from-file', urls);
  const timeout = ms + 3 * REQUEST_TIMEOUT_MS;
  const result = JSON.parse(await outputOf('oha', cores, command, { timeout }));
  const { statusCodeDistribution: statuses, errorDistribution: errors } = result;
  if (Object.keys(statuses).join() !== '200' || Object.keys(errors).length > 0) {
    throw server.failure(`answered ${request} with ${JSON.stringify({ statuses, errors })}`);
  }
  return { count: Number(statuses['200']), perSecond: Number(result.summary.requestsPerSec) };
}

/**
 * Runs all clients side by side, and returns a sample for each request and client. The clients
 * come in a random order, which decides their cores and who is started and sent requests first.
 * Afterwards the servers, which have by then answered many calls, still have to answer as expected,
 * because a build that starts to answer wrongly may look fast.
 */
async function measureRound(
  clients: Client[],
  requests: string[],
  expected: Answers,
  database: pg.Client,
) {
  const inOrder = shuffled(clients);
  const loadCores = allowedCores.slice(
    -Math.max(2, Math.floor((allowedCores.length - clients.length) / 2)),
  );
  const servers: Server[] = [];
  const driveAll = (request: string, ms: number) =>
    Promise.all(servers.map((server, i) => drive(server, request, ms, loadCores, i)));
  const cpuOfAll = () =>
    Promise.all(servers.map(async (server) => Number(await server.get('cpu'))));
  try {
    for (const [i, client] of inOrder.entries()) {
      servers.push(await startServer(client, coreFor(i)));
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
    for (const server of servers) await requireAnswers(expected, server, database);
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
  await requireOha();
  const database = await openDatabase();
  const references = await prepareReferences();
  const builds = await prepareBuilds(names);
  const expected = await requireSameData([...references, ...builds.map(prisma8)], database);
  console.error(`Checked ${Object.keys(expected).length} answers of each client: all equal`);

  const clients = [...references, ...withCopy(builds.map(prisma8))];
  const { rows } = await database.query('show server_version');
  const differing = differingDependencies(builds);
  const about = `${conditions(load, rounds, clients, differing)}\n- PostgreSQL: ${rows[0].server_version}\n`;
  const results: Round[] = [];
  for (let round = 0; round < rounds; round++) {
    console.error(`Round ${round + 1} of ${rounds}`);
    await resetRows(database);
    results.push(await measureRound(clients, requests, expected, database));
  }

  const columns = clients.map(({ name }) => name);
  const samples = (request: string, column: string, value: keyof Sample) =>
    results.map((round) => round[request]?.[column]?.[value] ?? Number.NaN);
  const cpu = (request: string, column: string) => samples(request, column, 'cpu');
  const show = (title: string, cell: (request: string, column: string) => string) =>
    console.log(table(title, requests, columns, cell));
  const [first = ''] = names;
  console.log(about);
  show('Node CPU per request in µs, lowest round', (request, column) =>
    Math.min(...cpu(request, column)).toFixed(0),
  );
  show(
    'Requests per second, highest round: each client has one core, and all run at once on one database',
    (request, column) => Math.max(...samples(request, column, 'perSecond')).toFixed(0),
  );
  for (const base of ['pg', 'prisma7']) {
    show(`Node CPU as a share of ${base}, median of the rounds`, (request, column) =>
      share(cpu(request, column), cpu(request, base)),
    );
  }
  show(`Node ${baseTitle(first)}`, (request, column) =>
    shareAndSpread(cpu(request, column), meanOf(cpu(request, first), cpu(request, copyOf(first)))),
  );
  console.log(noiseNote(first));
  saveSamples('compare', about, results);
});
