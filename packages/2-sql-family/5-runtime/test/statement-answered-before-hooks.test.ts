import { BufferedRows, RawQueryAst } from '@internal/sql-relational-core/ast';
import type { AffectedCount } from '@internal/sql-relational-core/expression';
import { planFromAst, type SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { describe, expect, it, vi } from 'vitest';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import type { RuntimeTransaction } from '../src/sql-runtime';
import { deferred } from './closed-runtime-stub';
import { createSetup, rawPlan, testContract, trace } from './transaction-activity-fixtures';

const affected: SqlQueryPlan<AffectedCount> = planFromAst(
  RawQueryAst.affectedCount(['insert outer']),
  testContract,
);
const rows: SqlQueryPlan<{ id: number }> = planFromAst(
  RawQueryAst.rows(['insert outer'], { id: { codecId: 'pg/int4@1', nullable: false } }),
  testContract,
);

const nested = /SAVEPOINT sp_1, RELEASE SAVEPOINT sp_1, commit$/;

/** Runs `send` on a transaction whose middleware opens a savepoint on that same transaction from `hook`. */
async function openSavepointFrom(
  hook: (openSavepoint: () => Promise<void>) => Omit<SqlMiddleware, 'name' | 'familyId'>,
  send: (setup: ReturnType<typeof createSetup>, tx: RuntimeTransaction) => Promise<unknown>,
  answersWithWholeResults = false,
) {
  let current: RuntimeTransaction | undefined;
  const openSavepoint = async () => {
    const transaction = current;
    current = undefined;
    if (transaction !== undefined) await (await transaction.transaction()).commit();
  };
  const setup = createSetup({
    middleware: [{ name: 'opens-savepoint', familyId: 'sql', ...hook(openSavepoint) }],
    failures: { answersWithWholeResults },
  });
  const connection = await setup.runtime.connection();
  const transaction = await connection.transaction({ timeout: 500 });
  current = transaction;
  await send(setup, transaction);
  await transaction.commit();
  return trace(setup.events);
}

describe('a savepoint opened from a hook that runs after the statement was answered', () => {
  const afterEnd = (openSavepoint: () => Promise<void>) => ({
    async activityEnded(activity: { readonly kind: string }) {
      if (activity.kind === 'statement') await openSavepoint();
    },
  });

  it.each<[string, Parameters<typeof openSavepointFrom>[1]]>([
    ['execute()', (_, tx) => tx.execute(rawPlan('insert outer'))],
    ['query()', (_, tx) => tx.query(rawPlan('insert outer')).toArray()],
    [
      'a prepared execute()',
      async ({ runtime }, tx) => (await runtime.prepare({}, () => affected)).execute(tx, {}),
    ],
    [
      'a prepared query()',
      async ({ runtime }, tx) => (await runtime.prepare({}, () => rows)).query(tx, {}).toArray(),
    ],
  ])('does not wait for %s in activityEnded', async (_, send) => {
    expect(await openSavepointFrom(afterEnd, send)).toMatch(nested);
  });

  it.each<[string, (tx: RuntimeTransaction) => Promise<unknown>]>([
    ['execute()', (tx) => tx.execute(rawPlan('insert outer'))],
    ['query()', (tx) => tx.query(rawPlan('insert outer')).toArray()],
  ])('does not wait for %s that failed before it was sent', async (_, send) => {
    const failure = new Error('refused');
    const sent = await openSavepointFrom(
      (openSavepoint) => ({
        ...afterEnd(openSavepoint),
        async beforeEncode() {
          throw failure;
        },
      }),
      (_setup, tx) => expect(send(tx)).rejects.toBe(failure),
    );
    expect(sent).toMatch(nested);
  });

  it.each<[string, Parameters<typeof openSavepointFrom>[1]]>([
    ['execute()', (_, tx) => tx.execute(rawPlan('insert outer'))],
    ['query()', (_, tx) => tx.query(rawPlan('insert outer')).toArray()],
    [
      'a prepared execute()',
      async ({ runtime }, tx) => (await runtime.prepare({}, () => affected)).execute(tx, {}),
    ],
    [
      'a prepared query()',
      async ({ runtime }, tx) => (await runtime.prepare({}, () => rows)).query(tx, {}).toArray(),
    ],
  ])('does not wait for %s that an activityStarted hook refused', async (_, send) => {
    const failure = new Error('refused');
    const sent = await openSavepointFrom(
      (openSavepoint) => ({
        ...afterEnd(openSavepoint),
        async activityStarted(activity: { readonly kind: string }) {
          if (activity.kind === 'statement') throw failure;
        },
      }),
      (setup, tx) => expect(send(setup, tx)).rejects.toBe(failure),
    );
    expect(sent).toMatch(nested);
  });

  it.each([
    ['row by row', false],
    ['with all rows at once', true],
  ])('does not wait for a query in onRow that the driver answers %s', async (_, whole) => {
    let readAll = 0;
    const sent = await openSavepointFrom(
      (openSavepoint) => ({ onRow: openSavepoint }),
      async ({ driver }, tx) => {
        await tx.query(rawPlan('insert outer')).toArray();
        readAll = vi
          .mocked(driver.query)
          .mock.results.filter(({ value }) => value instanceof BufferedRows).length;
      },
      whole,
    );
    expect(readAll).toBe(whole ? 1 : 0);
    expect(sent).toMatch(nested);
  });
});

describe('a statement on a held connection, sent before a transaction begins there', () => {
  it.each(['execute', 'query'] as const)(
    'is sent before BEGIN, so that a rollback does not undo it: %s()',
    async (method) => {
      const entered = deferred();
      const resume = deferred();
      const setup = createSetup({
        middleware: [
          {
            name: 'held-encoding',
            familyId: 'sql',
            async beforeEncode() {
              entered.resolve();
              await resume.promise;
            },
          },
        ],
      });
      const connection = await setup.runtime.connection();
      const driverConnection = await setup.driver.acquireConnection();
      vi.mocked(driverConnection.execute).mockImplementation(async () => {
        setup.events.push({ name: 'insert sent' });
        return { affectedRows: 1 };
      });
      vi.mocked(driverConnection.query).mockImplementation(async function* () {
        setup.events.push({ name: 'insert sent' });
        yield { id: 1 };
      });
      const written =
        method === 'execute'
          ? connection.execute(rawPlan('insert held'))
          : connection.query(rawPlan('insert held')).toArray();
      await entered.promise;

      const beginning = connection.transaction();
      for (let turn = 0; turn < 100; turn++) await undefined;
      resume.resolve();
      await (await beginning).rollback();
      await written;

      expect(trace(setup.events)).toBe('insert held, insert sent, begin, rollback');
    },
  );

  it('begins a transaction for each row of a query on the connection', async () => {
    const setup = createSetup();
    const connection = await setup.runtime.connection();
    for await (const _ of connection.query(rawPlan('select held'))) {
      await (await connection.transaction()).commit();
    }
    expect(trace(setup.events)).toBe('begin, commit, begin, commit');
  });
});
