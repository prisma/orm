import { setTimeout as delay } from 'node:timers/promises';
import type { RuntimeTransaction, SqlMiddleware } from '@internal/sql-runtime';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  auditInNestedTransaction,
  auditRow,
  current,
  type Db,
  failure,
  hasParam,
  inBeforeEncode,
  isAudit,
  type Tx,
  takeTurns,
  transactionNow,
  useAuditDatabase,
  user,
  writeAudit,
  writesAudit,
} from './middleware-nested-transaction-fixtures';

describe('a nested transaction that a middleware hook opens, on postgres', () => {
  const { clientWith, inTransaction, insert, stored } = useAuditDatabase();

  /** A held connection that is released when the test ends, also when it fails: the pool has only this one. */
  async function hold(db: Db) {
    const connection = await db.runtime().connection();
    let released: Promise<void> | undefined;
    const release = () => {
      released ??= connection.release();
      return released;
    };
    onTestFinished(release);
    return { connection, release };
  }

  /** A held transaction with a middleware that puts each statement into a savepoint, which `inHook` opens in `beforeEncode`. */
  async function savepointAroundEach(inHook: (open: () => Promise<unknown>) => Promise<void>) {
    const savepoints = new WeakMap<object, Promise<RuntimeTransaction>>();
    const db: Db = clientWith({
      name: 'savepoints',
      familyId: 'sql',
      beforeEncode: (_plan, ctx) =>
        inHook(() => {
          const savepoint = transaction.transaction();
          savepoint.catch(() => undefined);
          savepoints.set(ctx, savepoint);
          return savepoint;
        }),
      async activityEnded(_activity, result, ctx) {
        const savepoint = await savepoints.get(ctx);
        await (result.outcome === 'failed' ? savepoint?.rollback() : savepoint?.commit());
      },
    });
    const { connection, release } = await hold(db);
    const transaction = await connection.transaction();
    const add = (id: number) => transaction.execute(db.sql.public.users.insert([user(id)]).build());
    return { transaction, add, release };
  }

  // What is in this block worked in release 8.0.1. An application that does it must be able to upgrade, so keep it working.
  describe('works as in release 8.0.1', () => {
    const hooks: Record<string, (open: () => Promise<unknown>) => Partial<SqlMiddleware>> = {
      activityStarted: (open) => ({
        async activityStarted({ kind }) {
          if (kind === 'statement') await open();
        },
      }),
      beforeCompile: (open) => ({
        async beforeCompile() {
          await open();
          return undefined;
        },
      }),
      beforeEncode: (open) => ({
        async beforeEncode() {
          await open();
        },
      }),
      intercept: (open) => ({
        intercept: {
          async onQuery() {
            await open();
            return undefined;
          },
          async onExecute() {
            await open();
            return undefined;
          },
        },
      }),
    };
    const statements: Record<string, (tx: Tx) => Promise<unknown>> = {
      'a query': (tx) => tx.query(tx.sql.public.users.select('id').build()).toArray(),
      'an execute': (tx) => insert(tx, 1),
      'an ORM read': (tx) => tx.orm.public.User.select('id').all().toArray(),
      'an ORM create': (tx) => tx.orm.public.User.select('id').create(user(1)),
    };

    it.each(
      Object.keys(hooks).flatMap((hook) =>
        Object.keys(statements).map((statement) => [hook, statement] as const),
      ),
    )('awaited in %s of %s', async (hook, statement) => {
      let opened = false;
      const middleware = hooks[hook]?.(async () => {
        if (opened) return;
        opened = true;
        await auditInNestedTransaction(transactionNow());
      });
      const db = clientWith({ name: 'audit', familyId: 'sql', ...middleware });

      await inTransaction(db, async (tx) => statements[statement]?.(tx));

      expect(await stored()).toMatchObject({ audits: 1 });
    });

    it('after the hook has awaited something else', async () => {
      const db = clientWith(
        inBeforeEncode(async () => {
          const tx = transactionNow();
          await delay(3);
          await auditInNestedTransaction(tx);
        }),
      );
      await inTransaction(db, (tx) => insert(tx, 1));
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it('in a nested transaction, with which it is undone', async () => {
      const db = clientWith(
        inBeforeEncode(() => auditInNestedTransaction(transactionNow()).then(() => {})),
      );
      await inTransaction(db, async (tx) => {
        await insert(tx, 1);
        await tx
          .transaction((inner) =>
            current.run(inner, async () => {
              await insert(inner, 2);
              throw failure;
            }),
          )
          .catch((error: unknown) => expect(error).toBe(failure));
      });
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it('beside another statement whose hook is slow', async () => {
      const db = clientWith(
        inBeforeEncode(
          () => auditInNestedTransaction(transactionNow()).then(() => {}),
          hasParam(1),
        ),
        inBeforeEncode(() => delay(15), hasParam(2)),
      );
      await inTransaction(db, async (tx) => {
        const slow = insert(tx, 2);
        await delay(2);
        await insert(tx, 1);
        await slow;
      });
      expect(await stored()).toEqual({ users: [1, 2], audits: 1 });
    });

    it('when the hooks of several statements take turns', async () => {
      const lock = takeTurns();
      const db = clientWith(
        inBeforeEncode(async () => {
          const tx = transactionNow();
          await lock(() => auditInNestedTransaction(tx));
        }),
      );
      await inTransaction(db, (tx) => Promise.all([1, 2, 3, 4].map((id) => insert(tx, id))));
      expect(await stored()).toEqual({ users: [1, 2, 3, 4], audits: 4 });
    });

    it('when the hooks of several statements await the same one', async () => {
      let once: Promise<unknown> | undefined;
      const db = clientWith(
        inBeforeEncode(async () => {
          once ??= auditInNestedTransaction(transactionNow());
          await once;
        }),
      );
      await inTransaction(db, (tx) => Promise.all([1, 2, 3].map((id) => insert(tx, id))));
      expect(await stored()).toEqual({ users: [1, 2, 3], audits: 1 });
    });

    it('from a timer that the first of several hooks has started', async () => {
      let batch: Promise<unknown> | undefined;
      const db = clientWith(
        inBeforeEncode(async () => {
          const tx = transactionNow();
          batch ??= delay(1).then(() => auditInNestedTransaction(tx));
          await batch;
        }),
      );
      await inTransaction(db, (tx) => Promise.all([insert(tx, 1), insert(tx, 2)]));
      expect(await stored()).toEqual({ users: [1, 2], audits: 1 });
    });

    it('before and after each statement, one at a time behind a lock', async () => {
      const lock = takeTurns();
      const db = clientWith({
        name: 'audit',
        familyId: 'sql',
        async beforeEncode({ sql, params }) {
          if (isAudit(sql)) return;
          const tx = transactionNow();
          if (params.includes(2)) await delay(15);
          await lock(() => auditInNestedTransaction(tx));
        },
        async activityEnded(activity) {
          if (activity.kind !== 'statement' || writesAudit(activity.plan)) return;
          const tx = transactionNow();
          await lock(() => auditInNestedTransaction(tx));
        },
      });
      await inTransaction(db, (tx) => Promise.all([insert(tx, 1), insert(tx, 2)]));
      expect(await stored()).toEqual({ users: [1, 2], audits: 4 });
    });

    it('behind a lock that two hooks of each statement take', async () => {
      const lock = takeTurns();
      const auditInTurn = async ({ sql }: { readonly sql: string }) => {
        if (isAudit(sql)) return;
        const tx = transactionNow();
        await lock(() => auditInNestedTransaction(tx));
      };
      const db = clientWith({
        name: 'audit',
        familyId: 'sql',
        beforeEncode: auditInTurn,
        intercept: {
          async onExecute(plan) {
            await auditInTurn(plan);
            return undefined;
          },
        },
      });
      await inTransaction(db, (tx) => Promise.all([1, 2, 3].map((id) => insert(tx, id))));
      expect(await stored()).toEqual({ users: [1, 2, 3], audits: 6 });
    });

    it('started in one hook and awaited in a later one', async () => {
      const started = new WeakMap<object, Promise<unknown>>();
      const db = clientWith({
        name: 'audit',
        familyId: 'sql',
        async activityStarted(activity, ctx) {
          if (activity.kind !== 'statement' || writesAudit(activity.plan)) return;
          started.set(ctx, auditInNestedTransaction(transactionNow()));
        },
        async beforeEncode(_plan, ctx) {
          await started.get(ctx);
        },
      });
      await inTransaction(db, (tx) => insert(tx, 1));
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it('awaited by a hook of an ORM call and by one of a statement beside it', async () => {
      let once: Promise<unknown> | undefined;
      const auditOnce = async () => {
        once ??= auditInNestedTransaction(transactionNow());
        await once;
      };
      const db = clientWith(
        {
          name: 'audit calls',
          familyId: 'sql',
          async activityStarted({ kind }) {
            if (kind === 'orm-call') await auditOnce();
          },
        },
        inBeforeEncode(auditOnce),
      );
      await inTransaction(db, (tx) =>
        Promise.all([insert(tx, 1), tx.orm.public.User.select('id').all().toArray()]),
      );
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it('from a worker that was started before', async () => {
      const jobs: Array<() => void> = [];
      const worker = setInterval(() => {
        for (const job of jobs.splice(0)) job();
      }, 1);
      onTestFinished(() => clearInterval(worker));
      const db = clientWith(
        inBeforeEncode(() => {
          const tx = transactionNow();
          return new Promise((resolve, reject) => {
            jobs.push(() => auditInNestedTransaction(tx).then(() => resolve(), reject));
          });
        }),
      );
      await inTransaction(db, (tx) => insert(tx, 1));
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it('that waits for the outcome of its statement, when the hook does not await it', async () => {
      const outcome = Symbol('outcome');
      const db = clientWith({
        name: 'audit outcomes',
        familyId: 'sql',
        beforeEncode(plan, ctx) {
          if (isAudit(plan.sql)) return;
          let resolveKnown = () => {};
          const known = new Promise<void>((resolve) => {
            resolveKnown = resolve;
          });
          const audited = transactionNow().transaction(async (inner) => {
            await known;
            await writeAudit(inner);
          });
          const end = () => {
            resolveKnown();
            return audited;
          };
          Object.assign(ctx.state(outcome), { end });
        },
        async activityEnded(_activity, _result, ctx) {
          const { end } = ctx.state(outcome);
          if (typeof end === 'function') await end();
        },
      });
      await inTransaction(db, (tx) => insert(tx, 1));
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it('on the held connection of its statement', async () => {
      const db: Db = clientWith(
        inBeforeEncode(async () => {
          const transaction = await connection.transaction();
          await transaction.execute(db.sql.public.posts.insert([auditRow()]).build());
          await transaction.commit();
        }),
      );
      const { connection, release } = await hold(db);
      await connection.execute(db.sql.public.users.insert([user(1)]).build());
      await release();
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it.each([
      ['at once', 0],
      ['after something else', 3],
    ])('as a savepoint around each statement, opened and awaited %s', async (_, wait) => {
      const { transaction, add, release } = await savepointAroundEach(async (open) => {
        if (wait > 0) await delay(wait);
        await open();
      });

      await add(1);
      await expect(add(1)).rejects.toMatchObject({ sqlState: '23505' });
      await add(2);
      await transaction.commit();
      await release();

      expect(await stored()).toEqual({ users: [1, 2], audits: 0 });
    });

    it('of a middleware that is a class with private fields', async () => {
      class Auditing implements SqlMiddleware {
        readonly name = 'audit';
        readonly familyId = 'sql';
        #hooks = 0;
        get hooks() {
          return this.#hooks;
        }
        async beforeEncode({ sql }: { readonly sql: string }) {
          if (isAudit(sql)) return;
          this.#hooks++;
          await auditInNestedTransaction(transactionNow());
        }
        async activityEnded() {
          this.#hooks++;
        }
      }
      const auditing = new Auditing();
      await inTransaction(clientWith(auditing), (tx) => insert(tx, 1));
      expect(await stored()).toEqual({ users: [1], audits: 1 });
      expect(auditing.hooks).toBeGreaterThan(1);
    });
  });

  // Release 8.0.1 usually sent the savepoint first, so it could undo the failure.
  it('does not protect the transaction from a failing statement when the hook does not await the savepoint', async () => {
    const { transaction, add, release } = await savepointAroundEach(async (open) => {
      void open();
    });

    await add(1);
    await expect(add(1)).rejects.toMatchObject({ sqlState: '23505' });
    await expect(add(2)).rejects.toMatchObject({ sqlState: '25P02' });
    await expect(transaction.commit()).rejects.toThrow();
    await release();

    expect(await stored()).toEqual({ users: [], audits: 0 });
  });
});
