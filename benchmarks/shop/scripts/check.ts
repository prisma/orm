import { isDeepStrictEqual } from 'node:util';
import type pg from 'pg';
import { changedRows, resetRows } from './database.ts';
import { READS, WRITES } from './requests.ts';
import { startServer, type Version } from './versions.ts';

type Answers = Record<string, unknown>;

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

async function answersOf(version: Version, database: pg.Client): Promise<Answers> {
  const server = await startServer(version, []);
  try {
    const answers: Answers = {};
    await resetRows(database);
    for (const request of READS) {
      for (const n of [1, 77, 4242, 8999]) {
        answers[`${request}?n=${n}`] = await server.get(`${request}?n=${n}&types=1`);
      }
    }
    for (const request of WRITES) {
      await resetRows(database);
      for (const attempt of [1, 2, 3]) {
        const answer = await server.get(`${request}?n=77&types=1`);
        answers[`${request}, answer ${attempt}`] =
          request === 'edit' ? answer : withoutNewValues(answer);
      }
      answers[`${request}, stored rows`] = await changedRows(database);
    }
    return answers;
  } finally {
    server.stop();
  }
}

/** Throws unless every version answers every request, and stores every write, as the first does. */
export async function requireSameData(versions: Version[], database: pg.Client): Promise<void> {
  const [reference, ...others] = versions;
  if (reference === undefined) return;
  const expected = await answersOf(reference, database);
  const problems: string[] = [];
  for (const version of others) {
    const actual = await answersOf(version, database);
    for (const name of differences(expected, actual)) {
      const [wanted, got] = whereTheyDiffer(expected[name], actual[name]);
      problems.push(
        `${version.name}: ${name}\n  ${reference.name}: ${wanted}\n  ${version.name}: ${got}`,
      );
    }
  }
  await resetRows(database);
  if (problems.length > 0) {
    throw new Error(`Nothing was measured, because the data differs.\n${problems.join('\n')}`);
  }
  console.error(`Checked ${Object.keys(expected).length} answers of each version: all equal`);
}
