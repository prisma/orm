import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Contract } from '@internal/contract/types';
import { coreHash, profileHash } from '@internal/contract/types';
import sqliteDriver from '@internal/driver-sqlite/runtime';
import { SqlStorage } from '@internal/sql-contract/types';
import { RawQueryAst } from '@internal/sql-relational-core/ast';
import { planFromAst } from '@internal/sql-relational-core/plan';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  InteractiveTransactionsCapability,
  SqliteTransactionOptions,
} from '../src/exports/runtime';

// No third-party mocks needed: node:sqlite (built-in) drives the real driver.

import sqlite from '../src/runtime/sqlite';

type TransactionalContract = Contract<SqlStorage> & {
  readonly requiredCapabilities: readonly InteractiveTransactionsCapability[];
};

const contract: TransactionalContract = {
  target: 'sqlite',
  targetFamily: 'sql',
  profileHash: profileHash('sqlite-transaction-test'),
  domain: applicationDomainOf({ models: {} }),
  roots: {},
  storage: new SqlStorage({
    storageHash: coreHash('sqlite-transaction-test'),
    namespaces: {
      unbound: sqliteCreateNamespace({ id: 'unbound', entries: { table: {} } }),
    },
  }),
  extensions: {},
  requiredCapabilities: ['conn.interactiveTransactions'],
  meta: {},
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('sqlite transaction isolation options', () => {
  it.each([
    [10, undefined, true],
    [10, null, false],
    [null, 1, true],
    [undefined, undefined, false],
    [2147483647, null, false],
  ] as const)(
    'resolves global timeout %s and local %s independently of isolation',
    async (global, local, expires) => {
      const db = sqlite({
        contract,
        path: ':memory:',
        transactionOptions: { isolationLevel: 'Serializable', timeout: global },
      });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      const entered = deferred();
      const resume = deferred();
      const run = db.transaction(
        async () => {
          entered.resolve();
          await resume.promise;
          return 42;
        },
        { timeout: local },
      );
      const outcome = expires
        ? expect(run).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_TIMEOUT' })
        : expect(run).resolves.toBe(42);
      await entered.promise;
      await vi.advanceTimersByTimeAsync(20);
      resume.resolve();
      await outcome;
      expect(vi.getTimerCount()).toBe(0);
      const connection = await db.runtime().connection();
      const manual = await connection.transaction();
      await vi.advanceTimersByTimeAsync(20);
      await manual.rollback();
      await connection.release();
      await db.close();
    },
  );
  it.each([
    [undefined, undefined, undefined],
    [{}, {}, undefined],
    [{ isolationLevel: undefined }, { isolationLevel: undefined }, undefined],
    [{ isolationLevel: 'Serializable' }, undefined, 'Serializable'],
    [{ isolationLevel: 'Serializable' }, {}, 'Serializable'],
    [{ isolationLevel: 'Serializable' }, { isolationLevel: undefined }, 'Serializable'],
    [undefined, { isolationLevel: 'Serializable' }, 'Serializable'],
  ] as const)('resolves global %j and local %j', async (global, local, isolationLevel) => {
    const db = sqlite({ contract, path: ':memory:', transactionOptions: global });
    const runtime = db.runtime();
    const open = runtime.connection.bind(runtime);
    const starts: unknown[] = [];
    vi.spyOn(runtime, 'connection').mockImplementation(async () => {
      const connection = await open();
      const begin = connection.transaction.bind(connection);
      vi.spyOn(connection, 'transaction').mockImplementation((start) => {
        starts.push(start);
        return begin(start);
      });
      return connection;
    });
    try {
      expect(await db.transaction(async () => 42, local)).toBe(42);
      const manual = await runtime.connection();
      await (await manual.transaction()).rollback();
      await manual.release();
      expect(starts).toEqual([{ isolationLevel }, undefined]);
    } finally {
      await db.close();
    }
  });

  const invalid = [
    ...[0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2147483648].map(
      (timeout) => ({ timeout }),
    ),
    null,
    1,
    'Serializable',
    { isolationLevel: null },
    { isolationLevel: 1 },
    { isolationLevel: 'ReadCommitted' },
    { isolationLevel: 'ReadUncommitted' },
    { isolationLevel: 'RepeatableRead' },
    { isolationLevel: 'Serializable; SELECT 1' },
    { isolationLevel: 'Serializable', extra: true },
  ];

  it.each(invalid)(
    'rejects invalid factory options %j before constructing the runtime',
    (value) => {
      expect(() =>
        sqlite({ contract, transactionOptions: value as SqliteTransactionOptions }),
      ).toThrow(
        expect.objectContaining({
          code: 'RUNTIME.ARGUMENT_INVALID',
          why: expect.any(String),
          fix: expect.any(String),
        }),
      );
    },
  );

  it.each(invalid)('rejects invalid callback options %j before acquisition', async (value) => {
    const db = sqlite({ contract, path: ':memory:' });
    const acquire = vi.spyOn(db.runtime(), 'connection');
    const callback = vi.fn(async () => 42);
    try {
      await expect(
        db.transaction(callback, value as SqliteTransactionOptions),
      ).rejects.toMatchObject({
        code: 'RUNTIME.ARGUMENT_INVALID',
        why: expect.any(String),
        fix: expect.any(String),
      });
      expect(acquire).not.toHaveBeenCalled();
      expect(callback).not.toHaveBeenCalled();
    } finally {
      await db.close();
    }
  });
});

describe('sqlite transaction()', () => {
  it("offers the client's toSql", async () => {
    const db = sqlite({ contract, path: ':memory:' });
    await db.connect({ path: ':memory:' });

    const toSql = await db.transaction(async (tx) => tx.toSql);
    await db.close();

    expect(toSql).toBe(db.toSql);
  });

  it('transaction() runs the callback and returns its result', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    await db.connect({ path: ':memory:' });

    const result = await db.transaction(async () => 'tx-value');

    expect(result).toBe('tx-value');
    await db.close();
  });

  it('transaction() provides sql on the transaction context', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    await db.connect({ path: ':memory:' });

    let receivedTx: { sql?: unknown } | undefined;
    await db.transaction(async (tx) => {
      receivedTx = tx;
    });

    expect(receivedTx).toBeDefined();
    expect(receivedTx!.sql).toBeDefined();
    await db.close();
  });

  it('transaction() provides orm on the transaction context', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    await db.connect({ path: ':memory:' });

    let receivedTx: { orm?: unknown } | undefined;
    await db.transaction(async (tx) => {
      receivedTx = tx;
    });

    expect(receivedTx).toBeDefined();
    expect(receivedTx!.orm).toBeDefined();
    await db.close();
  });

  it('transaction() lazily creates runtime on first use', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    await db.connect({ path: ':memory:' });

    await db.transaction(async () => 'value');

    expect(db.runtime()).toBeDefined();
    await db.close();
  });

  it('rejects escaped queries and delayed prepared rows after callback completion', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    try {
      const plan = planFromAst<{ id: number }>(
        RawQueryAst.rows(['select 1 as id'], {
          id: { codecId: 'sqlite/integer@1', nullable: false },
        }),
        db.contract,
      );
      const prepared = await db.prepare({}, () => plan);
      const escaped = await db.transaction(async (tx) => {
        expect(await tx.query(plan)).toEqual([{ id: 1 }]);
        expect(await prepared.query(tx, {})).toEqual([{ id: 1 }]);
        return {
          tx,
          rows: tx.query(plan),
          preparedRows: prepared.query(tx, {}),
        };
      });

      await expect(escaped.tx.query(plan).toArray()).rejects.toThrow(/transaction has ended/);
      await expect(prepared.query(escaped.tx, {}).toArray()).rejects.toThrow(
        /transaction has ended/,
      );
      await expect(escaped.rows.toArray()).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_CLOSED',
      });
      await expect(escaped.preparedRows.toArray()).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_CLOSED',
      });
    } finally {
      await db.close();
    }
  });

  it('transaction() rejects with "SQLite client is closed" after close()', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    await db.close();

    await expect(db.transaction(async () => 'value')).rejects.toThrow('SQLite client is closed');
  });

  it('serializes 20 concurrent transaction() calls without overlapping callbacks (#29870)', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    const transactionCount = 20;
    const order: number[] = [];
    let activeTransactions = 0;
    let maxActiveTransactions = 0;

    try {
      const results = await Promise.allSettled(
        Array.from({ length: transactionCount }, (_, i) =>
          db.transaction(async () => {
            activeTransactions += 1;
            maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
            try {
              await Promise.resolve();
              order.push(i);
              return i * 2;
            } finally {
              activeTransactions -= 1;
            }
          }),
        ),
      );

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      expect(fulfilled).toHaveLength(transactionCount);
      expect(order).toHaveLength(transactionCount);
      expect(maxActiveTransactions).toBe(1);
    } finally {
      await db.close();
    }
  });

  it('continues processing queued transactions after a rejected transaction', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    try {
      const first = db.transaction(async () => {
        throw new Error('boom');
      });
      const second = db.transaction(async () => 'ok');

      await expect(first).rejects.toThrow('boom');
      await expect(second).resolves.toBe('ok');
    } finally {
      await db.close();
    }
  });

  it('serializes concurrent transactions across separate clients targeting the same SQLite file', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-queue-'));
    const dbPath = join(tempDir, 'shared.db');
    const db1 = sqlite({ contract, path: dbPath });
    const db2 = sqlite({ contract, path: dbPath });
    let activeTransactions = 0;
    let maxActiveTransactions = 0;

    try {
      const results = await Promise.all([
        ...Array.from({ length: 5 }, (_, i) =>
          db1.transaction(async () => {
            activeTransactions += 1;
            maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
            try {
              await new Promise((resolve) => setTimeout(resolve, 5));
              return `db1-${i}`;
            } finally {
              activeTransactions -= 1;
            }
          }),
        ),
        ...Array.from({ length: 5 }, (_, i) =>
          db2.transaction(async () => {
            activeTransactions += 1;
            maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
            try {
              await new Promise((resolve) => setTimeout(resolve, 5));
              return `db2-${i}`;
            } finally {
              activeTransactions -= 1;
            }
          }),
        ),
      ]);

      expect(results).toHaveLength(10);
      expect(maxActiveTransactions).toBe(1);
    } finally {
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('shares the queue between plain paths and percent-encoded file: URI aliases', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-uri-queue-'));
    const dbPath = join(tempDir, 'shared db.db');
    const fileUri = pathToFileURL(dbPath).href;
    const db1 = sqlite({ contract, path: dbPath });
    const db2 = sqlite({ contract, path: fileUri });
    let activeTransactions = 0;
    let maxActiveTransactions = 0;

    try {
      await Promise.all([
        db1.transaction(async () => {
          activeTransactions += 1;
          maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
          try {
            await new Promise((resolve) => setTimeout(resolve, 10));
          } finally {
            activeTransactions -= 1;
          }
        }),
        db2.transaction(async () => {
          activeTransactions += 1;
          maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
          try {
            await new Promise((resolve) => setTimeout(resolve, 10));
          } finally {
            activeTransactions -= 1;
          }
        }),
      ]);

      expect(maxActiveTransactions).toBe(1);
    } finally {
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects a closed client immediately without waiting behind another client transaction', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-closed-queue-'));
    const dbPath = join(tempDir, 'shared.db');
    const db1 = sqlite({ contract, path: dbPath });
    const db2 = sqlite({ contract, path: dbPath });
    let startedFirst!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      startedFirst = resolve;
    });
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    try {
      const activeTx = db1.transaction(async () => {
        startedFirst();
        await gate;
      });
      await firstStarted;
      await db2.close();

      await expect(db2.transaction(async () => 'never')).rejects.toThrow('SQLite client is closed');
      releaseFirst();
      await activeTx;
    } finally {
      releaseFirst?.();
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('treats mode=memory in a filename as a file-backed database rather than in-memory', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-mode-memory-name-'));
    const dbPath = join(tempDir, 'mode=memory.db');
    const fileUri = pathToFileURL(dbPath).href;
    const db1 = sqlite({ contract, path: dbPath });
    const db2 = sqlite({ contract, path: fileUri });
    let activeTransactions = 0;
    let maxActiveTransactions = 0;

    try {
      await Promise.all([
        db1.transaction(async () => {
          activeTransactions += 1;
          maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
          try {
            await new Promise((resolve) => setTimeout(resolve, 10));
          } finally {
            activeTransactions -= 1;
          }
        }),
        db2.transaction(async () => {
          activeTransactions += 1;
          maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
          try {
            await new Promise((resolve) => setTimeout(resolve, 10));
          } finally {
            activeTransactions -= 1;
          }
        }),
      ]);

      expect(maxActiveTransactions).toBe(1);
    } finally {
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('keeps file: URIs with ?mode=memory query isolated from file-backed queues', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-query-memory-'));
    const dbPath = join(tempDir, 'shared.db');
    const memoryUri = `${pathToFileURL(dbPath).href}?mode=memory&cache=shared`;
    const db1 = sqlite({ contract, path: memoryUri });
    const db2 = sqlite({ contract, path: memoryUri });
    let activeTransactions = 0;
    let maxActiveTransactions = 0;
    let bothStarted!: () => void;
    const bothActive = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });

    try {
      await Promise.all([
        db1.transaction(async () => {
          activeTransactions += 1;
          maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
          if (activeTransactions === 2) bothStarted();
          try {
            await bothActive;
          } finally {
            activeTransactions -= 1;
          }
        }),
        db2.transaction(async () => {
          activeTransactions += 1;
          maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
          if (activeTransactions === 2) bothStarted();
          try {
            await bothActive;
          } finally {
            activeTransactions -= 1;
          }
        }),
      ]);

      expect(maxActiveTransactions).toBe(2);
    } finally {
      bothStarted?.();
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  async function measureMaxConcurrentTransactions(
    db1: ReturnType<typeof sqlite<TransactionalContract>>,
    db2: ReturnType<typeof sqlite<TransactionalContract>>,
    mode: 'serialized' | 'concurrent',
  ): Promise<number> {
    let activeTransactions = 0;
    let maxActiveTransactions = 0;
    let bothStarted: (() => void) | undefined;
    const bothActive = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });

    const runOn = (db: ReturnType<typeof sqlite<TransactionalContract>>) =>
      db.transaction(async () => {
        activeTransactions += 1;
        maxActiveTransactions = Math.max(maxActiveTransactions, activeTransactions);
        try {
          if (mode === 'concurrent') {
            if (activeTransactions === 2) bothStarted?.();
            await bothActive;
          } else {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
        } finally {
          activeTransactions -= 1;
        }
      });

    try {
      await Promise.all([runOn(db1), runOn(db2)]);
    } finally {
      bothStarted?.();
    }

    return maxActiveTransactions;
  }

  it('preserves trailing whitespace in filenames when sharing queues with %20 file: URIs', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-trailing-space-queue-'));
    const dbPath = join(tempDir, 'shared.db ');
    const fileUri = pathToFileURL(dbPath).href;
    expect(fileUri.endsWith('%20')).toBe(true);
    const db1 = sqlite({ contract, path: dbPath });
    const db2 = sqlite({ contract, path: fileUri });

    try {
      expect(await measureMaxConcurrentTransactions(db1, db2, 'serialized')).toBe(1);
    } finally {
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('treats file::memory:archive.db as file-backed rather than in-memory', async () => {
    // Redirect driver connection for colon-containing names to :memory: so the queue-key routing
    // test runs identically on Windows (where ':' is invalid in filenames) without touching cwd.
    const originalCreate = sqliteDriver.create.bind(sqliteDriver);
    const createSpy = vi.spyOn(sqliteDriver, 'create').mockImplementation(() => {
      const driver = originalCreate();
      const originalConnect = driver.connect.bind(driver);
      vi.spyOn(driver, 'connect').mockImplementation((binding) =>
        originalConnect(
          binding.path === 'file::memory:archive.db' || binding.path === ':memory:archive.db'
            ? { kind: 'path', path: ':memory:' }
            : binding,
        ),
      );
      return driver;
    });

    const db1 = sqlite({ contract, path: 'file::memory:archive.db' });
    const db2 = sqlite({ contract, path: ':memory:archive.db' });

    try {
      expect(await measureMaxConcurrentTransactions(db1, db2, 'serialized')).toBe(1);
    } finally {
      createSpy.mockRestore();
      await db1.close();
      await db2.close();
    }
  });

  it('keeps exact file::memory: URIs isolated from shared queues', async () => {
    const db1 = sqlite({ contract, path: 'file::memory:' });
    const db2 = sqlite({ contract, path: 'file::memory:?cache=shared' });

    try {
      expect(await measureMaxConcurrentTransactions(db1, db2, 'concurrent')).toBe(2);
    } finally {
      await db1.close();
      await db2.close();
    }
  });

  function createDirectoryLink(target: string, linkPath: string): void {
    try {
      symlinkSync(target, linkPath, 'dir');
    } catch (error) {
      if (
        process.platform === 'win32' &&
        error instanceof Error &&
        'code' in error &&
        error.code === 'EPERM'
      ) {
        symlinkSync(target, linkPath, 'junction');
        return;
      }
      throw error;
    }
  }

  it('shares the queue through symlinked directories', async () => {
    const tempDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'prisma-sqlite-symlink-')));
    const dir = join(tempDir, 'dir');
    const leaf = join(tempDir, 'other', 'leaf');
    mkdirSync(dir, { recursive: true });
    mkdirSync(leaf, { recursive: true });
    const link = join(dir, 'link');
    createDirectoryLink(leaf, link);

    const db1 = sqlite({ contract, path: join(leaf, 'test.db') });
    const db2 = sqlite({ contract, path: join(link, 'test.db') });

    try {
      expect(await measureMaxConcurrentTransactions(db1, db2, 'serialized')).toBe(1);
    } finally {
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('shares the queue through symlinked directories with missing ancestor segments', async () => {
    const tempDir = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'prisma-sqlite-symlink-missing-')),
    );
    const dir = join(tempDir, 'dir');
    const leaf = join(tempDir, 'other', 'leaf');
    mkdirSync(dir, { recursive: true });
    mkdirSync(leaf, { recursive: true });
    const link = join(dir, 'link');
    createDirectoryLink(leaf, link);

    const originalCreate = sqliteDriver.create.bind(sqliteDriver);
    const createSpy = vi.spyOn(sqliteDriver, 'create').mockImplementation(() => {
      const driver = originalCreate();
      const originalConnect = driver.connect.bind(driver);
      vi.spyOn(driver, 'connect').mockImplementation(() =>
        originalConnect({ kind: 'path', path: ':memory:' }),
      );
      return driver;
    });

    const dbMissingDirect = sqlite({
      contract,
      path: join(leaf, 'missing-parent', 'nested', 'test.db'),
    });
    const dbMissingLinked = sqlite({
      contract,
      path: join(link, 'missing-parent', 'nested', 'test.db'),
    });

    try {
      expect(
        await measureMaxConcurrentTransactions(dbMissingDirect, dbMissingLinked, 'serialized'),
      ).toBe(1);
    } finally {
      createSpy.mockRestore();
      await dbMissingDirect.close();
      await dbMissingLinked.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  // Win32 collapses lexical `..` segments before traversing reparse points in OS file APIs,
  // whereas POSIX resolves the symlink before applying `..` when opening the database file.
  it.skipIf(process.platform === 'win32')(
    'resolves symlinks before collapsing .. parent segments for missing files',
    async () => {
      const tempDir = realpathSync.native(
        mkdtempSync(join(tmpdir(), 'prisma-sqlite-symlink-dotdot-missing-')),
      );
      const dir = join(tempDir, 'dir');
      const other = join(tempDir, 'other');
      const leaf = join(other, 'leaf');
      mkdirSync(dir, { recursive: true });
      mkdirSync(leaf, { recursive: true });
      const link = join(dir, 'link');
      symlinkSync(leaf, link, 'dir');

      const dbDirect = sqlite({ contract, path: join(other, 'missing.db') });
      const dbViaLink = sqlite({ contract, path: `${link}/../missing.db` });

      try {
        expect(await measureMaxConcurrentTransactions(dbDirect, dbViaLink, 'serialized')).toBe(1);
      } finally {
        await dbDirect.close();
        await dbViaLink.close();
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'resolves symlinks before collapsing .. parent segments for existing files',
    async () => {
      const tempDir = realpathSync.native(
        mkdtempSync(join(tmpdir(), 'prisma-sqlite-symlink-dotdot-existing-')),
      );
      const dir = join(tempDir, 'dir');
      const other = join(tempDir, 'other');
      const leaf = join(other, 'leaf');
      mkdirSync(dir, { recursive: true });
      mkdirSync(leaf, { recursive: true });
      const link = join(dir, 'link');
      symlinkSync(leaf, link, 'dir');

      const existingDirect = join(other, 'existing.db');
      writeFileSync(existingDirect, '');

      const dbDirect = sqlite({ contract, path: existingDirect });
      const dbViaLink = sqlite({ contract, path: `${link}/../existing.db` });

      try {
        expect(await measureMaxConcurrentTransactions(dbDirect, dbViaLink, 'serialized')).toBe(1);
      } finally {
        await dbDirect.close();
        await dbViaLink.close();
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );

  it('runs nested db.transaction() calls on a file database without deadlocking and keeps subsequent transactions sequential', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-nested-db-tx-'));
    const dbPath = join(tempDir, 'nested.db');
    const db1 = sqlite({ contract, path: dbPath });
    const db2 = sqlite({ contract, path: dbPath });

    try {
      let activeOuter = 0;
      let maxActiveOuter = 0;

      const t1 = db1.transaction(async () => {
        activeOuter += 1;
        maxActiveOuter = Math.max(maxActiveOuter, activeOuter);
        try {
          const sameClient = await db1.transaction(async () => 'same');
          const peerClient = await db2.transaction(async () => 'peer');
          return `${sameClient}:${peerClient}`;
        } finally {
          activeOuter -= 1;
        }
      });
      const t2 = db1.transaction(async () => {
        activeOuter += 1;
        maxActiveOuter = Math.max(maxActiveOuter, activeOuter);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return 'after-1';
        } finally {
          activeOuter -= 1;
        }
      });
      const t3 = db2.transaction(async () => {
        activeOuter += 1;
        maxActiveOuter = Math.max(maxActiveOuter, activeOuter);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return 'after-2';
        } finally {
          activeOuter -= 1;
        }
      });

      await expect(Promise.all([t1, t2, t3])).resolves.toEqual(['same:peer', 'after-1', 'after-2']);
      expect(maxActiveOuter).toBe(1);

      const recovered = await db1.transaction(async () => {
        await expect(
          db1.transaction(async () => {
            throw new Error('nested-failure');
          }),
        ).rejects.toThrow('nested-failure');
        return 'outer-recovered';
      });
      expect(recovered).toBe('outer-recovered');
      await expect(db1.transaction(async () => 'post-recovery')).resolves.toBe('post-recovery');
    } finally {
      await db1.close();
      await db2.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('runs nested db.transaction() calls on :memory: without deadlocking and keeps subsequent transactions sequential', async () => {
    const memDb = sqlite({ contract, path: ':memory:' });

    try {
      let activeMemory = 0;
      let maxActiveMemory = 0;
      const m1 = memDb.transaction(async () => {
        activeMemory += 1;
        maxActiveMemory = Math.max(maxActiveMemory, activeMemory);
        try {
          return await memDb.transaction(async () => 'mem-nested');
        } finally {
          activeMemory -= 1;
        }
      });
      const m2 = memDb.transaction(async () => {
        activeMemory += 1;
        maxActiveMemory = Math.max(maxActiveMemory, activeMemory);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return 'mem-after';
        } finally {
          activeMemory -= 1;
        }
      });

      await expect(Promise.all([m1, m2])).resolves.toEqual(['mem-nested', 'mem-after']);
      expect(maxActiveMemory).toBe(1);
    } finally {
      await memDb.close();
    }
  });

  it('preserves tx.transaction() savepoints inside db.transaction()', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-savepoint-'));
    const db = sqlite({
      contract,
      path: join(tempDir, 'savepoint.db'),
      verifyContractSignature: false,
    });
    try {
      await db.execute(
        db.raw.sql`CREATE TABLE items (id INTEGER PRIMARY KEY)`.affectedCount().build(),
      );

      const nestedInsideSavepoint = await db.transaction(async (tx) => {
        await tx.execute(tx.raw.sql`INSERT INTO items (id) VALUES (1)`.affectedCount().build());
        await tx
          .transaction(async (savepoint) => {
            await savepoint.execute(
              savepoint.raw.sql`INSERT INTO items (id) VALUES (2)`.affectedCount().build(),
            );
            throw new Error('rollback savepoint');
          })
          .catch(() => undefined);
        await tx.execute(tx.raw.sql`INSERT INTO items (id) VALUES (3)`.affectedCount().build());
        return tx.transaction(async () => db.transaction(async () => 'db-inside-savepoint'));
      });
      expect(nestedInsideSavepoint).toBe('db-inside-savepoint');

      const rows = await db
        .query(
          planFromAst<{ id: number }>(
            RawQueryAst.rows(['SELECT id FROM items ORDER BY id'], {
              id: { codecId: 'sqlite/integer@1', nullable: false },
            }),
            db.contract,
          ),
        )
        .toArray();
      expect(rows).toEqual([{ id: 1 }, { id: 3 }]);
    } finally {
      await db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
