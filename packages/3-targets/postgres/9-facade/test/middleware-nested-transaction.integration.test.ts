import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import type { RuntimeTransaction, SqlMiddleware } from '@internal/sql-runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres, { type PostgresTransactionContext } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
type Tx = PostgresTransactionContext<Contract>;
type Db = ReturnType<typeof postgres<Contract>>;
type Hook = NonNullable<SqlMiddleware['beforeEncode']>;

/** The transaction that the application's code runs in. Prisma gives a middleware none, so an application passes it on like this. */
const current = new AsyncLocalStorage<Tx>();
const failure = new Error('undo');
const user = (id: number) => ({ id, email: `${id}@example.com`, name: `${id}` });

let audits = 0;
const auditRow = () => ({ id: ++audits, title: 'audit', user_id: 1, views: 0 });
const isAudit = (sql: string) => sql.includes('"posts"');

const transactionNow = (): Tx => {
  const tx = current.getStore();
  if (tx === undefined) throw new Error('The hook runs outside a transaction');
  return tx;
};
const writeAudit = (tx: Pick<Tx, 'execute' | 'sql'>) =>
  tx.execute(tx.sql.public.posts.insert([auditRow()]).build());
const audit = (tx: Pick<Tx, 'transaction'>) => tx.transaction((inner) => writeAudit(inner));
/** An audit that takes `ms` and is then undone. */
const undoneAudit = (tx: Pick<Tx, 'transaction'>, ms: number) =>
  tx
    .transaction(async (inner) => {
      await writeAudit(inner);
      await delay(ms);
      throw failure;
    })
    .catch((error: unknown) => expect(error).toBe(failure));

/** A middleware that runs `hook` in `beforeEncode` of each statement for which `applies` returns true, except those that write an audit. */
const inBeforeEncode = (
  hook: Hook,
  applies: (params: readonly unknown[]) => boolean = () => true,
): SqlMiddleware => ({
  name: 'hook',
  familyId: 'sql',
  async beforeEncode(plan, ctx, params) {
    if (!isAudit(plan.sql) && applies(plan.params)) await hook(plan, ctx, params);
  },
});
/** Whether a plan that has no SQL yet writes an audit. */
const writesAudit = (plan: object) => 'ast' in plan && JSON.stringify(plan.ast).includes('posts');
/** Runs one job after the other. */
const takeTurns = () => {
  let last: Promise<unknown> = Promise.resolve();
  return (job: () => Promise<unknown>) => {
    const turn = last.then(job);
    last = turn;
    return turn;
  };
};
const hasParam = (id: number) => (params: readonly unknown[]) => params.includes(id);

describe('a nested transaction that a middleware hook opens, on postgres', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let pool: pg.Pool;

  beforeAll(async () => {
    database = await createDevDatabase();
    pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
    await pool.query(
      'CREATE TABLE users (id INT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invited_by_id INT)',
    );
    await pool.query(
      'CREATE TABLE posts (id INT PRIMARY KEY, title TEXT NOT NULL, user_id INT NOT NULL, views INT NOT NULL)',
    );
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await pool.end();
    await database.close();
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await pool.query('DELETE FROM posts');
    await pool.query('DELETE FROM users');
  });

  const clientWith = (...middleware: SqlMiddleware[]): Db =>
    postgres({ contract, pg: pool, verifyContractSignature: false, middleware });
  const inTransaction = (db: Db, body: (tx: Tx) => Promise<unknown>) =>
    db.transaction((tx) => current.run(tx, () => body(tx)));
  const insert = (tx: Pick<Tx, 'execute' | 'sql'>, id: number) =>
    tx.execute(tx.sql.public.users.insert([user(id)]).build());
  const stored = async () => {
    const { rows } = await pool.query<{ users: number[]; audits: number }>(
      'SELECT ARRAY(SELECT id FROM users ORDER BY id) AS users, (SELECT count(*)::int FROM posts) AS audits',
    );
    return rows[0];
  };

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
        await audit(transactionNow());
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
          await audit(tx);
        }),
      );
      await inTransaction(db, (tx) => insert(tx, 1));
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it('in a nested transaction, with which it is undone', async () => {
      const db = clientWith(inBeforeEncode(() => audit(transactionNow()).then(() => {})));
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
        inBeforeEncode(() => audit(transactionNow()).then(() => {}), hasParam(1)),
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
          await lock(() => audit(tx));
        }),
      );
      await inTransaction(db, (tx) => Promise.all([1, 2, 3, 4].map((id) => insert(tx, id))));
      expect(await stored()).toEqual({ users: [1, 2, 3, 4], audits: 4 });
    });

    it('when the hooks of several statements await the same one', async () => {
      let once: Promise<unknown> | undefined;
      const db = clientWith(
        inBeforeEncode(async () => {
          once ??= audit(transactionNow());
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
          batch ??= delay(1).then(() => audit(tx));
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
          await lock(() => audit(tx));
        },
        async activityEnded(activity) {
          if (activity.kind !== 'statement' || writesAudit(activity.plan)) return;
          const tx = transactionNow();
          await lock(() => audit(tx));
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
        await lock(() => audit(tx));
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
          started.set(ctx, audit(transactionNow()));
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
        once ??= audit(transactionNow());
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
      const db = clientWith(
        inBeforeEncode(() => {
          const tx = transactionNow();
          return new Promise((resolve, reject) => {
            jobs.push(() => audit(tx).then(() => resolve(), reject));
          });
        }),
      );
      await inTransaction(db, (tx) => insert(tx, 1));
      clearInterval(worker);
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
      const connection = await db.runtime().connection();
      await connection.execute(db.sql.public.users.insert([user(1)]).build());
      await connection.release();
      expect(await stored()).toEqual({ users: [1], audits: 1 });
    });

    it.each([
      ['awaited', 0],
      ['awaited after something else', 3],
      ['not awaited', undefined],
    ] as const)(
      'as a savepoint around each statement, ended in activityEnded: %s',
      async (_, wait) => {
        const savepoints = new WeakMap<object, Promise<RuntimeTransaction>>();
        const db: Db = clientWith({
          name: 'savepoints',
          familyId: 'sql',
          async beforeEncode(_plan, ctx) {
            if (wait) await delay(wait);
            const savepoint = transaction.transaction();
            savepoints.set(ctx, savepoint);
            if (wait !== undefined) await savepoint;
          },
          async activityEnded(_activity, result, ctx) {
            const savepoint = await savepoints.get(ctx);
            await (result.outcome === 'failed' ? savepoint?.rollback() : savepoint?.commit());
          },
        });
        const connection = await db.runtime().connection();
        const transaction = await connection.transaction();
        const add = (id: number) =>
          transaction.execute(db.sql.public.users.insert([user(id)]).build());

        await add(1);
        if (wait !== undefined) await expect(add(1)).rejects.toMatchObject({ sqlState: '23505' });
        await add(2);
        await transaction.commit();
        await connection.release();

        expect(await stored()).toEqual({ users: [1, 2], audits: 0 });
      },
    );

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
          await audit(transactionNow());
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

  describe('does not undo a write that was reported as done, when it is rolled back', () => {
    it.each<[string, SqlMiddleware[]]>([
      [
        'not awaited, and the hook returns at once',
        [inBeforeEncode(() => void undoneAudit(transactionNow(), 10))],
      ],
      [
        'not awaited, and the hook goes on for a while',
        [
          inBeforeEncode(() => {
            void undoneAudit(transactionNow(), 25);
            return delay(8);
          }),
        ],
      ],
      [
        'awaited only for a limited time',
        [
          inBeforeEncode(async () => {
            await Promise.race([undoneAudit(transactionNow(), 25), delay(8)]);
          }),
        ],
      ],
      [
        'opened from a timer, while the hook of another middleware runs',
        [
          inBeforeEncode(() => {
            const tx = transactionNow();
            setTimeout(() => void undoneAudit(tx, 25), 2);
          }),
          inBeforeEncode(() => delay(8)),
        ],
      ],
      [
        'opened from a timer, while the hook still runs',
        [
          inBeforeEncode(() => {
            const tx = transactionNow();
            setTimeout(() => void undoneAudit(tx, 25), 2);
            return delay(8);
          }),
        ],
      ],
    ])('%s', async (_, middleware) => {
      await inTransaction(clientWith(...middleware), async (tx) => {
        await insert(tx, 1);
        await delay(45);
      });
      expect(await stored()).toEqual({ users: [1], audits: 0 });
    });

    it('awaited, beside another write whose hook is slow', async () => {
      const db = clientWith(
        inBeforeEncode(() => undoneAudit(transactionNow(), 10).then(() => {}), hasParam(1)),
        inBeforeEncode(() => delay(5), hasParam(2)),
      );
      await inTransaction(db, (tx) => Promise.all([insert(tx, 2), insert(tx, 1)]));
      expect(await stored()).toEqual({ users: [1, 2], audits: 0 });
    });

    it('through a queue whose next job runs in the async context of the job before', async () => {
      const jobs: Array<() => Promise<unknown>> = [];
      let busy = false;
      const next = () => {
        const job = busy ? undefined : jobs.shift();
        if (job === undefined) return;
        busy = true;
        void job().then(() => {
          busy = false;
          next();
        });
      };
      const add = (job: () => Promise<unknown>) =>
        new Promise<void>((resolve) => {
          jobs.push(() => job().then(() => resolve()));
          next();
        });
      const db = clientWith(
        inBeforeEncode(async () => {
          const tx = transactionNow();
          await add(() => audit(tx));
          await delay(15);
        }, hasParam(1)),
        inBeforeEncode(() => {
          const tx = transactionNow();
          return add(() => undoneAudit(tx, 25));
        }, hasParam(2)),
      );
      await inTransaction(db, (tx) => Promise.all([insert(tx, 1), insert(tx, 2)]));
      expect(await stored()).toEqual({ users: [1, 2], audits: 1 });
    });
  });
});
