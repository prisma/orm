import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { orm } from '@internal/sql-orm-client';
import type { SqlTransactionOptions } from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { LiveContract } from '#live-types';
import { exampleDatabase, withSeededDatabase } from '../live-database';
import type { LiveServer } from '../live-server';

/** The options of a transaction the ORM opens for its own write. */
const ormStart = {
  isolationLevel: 'ReadCommitted',
  [Symbol.for('@prisma/begin-with-first-statement')]: true,
};

function observeStarts(server: LiveServer, failure?: Error) {
  let pendingFailure = failure;
  const starts: (SqlTransactionOptions | undefined)[] = [];
  const destroyed: unknown[] = [];
  const create = server.runtimeDriver.create.bind(server.runtimeDriver);
  const spy = vi.spyOn(server.runtimeDriver, 'create').mockImplementation((...args) => {
    const driver = create(...args);
    const acquire = driver.acquireConnection.bind(driver);
    vi.spyOn(driver, 'acquireConnection').mockImplementation(async () => {
      const connection = await acquire();
      const begin = connection.beginTransaction.bind(connection);
      vi.spyOn(connection, 'beginTransaction').mockImplementation(async (start) => {
        starts.push(start);
        if (pendingFailure !== undefined) {
          const error = pendingFailure;
          pendingFailure = undefined;
          await connection.execute({ sql: 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE' });
          throw error;
        }
        return begin(start);
      });
      const destroy = connection.destroy.bind(connection);
      vi.spyOn(connection, 'destroy').mockImplementation(async (reason) => {
        destroyed.push(reason);
        await destroy(reason);
      });
      return connection;
    });
    return driver;
  });
  return { starts, destroyed, restore: () => spy.mockRestore() };
}

export function describeTransactionIsolation(server: LiveServer): void {
  describe(`${server.displayName} client transaction ownership`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    it('uses implicit activity transactions for ORM read-back, participates in explicit transactions, and leaves manual starts unconfigured', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        const observed = observeStarts(server);
        try {
          await using db = server.client({
            url,
            verifyContractSignature: false,
            poolOptions: { max: 1 },
            transactionOptions: { isolationLevel: 'Serializable', timeout: 1 },
            middleware: [
              {
                name: 'slow-implicit-work',
                async beforeEncode() {
                  await new Promise((resolve) => setTimeout(resolve, 5));
                },
              },
            ],
          });
          expect(
            await db.orm.User.select('id', 'email', 'role').create({
              id: 10,
              email: 'implicit@example.com',
              role: 'USER',
            }),
          ).toEqual({ id: 10, email: 'implicit@example.com', role: 'USER' });
          expect(observed.starts).toEqual([ormStart]);
          expect(
            await db.transaction(
              async (tx) =>
                tx.orm.User.select('id', 'email', 'role').create({
                  id: 11,
                  email: 'explicit@example.com',
                  role: 'ADMIN',
                }),
              { timeout: null },
            ),
          ).toEqual({ id: 11, email: 'explicit@example.com', role: 'ADMIN' });
          expect(observed.starts).toEqual([ormStart, { isolationLevel: 'Serializable' }]);
          const held = await db.runtime().connection();
          try {
            const manual = await held.transaction();
            await manual.rollback();
          } finally {
            await held.release();
          }
          expect(observed.starts).toEqual([
            ormStart,
            { isolationLevel: 'Serializable' },
            undefined,
          ]);
          const pinned = await db.runtime().connection();
          try {
            const models = orm<LiveContract>({
              context: db.context,
              runtime: pinned,
              implicitTransactionOptions: { isolationLevel: 'ReadCommitted' },
            })[UNBOUND_NAMESPACE_ID];
            expect(
              await models.User.select('id', 'email', 'role').create({
                id: 12,
                email: 'held@example.com',
                role: 'USER',
              }),
            ).toEqual({ id: 12, email: 'held@example.com', role: 'USER' });
          } finally {
            await pinned.release();
          }
          expect(observed.starts).toEqual([
            ormStart,
            { isolationLevel: 'Serializable' },
            undefined,
            ormStart,
          ]);
        } finally {
          observed.restore();
        }
      });
    });

    it('discards timed callback ORM writes and uses a fresh session', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        const observed = observeStarts(server);
        try {
          await using db = server.client({
            url,
            verifyContractSignature: false,
            poolOptions: { max: 1 },
            transactionOptions: { isolationLevel: 'RepeatableRead', timeout: 100 },
          });
          const identity = db.raw.sql`SELECT CONNECTION_ID() AS id`
            .returnsRow({ id: 'mysql/bigint@1' })
            .build();
          const before = await db.query(identity);
          let written = false;
          let late: (() => Promise<unknown>) | undefined;
          await expect(
            db.transaction(async (tx) => {
              await tx.orm.User.select('id', 'email', 'role').create({
                id: 20,
                email: 'expired@example.com',
                role: 'USER',
              });
              written = true;
              late = async () => tx.orm.User.select('id').where({ id: 20 }).all();
              await new Promise<void>(() => {});
            }),
          ).rejects.toMatchObject({
            code: 'RUNTIME.TRANSACTION_TIMEOUT',
            details: { timeout: 100 },
          });
          expect(written).toBe(true);
          expect(await db.orm.User.select('id').where({ id: 20 }).all()).toEqual([]);
          expect(await db.query(identity)).not.toEqual(before);
          expect(observed.destroyed).toEqual([
            expect.objectContaining({ code: 'RUNTIME.TRANSACTION_TIMEOUT' }),
          ]);
          if (late === undefined) throw new Error('Missing late ORM operation');
          await expect(late()).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_CLOSED' });
          expect(observed.starts).toEqual([{ isolationLevel: 'RepeatableRead' }]);
          await expect(db.transaction(async () => 42, { timeout: null })).resolves.toBe(42);
        } finally {
          observed.restore();
        }
      });
    });

    it('destroys a callback-owned connection after failed setup with a pending next-transaction setting', async () => {
      await withSeededDatabase(server, exampleDatabase, async (url) => {
        const failure = new Error('BEGIN unavailable after SET');
        const observed = observeStarts(server, failure);
        try {
          await using db = server.client({
            url,
            verifyContractSignature: false,
            poolOptions: { max: 1 },
          });
          const identity = db.raw.sql`SELECT CONNECTION_ID() AS id`
            .returnsRow({ id: 'mysql/bigint@1' })
            .build();
          const before = await db.query(identity);
          const callback = vi.fn(async () => 42);
          await expect(
            db.transaction(callback, { isolationLevel: 'Serializable', timeout: 100 }),
          ).rejects.toBe(failure);
          expect(callback).not.toHaveBeenCalled();
          expect(observed.destroyed).toEqual([failure]);
          expect(await db.query(identity)).not.toEqual(before);
          expect(
            await db.transaction(async (tx) =>
              tx.orm.User.select('id', 'email', 'role').where({ id: 1 }).all(),
            ),
          ).toEqual([{ id: 1, email: 'b@example.com', role: 'ADMIN' }]);
          expect(observed.starts).toEqual([
            { isolationLevel: 'Serializable' },
            { isolationLevel: undefined },
          ]);
        } finally {
          observed.restore();
        }
      });
    });
  });
}
