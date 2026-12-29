import type { SqlMiddleware } from '@internal/sql-runtime';
import pg from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import postgres, { type PostgresClient } from '../src/runtime/postgres';
import { contractFromJson } from '../src/static/contract-from-json';
import type { Contract } from './fixtures/generated/contract';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(fixtureContractJson);

type Db = PostgresClient<Contract>;
type Rows = AsyncIterable<{ readonly id: number }> & PromiseLike<{ readonly id: number }[]>;

interface Scenario {
  readonly ids?: readonly string[];
  readonly onRow?: (row: Record<string, unknown>) => void;
  readonly onQuery?: NonNullable<SqlMiddleware['intercept']>['onQuery'];
  readonly onActivity?: NonNullable<SqlMiddleware['intercept']>['onActivity'];
  readonly endingFails?: boolean;
}

const queryOfPg = vi.spyOn(pg.Client.prototype, 'query');

afterAll(() => {
  queryOfPg.mockRestore();
});

/** A client on a stand-in for pg. Its trace holds what is sent, and what middleware sees, in order. */
function setup({ ids = ['1', '2', '3'], ...scenario }: Scenario) {
  const trace: string[] = [];
  const sent: (readonly unknown[])[] = [];
  const query = async (
    request: string | { text: string; rowMode?: string; values?: unknown[] },
  ) => {
    const {
      text,
      rowMode,
      values = [],
    } = typeof request === 'string' ? { text: request } : request;
    sent.push(values);
    trace.push(`sent ${/^\w+/.exec(text)?.[0].toLowerCase()}`);
    const records = ids.map((id) => ({
      id,
      title: 'Hello',
      user_id: '1',
      views: '0',
      comments: '[{"id":5,"body":"Hi","post_id":1}]',
    }));
    const fields = ['id', 'title', 'user_id', 'views', 'comments'].map((name) => ({ name }));
    const rows = rowMode === 'array' ? records.map((row) => Object.values(row)) : records;
    return { command: 'SELECT', rowCount: rows.length, fields, rows };
  };
  queryOfPg.mockImplementation(query as never);
  const client = Object.assign(new pg.Client(), { release() {} });
  const middleware: SqlMiddleware = {
    name: 'trace',
    familyId: 'sql',
    intercept: {
      ...(scenario.onQuery ? { onQuery: scenario.onQuery } : {}),
      ...(scenario.onActivity ? { onActivity: scenario.onActivity } : {}),
    },
    async activityStarted(activity) {
      trace.push(`started ${activity.kind}`);
    },
    async onRow(row) {
      trace.push(`onRow ${row['id']}`);
      scenario.onRow?.(row);
    },
    async activityEnded(activity, result) {
      const rows = result.kind === 'statement' && result.returns === 'rows' ? result.rowCount : '';
      trace.push(`ended ${activity.kind} ${result.outcome} ${rows}`.trim());
      if (scenario.endingFails && activity.kind === 'orm-call') throw new Error('ending failed');
    },
  };
  const pool = Object.assign(new pg.Pool(), { connect: async () => client });
  const db = postgres({
    contract,
    pg: pool,
    verifyContractSignature: false,
    middleware: [middleware],
  });
  return { db, trace, sent };
}

const post = (id: number) => ({ id, title: 'Hello', userId: 1, views: 0 });
const mine = (db: Pick<Db, 'orm'>) => db.orm.public.Post.where({ userId: 1 });

const calls: Record<string, (db: Db, read: (rows: Rows) => Promise<unknown>) => Promise<unknown>> =
  {
    'all()': (db, read) => read(mine(db).all()),
    'all() with a relation': (db, read) => read(mine(db).include('comments').all()),
    'all() in a transaction': (db, read) => db.transaction((tx) => read(mine(tx).all())),
    'a prepared all()': async (db, read) => {
      const statement = await db.prepare({}, () => mine(db).prepared.all());
      return read(statement.query(db.runtime(), {}));
    },
    'a prepared all() with a relation': async (db, read) => {
      const statement = await db.prepare({}, () => mine(db).include('comments').prepared.all());
      return read(statement.query(db.runtime(), {}));
    },
    'createAll()': (db, read) => read(db.orm.public.Post.createAll([post(1), post(2), post(3)])),
    'updateAll()': (db, read) => read(mine(db).updateAll({ views: 0 })),
    'updateAll() with a relation': (db, read) =>
      read(mine(db).include('comments').updateAll({ views: 0 })),
    'deleteAll()': (db, read) => read(mine(db).deleteAll()),
  };

const refuseRow2 = (row: Record<string, unknown>) => {
  if (row['id'] === '2') throw new Error('onRow refused');
};
const emptyRow2 = (row: Record<string, unknown>) => {
  if (row['id'] === '2') delete row['title'];
};

const scenarios: Record<string, Scenario> = {
  'every row is read': {},
  'there is no row': { ids: [] },
  'row 2 is refused by onRow': { onRow: refuseRow2 },
  'row 2 cannot be decoded': { onRow: emptyRow2 },
  'middleware supplies the rows of the statement': {
    onQuery: async () => ({ rows: [{ id: 7, title: 'Kept', user_id: 1, views: 0, comments: [] }] }),
  },
  'middleware supplies the result of the call': {
    onActivity: async (activity) =>
      activity.kind === 'orm-call' ? { result: [post(9)] } : undefined,
  },
  'ending the call fails': { endingFails: true },
};

const outcomeOf = async (work: Promise<unknown>) =>
  work.then(
    (rows) => JSON.stringify(rows),
    (error: Error & { code?: string }) => `rejects: ${error.code ?? error.message}`,
  );

async function run(call: string, scenario: Scenario, read: 'awaited' | 'looped' | 'stopped') {
  const { db, trace } = setup(scenario);
  const got: unknown[] = [];
  const outcome = await outcomeOf(
    calls[call]!(db, async (rows) => {
      if (read === 'awaited') return rows;
      for await (const row of rows) {
        got.push(row);
        if (read === 'stopped') break;
      }
      return got;
    }),
  );
  return `${trace.join(' | ')}\n${outcome}`;
}

describe.each(Object.keys(calls))('%s', (call) => {
  it.each(Object.entries(scenarios))(
    'sends the same, tells middleware the same and gives the same when awaited or looped over: %s',
    async (_name, scenario) => {
      const looped = await run(call, scenario, 'looped');

      expect(looped).toMatchSnapshot();
      expect(await run(call, scenario, 'awaited')).toEqual(looped);
    },
  );

  it('ends when a loop stops at the first row', async () => {
    expect(await run(call, {}, 'stopped')).toMatchSnapshot();
  });
});

type RowIterator = AsyncIterator<{ readonly id: number }, void, unknown>;

/** What a caller may do with the rows one by one. `note` puts what it got into the trace, between what middleware saw. */
const readings: Record<
  string,
  (rows: RowIterator, note: (got: PromiseLike<unknown>) => Promise<void>) => Promise<unknown>
> = {
  'one after the other': async (rows, note) => {
    for (let n = 0; n < 5; n++) await note(rows.next());
  },
  'overlapping, then stopped': (rows, note) =>
    Promise.all([
      note(rows.next()),
      note(rows.next()),
      note(rows.return?.() ?? Promise.resolve()),
      note(rows.next()),
    ]),
  'overlapping past the end': (rows, note) =>
    Promise.all(Array.from({ length: 5 }, () => note(rows.next()))),
  'with an error thrown in after the first': async (rows, note) => {
    await note(rows.next());
    await note(rows.throw?.(new Error('caller failed')) ?? Promise.resolve());
    await note(rows.next());
  },
  'stopped twice': async (rows, note) => {
    await note(rows.next());
    await Promise.all([
      note(rows.return?.() ?? Promise.resolve()),
      note(rows.return?.() ?? Promise.resolve()),
    ]);
  },
};

describe.each(Object.keys(calls))('the rows of %s, read by hand', (call) => {
  it.each(
    Object.keys(readings).flatMap((reading) => [
      [reading, 'every row can be read', {}] as const,
      [reading, 'row 2 is refused by onRow', { onRow: refuseRow2 }] as const,
    ]),
  )('%s, when %s', async (reading, _when, scenario) => {
    const { db, trace } = setup(scenario);
    const note = async (got: PromiseLike<unknown>) => {
      const outcome = await got.then(
        (result) => {
          const { done, value } = result as IteratorResult<{ id: number }>;
          return done ? 'done' : `row ${value.id}`;
        },
        (error: Error) => error.message,
      );
      trace.push(`got ${outcome}`);
    };

    await calls[call]!(db, async (rows) =>
      readings[reading]!(rows[Symbol.asyncIterator]() as RowIterator, note),
    );

    expect(trace.join(' | ')).toMatchSnapshot();
  });
});

/** Calls that send one statement, by what they give. */
const single: Record<
  'one record' | 'a list' | 'a count',
  Record<string, (tx: Pick<Db, 'orm'>, id: number) => Promise<unknown>>
> = {
  'one record': {
    'first()': (tx, id) => tx.orm.public.Post.where({ id }).first(),
    'create()': (tx, id) => tx.orm.public.Post.create(post(id)),
    'updateFirst()': (tx, id) => tx.orm.public.Post.where({ id }).updateFirst({ views: 0 }),
    'deleteFirst()': (tx, id) => tx.orm.public.Post.where({ id }).deleteFirst(),
    'upsert()': (tx, id) =>
      tx.orm.public.Post.upsert({ create: post(id), update: { title: 'Hello' } }),
  },
  'a list': {
    'an awaited all()': (tx, id) => tx.orm.public.Post.where({ id }).all().toArray(),
    'a looped all()': async (tx, id) => {
      for await (const _row of tx.orm.public.Post.where({ id }).all());
    },
    'an awaited all() with a relation': (tx, id) =>
      tx.orm.public.Post.where({ id }).include('comments').all().toArray(),
    'createAll()': (tx, id) => tx.orm.public.Post.createAll([post(id)]).toArray(),
    'updateAll()': (tx, id) => tx.orm.public.Post.where({ id }).updateAll({ views: 0 }).toArray(),
    'deleteAll()': (tx, id) => tx.orm.public.Post.where({ id }).deleteAll().toArray(),
  },
  'a count': {
    'createAndCount()': (tx, id) => tx.orm.public.Post.createAndCount([post(id)]),
    'updateAndCount()': (tx, id) => tx.orm.public.Post.where({ id }).updateAndCount({ views: 0 }),
    'deleteAndCount()': (tx, id) => tx.orm.public.Post.where({ id }).deleteAndCount(),
  },
};

/** Nothing promises this order, but an application that starts two calls at once stores or reads something else when it changes. */
describe('calls that start together in a transaction', () => {
  const starts = Object.values(single).flatMap((calls, group) =>
    Object.entries(calls).map(([name, start]) => ({ name, group, start })),
  );

  it.each(starts.flatMap((first) => starts.map((second) => ({ first, second }))))(
    'send what gives one record first, then lists, then counts, and else keep their order: $first.name, then $second.name',
    async ({ first, second }) => {
      const { db, sent } = setup({ ids: ['1'] });

      await db.transaction((tx) => Promise.all([first.start(tx, 701), second.start(tx, 702)]));

      const ids = sent.flatMap(
        (values) => values.find((value) => value === 701 || value === 702) ?? [],
      );
      expect(ids).toEqual(second.group < first.group ? [702, 701] : [701, 702]);
    },
  );
});
