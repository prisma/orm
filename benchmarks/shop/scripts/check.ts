import { isDeepStrictEqual } from 'node:util';
import type pg from 'pg';
import { type Client, type Server, startServer } from './clients.ts';
import { resetRows, storedRows } from './database.ts';
import { READS, WRITES } from './requests.ts';

export type Answers = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isItem = (value: unknown): value is { id: number } => isObject(value) && 'orderId' in value;

/** Keys, and an order's items, which no request asks to sort, get one order. */
function normalized(value: unknown): unknown {
  if (Array.isArray(value)) {
    const sorted = value.every(isItem) ? value.toSorted((a, b) => a.id - b.id) : value;
    return sorted.map(normalized);
  }
  if (!isObject(value)) return value;
  const keys = Object.keys(value).sort();
  return Object.fromEntries(keys.map((key) => [key, normalized(value[key])]));
}

/** What a new row's id and time, which differ in every run, have to be. */
function withoutNewValues(answer: unknown): unknown {
  if (!isObject(answer)) return answer;
  const { id, placedAt, ...rest } = answer;
  const time = isObject(placedAt) ? Date.parse(String(placedAt['Date'])) : Number.NaN;
  return {
    ...rest,
    id: typeof id,
    ...('placedAt' in answer && { placedAt: Math.abs(Date.now() - time) < 60_000 && 'now' }),
  };
}

/** The names of the answers that are not equal. */
export function differences(expected: Answers, actual: Answers): string[] {
  return Object.keys(expected).filter(
    (name) => !isDeepStrictEqual(normalized(expected[name]), normalized(actual[name])),
  );
}

/** The text of both answers from just before the first difference. */
function whereTheyDiffer(expected: unknown, actual: unknown): [string, string] {
  const a = JSON.stringify(normalized(expected)) ?? 'nothing';
  const b = JSON.stringify(normalized(actual)) ?? 'nothing';
  const first = Array.from(a).findIndex((character, i) => character !== b[i]);
  const start = Math.max(0, (first === -1 ? a.length : first) - 60);
  return [a.slice(start, start + 160), b.slice(start, start + 160)];
}

/**
 * The server's answers to every request, and the rows that the writes stored. The requests of a kind
 * overlap, as they do while measuring.
 */
async function answersOf(server: Server, database: pg.Client): Promise<Answers> {
  const ask = async (requests: string[], numbers: number[]) => {
    const paths = requests.flatMap((request) => numbers.map((n) => `${request}?n=${n}`));
    const answers = paths.map(async (path) => [path, await server.get(`${path}&types=1`)] as const);
    return Object.fromEntries(await Promise.all(answers));
  };
  await resetRows(database);
  const read = await ask(READS, [1, 77, 4242, 8999]);
  const edited = await ask(['edit'], [77, 78, 79]);
  const created = await ask(['signup', 'checkout'], [77, 78, 79]);
  const stored = await storedRows(database);
  return {
    ...read,
    ...edited,
    ...Object.fromEntries(
      Object.entries(created).map(([path, answer]) => [path, withoutNewValues(answer)]),
    ),
    ...Object.fromEntries(WRITES.map((name) => [`${name}, stored rows`, stored[name]])),
  };
}

/** Throws unless the server answers every request, and stores every write, as expected. */
export async function requireAnswers(
  expected: Answers,
  server: Server,
  database: pg.Client,
): Promise<void> {
  const actual = await answersOf(server, database);
  const problems = differences(expected, actual).map((request) => {
    const [wanted, got] = whereTheyDiffer(expected[request], actual[request]);
    return `${request}\n  expected: ${wanted}\n  ${server.name}: ${got}`;
  });
  if (problems.length > 0) {
    throw new Error(
      `${server.name} answers wrongly, so there is no report.\n${problems.join('\n')}`,
    );
  }
}

/** Throws unless every client answers as the first does, and returns those answers. */
export async function requireSameData(clients: Client[], database: pg.Client): Promise<Answers> {
  let expected: Answers | undefined;
  for (const client of clients) {
    const server = await startServer(client, []);
    try {
      expected ??= await answersOf(server, database);
      await requireAnswers(expected, server, database);
    } finally {
      server.stop();
    }
  }
  return expected ?? {};
}
