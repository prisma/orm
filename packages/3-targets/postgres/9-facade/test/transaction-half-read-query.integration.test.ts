import { createDevDatabase, timeouts } from '@repo/test-utils';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type PostgresTransactionContext } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
type Tx = PostgresTransactionContext<Contract>;

const CLOSED = { code: 'RUNTIME.TRANSACTION_CLOSED' };
const failure = new Error('callback failed');
const USERS = 9;
const ADDED = 100;

describe.each([
  ['with a cursor', { cursor: { batchSize: 2 } }],
  ['without a cursor', {}],
])('a query that is half read when its transaction ends, %s', (_, options) => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let pool: pg.Pool;
  let db: ReturnType<typeof postgres<Contract>>;
  const outcomes: string[] = [];

  beforeAll(async () => {
    database = await createDevDatabase();
    pool = new pg.Pool({ connectionString: database.connectionString, max: 1 });
    db = postgres({
      contract,
      pg: pool,
      verifyContractSignature: false,
      middleware: [
        {
          name: 'outcomes',
          familyId: 'sql',
          async activityFinalized({ kind }, { outcome }) {
            if (kind === 'transaction') outcomes.push(outcome);
          },
        },
      ],
      ...options,
    });
    await pool.query(
      'CREATE TABLE users (id INT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, invited_by_id INT)',
    );
    await pool.query(`INSERT INTO users SELECT n, 'a', 'a' FROM generate_series(1, ${USERS}) n`);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    outcomes.length = 0;
    await pool.query('DELETE FROM users WHERE id >= $1', [ADDED]);
  });

  afterAll(async () => {
    await db.close();
    await pool.end();
    await database.close();
  }, timeouts.spinUpPpgDev);

  const added = async () =>
    (
      await pool.query<{ id: number }>('SELECT id FROM users WHERE id >= $1 ORDER BY id', [ADDED])
    ).rows.map(({ id }) => id);
  const add = (tx: Pick<Tx, 'orm'>, id: number) =>
    tx.orm.public.User.select('id').create({ id, email: 'a', name: 'a' });
  const readUsers = (tx: Pick<Tx, 'orm'>) =>
    tx.orm.public.User.select('id').all()[Symbol.asyncIterator]();

  it(
    'does not hold up a callback that returns, and a later read rejects',
    async () => {
      const users = await db.transaction(async (tx) => {
        await add(tx, ADDED);
        const reading = readUsers(tx);
        await reading.next();
        return { reading };
      });

      await expect(users.reading.next()).rejects.toMatchObject(CLOSED);
      expect(await added()).toEqual([ADDED]);
      expect(outcomes).toEqual(['committed']);
    },
    timeouts.databaseOperation,
  );

  it(
    'does not hold up a callback that throws, and its error reaches the caller',
    async () => {
      await expect(
        db.transaction(async (tx) => {
          await add(tx, ADDED);
          await readUsers(tx).next();
          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(await added()).toEqual([]);
      expect(outcomes).toEqual(['rolled-back']);
    },
    timeouts.databaseOperation,
  );

  it.each(['returns', 'throws'])(
    'does not hold up a nested transaction whose callback %s, and the outer one goes on',
    async (how) => {
      await db.transaction(async (tx) => {
        await tx
          .transaction(async (inner) => {
            await add(inner, ADDED);
            await readUsers(inner).next();
            if (how === 'throws') throw failure;
          })
          .catch((error: unknown) => expect(error).toBe(failure));
        await add(tx, ADDED + 1);
      });

      expect(await added()).toEqual(how === 'throws' ? [ADDED + 1] : [ADDED, ADDED + 1]);
      expect(outcomes).toEqual([how === 'throws' ? 'rolled-back' : 'committed', 'committed']);
    },
    timeouts.databaseOperation,
  );

  it.each(['the transaction', 'a nested transaction'])(
    'ends a loop that nobody awaited with an error when %s ends, and never as if there were no more rows',
    async (which) => {
      const counts: number[] = [];
      let refused: Promise<unknown> = Promise.resolve();
      const readUnawaited = async (tx: Pick<Tx, 'orm'>) => {
        let count = 0;
        await new Promise<void>((reached) => {
          const loop = (async () => {
            for await (const _ of tx.orm.public.User.select('id').all()) {
              count += 1;
              if (count === 1) reached();
              await new Promise((resolve) => setImmediate(resolve));
            }
          })();
          refused = expect(loop)
            .rejects.toMatchObject(CLOSED)
            .then(() => counts.push(count));
        });
      };

      await db.transaction(async (tx) => {
        if (which === 'the transaction') await readUnawaited(tx);
        else await tx.transaction(readUnawaited);
        if (which !== 'the transaction') await add(tx, ADDED);
      });
      await refused;

      expect(counts[0]).toBeLessThan(USERS);
      expect(outcomes.at(-1)).toBe('committed');
      expect(await added()).toEqual(which === 'the transaction' ? [] : [ADDED]);
    },
    timeouts.databaseOperation,
  );

  it.each(['the transaction', 'a nested transaction'])(
    'gives an awaited ORM read every row or an error, whenever %s ends, and never only some rows',
    async (which) => {
      const all = Array.from({ length: USERS }, (_, index) => index + 1);
      const seen = new Set<string>();
      for (let turns = 0; turns < 30; turns++) {
        let reading: Promise<unknown> = Promise.resolve();
        const readUnawaited = async (tx: Pick<Tx, 'orm'>) => {
          reading = tx.orm.public.User.select('id')
            .all()
            .toArray()
            .then(
              (rows) => rows.map(({ id }) => id).sort((a, b) => a - b),
              (error: { code?: string }) => error.code,
            );
          for (let turn = 0; turn < turns; turn++) {
            await new Promise((resolve) => setImmediate(resolve));
          }
        };

        await db.transaction(async (tx) => {
          if (which === 'the transaction') await readUnawaited(tx);
          else await tx.transaction(readUnawaited);
        });

        const outcome = await reading;
        expect([all, CLOSED.code]).toContainEqual(outcome);
        seen.add(outcome === CLOSED.code ? 'refused' : 'all rows');
      }

      if ('cursor' in options) expect(seen).toEqual(new Set(['refused', 'all rows']));
    },
    timeouts.databaseOperation,
  );

  it.each(['a transaction', 'a nested transaction'])(
    'refuses the rest of a loop that runs beside the commit() of %s the application holds, which still counts as committed',
    async (which) => {
      const connection = await db.runtime().connection();
      try {
        const outer = await connection.transaction();
        const transaction = which === 'a transaction' ? outer : await outer.transaction();
        const seen: number[] = [];
        const loop = (async () => {
          const plan = db.raw.sql`SELECT id FROM users ORDER BY id`.returnsRow({ id: 'pg/int4@1' });
          for await (const { id } of transaction.query(plan.build())) seen.push(id);
        })();
        const settled = loop.then(
          () => 'all rows',
          (error: { code?: string }) => error.code,
        );
        while (seen.length === 0) await new Promise((resolve) => setImmediate(resolve));

        await transaction.commit();

        expect([await settled, seen.length < USERS]).toEqual(
          'cursor' in options ? [CLOSED.code, true] : ['all rows', false],
        );
        if (transaction !== outer) await outer.commit();
        expect(outcomes.at(-1)).toBe('committed');
      } finally {
        await connection.release();
      }
    },
    timeouts.databaseOperation,
  );

  it(
    'ends a query that is being read when its connection is released with the transaction open, and lets the client close',
    async () => {
      const own = new pg.Pool({ connectionString: database.connectionString, max: 1 });
      const other = postgres({ contract, pg: own, verifyContractSignature: false, ...options });
      for (let turns = 0; turns < 40; turns++) {
        const connection = await other.runtime().connection();
        const transaction = await connection.transaction();
        const plan = other.raw.sql`SELECT id FROM users`.returnsRow({ id: 'pg/int4@1' }).build();
        const reading = transaction.query(plan).toArray();
        const settled = reading.then(
          () => 'settled',
          () => 'settled',
        );
        for (let turn = 0; turn < turns; turn++) await undefined;

        await connection.release();

        expect(await settled).toBe('settled');
      }
      await other.close();
      await own.end();
    },
    timeouts.databaseOperation,
  );

  it(
    'stores a write that nobody awaited behind it',
    async () => {
      let written: Promise<unknown> = Promise.resolve();
      await db.transaction(async (tx) => {
        await readUsers(tx).next();
        written = Promise.allSettled([add(tx, ADDED)]);
        for (let turn = 0; turn < 80; turn++) await undefined;
      });
      await written;

      expect(await added()).toEqual([ADDED]);
    },
    timeouts.databaseOperation,
  );
});
