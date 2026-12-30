import { timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterEach, expect, it } from 'vitest';
import { createBoundDriverFromBinding } from '../src/postgres-driver';
import { describeOnPostgres, HOLD, heldBeginState } from './held-begin-harness';

type Method = (this: unknown, ...args: unknown[]) => unknown;
type Methods = Record<string, Method>;

const PgClient = pg.Client.prototype as unknown as Methods;
const PgQuery = Reflect.get(pg.Client, 'Query') as {
  new (config: object, values?: unknown, callback?: unknown): Methods;
  readonly prototype: Methods;
};

const undo: (() => void)[] = [];
afterEach(() => {
  for (const each of undo.splice(0).reverse()) each();
});

/** Replaces a method until the end of the test. The new one gets the old one as its first argument. */
function replace(
  target: Methods,
  name: string,
  change: (own: Method, self: unknown, args: unknown[]) => unknown,
): void {
  const own = target[name];
  if (own === undefined) throw new Error(`pg has no ${name}`);
  const inherited = !Object.hasOwn(target, name);
  target[name] = function (this: unknown, ...args: unknown[]) {
    return change(own, this, args);
  };
  undo.push(() => {
    if (inherited) Reflect.deleteProperty(target, name);
    else target[name] = own;
  });
}

const isOurs = (query: unknown): query is Methods =>
  typeof query === 'object' && query !== null && 'beginConfirmed' in query;

/** A query of pg with the statement of ours, and without the `BEGIN`. */
const copyOf = (query: Methods) =>
  new PgQuery({ text: query['text'], values: query['values'] }, undefined, query['callback']);
const copyOurs = (query: unknown) => (isOurs(query) ? copyOf(query) : query);

/** Begins like pg's own `query()`, so that the driver takes it for pg's. */
function patchedQueryOfClass(change: (config: unknown) => unknown): void {
  const own = PgClient['query'] as Method;
  const { query } = {
    query(this: unknown, config: unknown, ...rest: unknown[]) {
      if (config === null || config === undefined) {
        throw new TypeError('Client was passed a null or undefined query');
      }
      return own.call(this, change(config), ...rest);
    },
  };
  PgClient['query'] = query as Method;
  undo.push(() => {
    PgClient['query'] = own;
  });
}

const partOf = (client: pg.Client, name: string) => Reflect.get(client, name) as Methods;

/** Leaves the three messages of the `BEGIN` out of what the client sends. */
function dropBegin(client: pg.Client): void {
  const connection = partOf(client, 'connection');
  let left = 0;
  replace(connection, 'parse', (own, self, args) => {
    if (Reflect.get(args[0] as object, 'text') !== 'BEGIN') return own.apply(self, args);
    left = 2;
    return undefined;
  });
  for (const name of ['bind', 'execute']) {
    replace(connection, name, (own, self, args) => {
      if (left === 0) return own.apply(self, args);
      left--;
      return undefined;
    });
  }
}

/** What can change in pg between the driver and the connection. Each is applied once the client is connected. */
const changes: Record<string, (client: pg.Client) => void> = {
  'nothing changes': () => undefined,
  'query() of the class copies the fields of each query': () =>
    patchedQueryOfClass((config) => (typeof config === 'object' ? { ...config } : config)),
  'query() of the class builds a new query': () => patchedQueryOfClass(copyOurs),
  'query() of the class passes each query on': () => patchedQueryOfClass((config) => config),
  'the queue gets a new query': (client) =>
    replace(partOf(client, '_queryQueue'), 'push', (own, self, args) =>
      own.call(self, copyOurs(args[0])),
    ),
  'the queue never gets the query': (client) =>
    replace(partOf(client, '_queryQueue'), 'push', (own, self, args) =>
      isOurs(args[0]) ? 0 : own.apply(self, args),
    ),
  'the queue is rebuilt before a query is sent': (client) =>
    replace(client as unknown as Methods, '_pulseQueryQueue', (own, self, args) => {
      const queue = Reflect.get(self as object, '_queryQueue') as unknown[];
      queue.splice(0, queue.length, ...queue.map(copyOurs));
      return own.apply(self, args);
    }),
  'submit() of the query is that of pg': (client) =>
    replace(partOf(client, '_queryQueue'), 'push', (own, self, args) => {
      if (isOurs(args[0])) Object.assign(args[0], { submit: PgQuery.prototype['submit'] });
      return own.apply(self, args);
    }),
  'submit() of the class sends a copy': () =>
    replace(PgQuery.prototype, 'submit', (own, self, args) =>
      own.apply(Object.assign(Object.create(PgQuery.prototype), self), args),
    ),
  'the connection drops the BEGIN': dropBegin,
  'the end of a query is not passed on': () =>
    replace(PgQuery.prototype, 'handleReadyForQuery', () => undefined),
};

const statements = {
  'answered in time': 'VALUES ($1)',
  'answered after query_timeout': 'SELECT $1 FROM pg_sleep(0.35)',
  'answered after the wait for the ROLLBACK, too': 'SELECT $1 FROM pg_sleep(0.7)',
  refused: 'SELECT $1 WHERE 1 / (length($1) - 1) = 0',
};

describeOnPostgres('a held BEGIN when something changes how pg sends it', (t) => {
  const { stored, noOpenTransaction } = t;
  const cases = (['pool', 'supplied client'] as const).flatMap((kind) =>
    Object.entries(changes).flatMap(([change, apply]) =>
      Object.entries(statements).map(
        ([when, rows]) =>
          [
            `${change}; the statement: ${when}; on: ${kind}`,
            { kind, change, apply, when, rows },
          ] as const,
      ),
    ),
  );

  it.each(cases)(
    'no write is stored in part without telling the caller. %s',
    async (_name, { kind, change, apply, when, rows }) => {
      const config = {
        connectionString: t.proxy.url,
        application_name: t.table,
        query_timeout: 250,
      };
      const client = new pg.Client(config);
      client.on('error', () => undefined);
      await client.connect();
      t.cleanups.push(async () => void client.end().catch(() => undefined));
      const pool = Object.assign(new pg.Pool(), {
        connect: async () =>
          Object.assign(client, { release: (error?: Error) => error && client.end() }),
      });
      const driver = createBoundDriverFromBinding(
        kind === 'pool'
          ? { kind: 'pgPool', pool, ownedByDriver: false }
          : { kind: 'pgClient', client, ownedByDriver: false },
        { disabled: true },
        { allowBeginWithFirstStatement: true },
      );
      const connection = await driver.acquireConnection();
      const tx = await connection.beginTransaction(HOLD);
      apply(client);
      const codeOf = (error: { code?: string; sqlState?: string; message: string }) =>
        error.sqlState ?? error.code ?? error.message;

      const written = await tx
        .execute({ sql: `INSERT INTO ${t.table} (value) ${rows}`, params: ['a'] })
        .then(() => 'done', codeOf);
      const rolledBack = await tx.rollback().then(() => 'done', codeOf);
      const state = Reflect.get(tx, heldBeginState);
      await (rolledBack === 'done' ? connection.release() : connection.destroy());
      for (const each of undo.splice(0).reverse()) each();
      // Whatever the server still runs has ended after this.
      await new Promise((resolve) => setTimeout(resolve, when.includes('after') ? 700 : 20));
      client.end().catch(() => undefined);
      await noOpenTransaction();

      const seen = JSON.stringify({ written, rolledBack, state, stored: await stored() });
      const mayBeStored = 'start-failed-first-statement-may-be-stored';
      if ((await stored()).length > 0) {
        expect(
          ['DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT', 'DRIVER.QUERY_TIMEOUT'],
          `the caller is told that the statement may be stored: ${seen}`,
        ).toContain(written);
        // The one case in which nobody can know more: ADR 363 says that the driver then assumes that nothing is stored.
        const noAnswerInTime =
          change === 'the connection drops the BEGIN' && when.includes('ROLLBACK');
        if (!noAnswerInTime) expect(state, `and so is middleware: ${seen}`).toBe(mayBeStored);
      }
      if (['nothing changes', 'query() of the class passes each query on'].includes(change)) {
        expect(state, `nothing is suspected without a reason: ${seen}`).not.toBe(mayBeStored);
        if (when === 'answered in time') expect(written).toBe('done');
      }
    },
    timeouts.databaseOperation,
  );
});
