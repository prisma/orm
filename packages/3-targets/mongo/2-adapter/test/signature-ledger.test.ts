import type { LedgerEntryRecord } from '@internal/contract/types';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { CliStructuredError } from '@internal/errors/control';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoControlAdapterImpl } from '../src/exports/control';
import { createPrismaCollections } from './prisma-collections-fixture';

const controlAdapter = new MongoControlAdapterImpl();

const APP = 'app';
const EXT = 'cipherstash';

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;
let driver: MongoControlDriver;
const dbName = 'signature_ledger_test';

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = new MongoClient(replSet.getUri());
  await client.connect();
  db = client.db(dbName);
  driver = new MongoControlDriver(db, client);
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  await db.dropDatabase();
  await createPrismaCollections(db);
});

describe('readSignature', () => {
  it('returns null from empty collection', async () => {
    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature).toBeNull();
  });

  it('throws when invariants is present but not a string array (storage corruption)', async () => {
    // Absent is fine (schemaless default); present-but-malformed is a
    // hard error — corruption shouldn't be silently coerced.
    await db.collection<{ _id: string; [key: string]: unknown }>('prisma_signatures').insertOne(
      {
        _id: APP,
        storageHash: 'abc',
        profileHash: 'def',
        updatedAt: new Date(),
        invariants: [1, 2, 3],
      },
      { bypassDocumentValidation: true },
    );

    await expect(controlAdapter.readSignature(driver, APP)).rejects.toSatisfy((err: unknown) => {
      expect(CliStructuredError.is(err)).toBe(true);
      expect((err as CliStructuredError).toEnvelope().code).toBe('CONTRACT.SIGNATURE_ROW_CORRUPT');
      return true;
    });
  });

  it('throws CONTRACT.SIGNATURE_ROW_CORRUPT when invariants is present but not an array (storage corruption)', async () => {
    await db.collection<{ _id: string; [key: string]: unknown }>('prisma_signatures').insertOne(
      {
        _id: APP,
        storageHash: 'abc',
        profileHash: 'def',
        updatedAt: new Date(),
        invariants: 'not-an-array',
      },
      { bypassDocumentValidation: true },
    );

    await expect(controlAdapter.readSignature(driver, APP)).rejects.toSatisfy((err: unknown) => {
      expect((err as CliStructuredError).toEnvelope()).toMatchObject({
        code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
        meta: { spaceId: APP },
      });
      return true;
    });
  });

  it('partitions reads by space — a signature for one space is invisible to another', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'app1',
      profileHash: 'appp1',
    });
    await controlAdapter.initSignature(driver, EXT, {
      storageHash: 'ext1',
      profileHash: 'extp1',
    });

    const appSignature = await controlAdapter.readSignature(driver, APP);
    const extSignature = await controlAdapter.readSignature(driver, EXT);
    const otherSignature = await controlAdapter.readSignature(driver, 'unknown-space');

    expect(appSignature?.storageHash).toBe('app1');
    expect(extSignature?.storageHash).toBe('ext1');
    expect(otherSignature).toBeNull();
  });
});

describe('initSignature', () => {
  it('writes a document keyed by the space id, with the fields every release reads', async () => {
    expect(
      await controlAdapter.initSignature(driver, APP, { storageHash: 'abc', profileHash: 'def' }),
    ).toBe(true);

    const raw = await db
      .collection<{ _id: string; [key: string]: unknown }>('prisma_signatures')
      .findOne({ _id: APP });
    expect(raw).toEqual({
      _id: APP,
      storageHash: 'abc',
      profileHash: 'def',
      invariants: [],
      updatedAt: expect.any(Date),
    });
  });

  it('reports a space whose signature another process wrote first', async () => {
    await controlAdapter.initSignature(driver, APP, { storageHash: 'first', profileHash: 'p' });

    expect(
      await controlAdapter.initSignature(driver, APP, { storageHash: 'second', profileHash: 'p' }),
    ).toBe(false);
    expect((await controlAdapter.readSignature(driver, APP))?.storageHash).toBe('first');
  });

  it('initializes a signature that can be read back', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'abc',
      profileHash: 'def',
    });

    expect(await controlAdapter.readSignature(driver, APP)).toEqual({
      storageHash: 'abc',
      profileHash: 'def',
      updatedAt: expect.any(Date),
      invariants: [],
    });
  });

  it('writes invariants to the signature document', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'abc',
      profileHash: 'def',
      invariants: ['alpha', 'beta'],
    });

    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.invariants).toEqual(['alpha', 'beta']);
  });

  it('co-existing signatures for different spaces do not collide', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'app1',
      profileHash: 'appp1',
    });
    await controlAdapter.initSignature(driver, EXT, {
      storageHash: 'ext1',
      profileHash: 'extp1',
    });

    const docs = await db.collection('prisma_signatures').find({}).sort({ _id: 1 }).toArray();
    expect(docs).toHaveLength(2);
    expect(docs.map((d) => d['_id'])).toEqual([APP, EXT]);
  });
});

describe('deleteSignature', () => {
  it('deletes the signature of a space only while it holds the hash given', async () => {
    await controlAdapter.initSignature(driver, APP, { storageHash: 'app1', profileHash: 'p' });
    await controlAdapter.initSignature(driver, EXT, { storageHash: 'ext1', profileHash: 'p' });

    const stale = await controlAdapter.deleteSignature(driver, EXT, 'other');
    const matched = await controlAdapter.deleteSignature(driver, EXT, 'ext1');
    const absent = await controlAdapter.deleteSignature(driver, EXT, 'ext1');

    expect({
      stale,
      matched,
      absent,
      left: [...(await controlAdapter.readAllSignatures(driver)).keys()],
    }).toEqual({ stale: false, matched: true, absent: false, left: [APP] });
  });

  it('keeps one that holds the record of an unfinished migration', async () => {
    await controlAdapter.initSignature(driver, EXT, { storageHash: 'ext1', profileHash: 'p' });
    await controlAdapter.writeUnfinishedMigration(
      driver,
      EXT,
      { storageHash: 'ext1', recordOwner: null },
      {
        run: 'r',
        migration: { name: '001', from: 'ext1', to: 'ext2' },
        operations: [],
        collections: [],
      },
    );

    expect(await controlAdapter.deleteSignature(driver, EXT, 'ext1')).toBe(false);
    expect([...(await controlAdapter.readAllSignatures(driver)).keys()]).toEqual([EXT]);
  });
});

describe('introspectSchema', () => {
  /** A driver whose user may not read `prisma_signatures`, as the server answers then. */
  const refusing = (code: number, message: string) =>
    new MongoControlDriver(
      new Proxy(db, {
        get: (target, key) => {
          if (key === 'collection') {
            return (name: string) =>
              name === 'prisma_signatures'
                ? {
                    aggregate: () => {
                      throw Object.assign(new Error(message), { code });
                    },
                  }
                : target.collection(name);
          }
          const value: unknown = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
      client,
    );

  it.each([
    [13, 'not authorized on app to execute command'],
    [8000, 'user is not allowed to do action [find] on [app.prisma_signatures]'],
  ])(
    'reads the collections without the right to read the signatures (%s)',
    async (code, message) => {
      await db.createCollection('items');

      const schema = await controlAdapter.introspectSchema(refusing(code, message));

      expect(schema.collectionNames).toEqual(['items']);
      expect(schema.unfinishedMigrations).toBeUndefined();
    },
  );

  it('fails when the read fails for another reason, and so does a read of the signature without the right', async () => {
    await expect(
      controlAdapter.introspectSchema(refusing(8000, 'cluster is paused')),
    ).rejects.toThrow('cluster is paused');
    await expect(
      controlAdapter.readAllSignatures(refusing(13, 'not authorized')),
    ).rejects.toThrow();
  });

  it('says of a damaged record that it is one', async () => {
    const updatedAt = new Date();
    await db.collection<{ _id: string }>('prisma_signatures').insertOne(
      {
        _id: APP,
        ...{ storageHash: 'a', profileHash: 'p', invariants: [], updatedAt },
        ...{ unfinishedMigration: { form: 1, run: 'r', signedAt: updatedAt } },
      },
      { bypassDocumentValidation: true },
    );

    const schema = await controlAdapter.introspectSchema(driver);

    expect(schema.unfinishedMigrations).toEqual([
      { space: APP, damaged: true, finishedOperations: [] },
    ]);
  });
});

describe('updateSignature', () => {
  it('succeeds with correct expected hash (CAS)', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
    });

    const updated = await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'v1' },
      {
        storageHash: 'v2',
        profileHash: 'p2',
      },
    );

    expect(updated).toBe(true);

    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.storageHash).toBe('v2');
    expect(signature?.profileHash).toBe('p2');
  });

  it('fails with wrong expected hash (CAS failure)', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
    });

    const updated = await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'wrong' },
      {
        storageHash: 'v2',
        profileHash: 'p2',
      },
    );

    expect(updated).toBe(false);

    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.storageHash).toBe('v1');
  });

  it('leaves a signature whose profile hash moved when it is given the profile hash it expects', async () => {
    await controlAdapter.initSignature(driver, APP, { storageHash: 'v1', profileHash: 'p2' });

    const updated = await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'v1', profileHash: 'p1' },
      { storageHash: 'v0', profileHash: 'p0' },
    );

    const signature = await controlAdapter.readSignature(driver, APP);
    expect({
      updated,
      storageHash: signature?.storageHash,
      profileHash: signature?.profileHash,
    }).toEqual({ updated: false, storageHash: 'v1', profileHash: 'p2' });
  });

  it('does not cross-update a different space (CAS is per-space)', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
    });
    await controlAdapter.initSignature(driver, EXT, {
      storageHash: 'v1',
      profileHash: 'p1',
    });

    const updated = await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'v1' },
      {
        storageHash: 'v2',
        profileHash: 'p2',
      },
    );

    expect(updated).toBe(true);
    const appSignature = await controlAdapter.readSignature(driver, APP);
    const extSignature = await controlAdapter.readSignature(driver, EXT);
    expect(appSignature?.storageHash).toBe('v2');
    expect(extSignature?.storageHash).toBe('v1');
  });

  it('merges caller-supplied invariants into the existing field server-side', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
      invariants: ['alpha'],
    });

    const updated = await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'v1' },
      {
        storageHash: 'v2',
        profileHash: 'p2',
        invariants: ['beta', 'gamma'],
      },
    );

    expect(updated).toBe(true);
    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.invariants).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('dedupes and sorts the merged set', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
      invariants: ['gamma', 'alpha'],
    });

    await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'v1' },
      {
        storageHash: 'v2',
        profileHash: 'p2',
        invariants: ['delta', 'alpha', 'beta'],
      },
    );

    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.invariants).toEqual(['alpha', 'beta', 'delta', 'gamma']);
  });

  it('leaves existing invariants untouched when the caller omits the field', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
      invariants: ['alpha'],
    });

    await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'v1' },
      {
        storageHash: 'v2',
        profileHash: 'p2',
      },
    );

    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.invariants).toEqual(['alpha']);
  });

  it('treats [] as a no-op merge (does not clobber existing invariants)', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
      invariants: ['alpha', 'beta'],
    });

    await controlAdapter.updateSignature(
      driver,
      APP,
      { storageHash: 'v1' },
      {
        storageHash: 'v2',
        profileHash: 'p2',
        invariants: [],
      },
    );

    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.invariants).toEqual(['alpha', 'beta']);
  });

  it('preserves both writers invariants under interleaved updates (server-side merge)', async () => {
    // Each `findOneAndUpdate` runs its `$setUnion` against the doc's
    // current value, so concurrent updates accumulate atomically.
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'v1',
      profileHash: 'p1',
      invariants: [],
    });

    const [updatedA, updatedB] = await Promise.all([
      controlAdapter.updateSignature(
        driver,
        APP,
        { storageHash: 'v1' },
        {
          storageHash: 'v1',
          profileHash: 'p1',
          invariants: ['alpha'],
        },
      ),
      controlAdapter.updateSignature(
        driver,
        APP,
        { storageHash: 'v1' },
        {
          storageHash: 'v1',
          profileHash: 'p1',
          invariants: ['beta'],
        },
      ),
    ]);

    expect(updatedA).toBe(true);
    expect(updatedB).toBe(true);
    const signature = await controlAdapter.readSignature(driver, APP);
    expect(signature?.invariants).toEqual(['alpha', 'beta']);
  });
});

type ExpectedLedgerEntry = Omit<LedgerEntryRecord, 'appliedAt'>;

function expectReadLedger(
  entries: readonly LedgerEntryRecord[],
  expected: readonly ExpectedLedgerEntry[],
): void {
  expect(entries).toHaveLength(expected.length);
  for (const entry of entries) {
    expect(entry.appliedAt).toBeInstanceOf(Date);
  }
  expect(entries.map(({ appliedAt: _appliedAt, ...rest }) => rest)).toEqual(expected);
}

describe('readLedger', { timeout: timeouts.databaseOperation }, () => {
  it('writes the same migration again when the ledger has reached its starting point again since', async () => {
    const write = (from: string, to: string, startedFrom: string | null) =>
      controlAdapter.writeLedgerEntries(driver, APP, startedFrom, [
        {
          from,
          to,
          migrationName: `${from}-${to}`,
          migrationHash: `${from}-${to}`,
          operations: [],
        },
      ]);
    await write('empty', 'a', null);
    await write('a', 'b', 'a');
    await write('a', 'b', 'a');
    await write('b', 'a', 'b');
    await write('a', 'b', 'a');

    expect(
      (await controlAdapter.readLedger(driver, APP)).map(({ migrationName }) => migrationName),
    ).toEqual(['empty-a', 'a-b', 'b-a', 'a-b']);
  });

  it('records a self-edge once when its run is retried after the signature write failed', async () => {
    const selfEdge = {
      from: 'a',
      to: 'a',
      migrationName: 'a-a',
      migrationHash: 'a-a',
      operations: [],
    };
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: 'empty',
        to: 'a',
        migrationName: 'empty-a',
        migrationHash: 'empty-a',
        operations: [],
      },
    ]);
    await controlAdapter.writeLedgerEntries(driver, APP, 'a', [selfEdge]);
    await controlAdapter.writeLedgerEntries(driver, APP, 'a', [selfEdge]);

    expect(
      (await controlAdapter.readLedger(driver, APP)).map(({ migrationName }) => migrationName),
    ).toEqual(['empty-a', 'a-a']);
  });

  it('writes the same migration from the same starting point once', async () => {
    const entry = {
      from: 'empty',
      to: 'dest',
      migrationName: '001_a',
      migrationHash: 'mig-a',
      operations: [],
    };
    await controlAdapter.writeLedgerEntries(driver, APP, null, [entry]);
    await controlAdapter.writeLedgerEntries(driver, APP, null, [entry]);
    await controlAdapter.writeLedgerEntries(driver, EXT, null, [entry]);

    expect({
      app: (await controlAdapter.readLedger(driver, APP)).length,
      ext: (await controlAdapter.readLedger(driver, EXT)).length,
    }).toEqual({ app: 1, ext: 1 });
  });

  it('returns an empty array when no ledger entries exist for the space', async () => {
    expect(await controlAdapter.readLedger(driver, APP)).toEqual([]);
  });

  it('returns entries in insertion order with cross-target LedgerEntryRecord shape', async () => {
    const hashA = 'ledger-mid-a';
    const hashB = 'ledger-mid-b';
    const destHash = 'ledger-dest';
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: 'empty',
        to: hashA,
        migrationName: '001_a',
        migrationHash: 'mig-a',
        operations: [{ id: 'edge.a' }],
      },
    ]);
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: hashA,
        to: hashB,
        migrationName: '002_b',
        migrationHash: 'mig-b',
        operations: [{ id: 'edge.b1' }, { id: 'edge.b2' }],
      },
    ]);
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: hashB,
        to: destHash,
        migrationName: '003_c',
        migrationHash: 'mig-c',
        operations: [{ id: 'edge.c' }],
      },
    ]);

    const ledger = await controlAdapter.readLedger(driver, APP);
    expectReadLedger(ledger, [
      {
        space: APP,
        migrationName: '001_a',
        migrationHash: 'mig-a',
        from: null,
        to: hashA,
        operationCount: 1,
      },
      {
        space: APP,
        migrationName: '002_b',
        migrationHash: 'mig-b',
        from: hashA,
        to: hashB,
        operationCount: 2,
      },
      {
        space: APP,
        migrationName: '003_c',
        migrationHash: 'mig-c',
        from: hashB,
        to: destHash,
        operationCount: 1,
      },
    ]);
  });

  it('skips legacy ledger docs missing migrationName or migrationHash', async () => {
    await db.collection('prisma_ledger').insertOne(
      {
        space: APP,
        from: 'v1',
        to: 'v2',
        appliedAt: new Date('2024-01-01T00:00:00.000Z'),
        operations: [],
      },
      { bypassDocumentValidation: true },
    );
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: 'v1',
        to: 'v2',
        migrationName: '001_ok',
        migrationHash: 'ok',
        operations: [{ id: 'op.one' }],
      },
    ]);

    const ledger = await controlAdapter.readLedger(driver, APP);
    expectReadLedger(ledger, [
      {
        space: APP,
        migrationName: '001_ok',
        migrationHash: 'ok',
        from: 'v1',
        to: 'v2',
        operationCount: 1,
      },
    ]);
  });

  it('maps synth empty-string from to null', async () => {
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: '',
        to: 'v1',
        migrationName: '',
        migrationHash: 'v1',
        operations: [],
      },
    ]);

    const ledger = await controlAdapter.readLedger(driver, APP);
    expectReadLedger(ledger, [
      {
        space: APP,
        migrationName: '',
        migrationHash: 'v1',
        from: null,
        to: 'v1',
        operationCount: 0,
      },
    ]);
  });

  it('returns rows for every space when space is omitted', async () => {
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: 'empty',
        to: 'app-dest',
        migrationName: '001_app',
        migrationHash: 'mig-app',
        operations: [{ id: 'app.op' }],
      },
    ]);
    await controlAdapter.writeLedgerEntries(driver, EXT, null, [
      {
        from: 'empty',
        to: 'ext-dest',
        migrationName: '001_ext',
        migrationHash: 'mig-ext',
        operations: [{ id: 'ext.op' }],
      },
    ]);

    const all = await controlAdapter.readLedger(driver);
    expectReadLedger(all, [
      {
        space: APP,
        migrationName: '001_app',
        migrationHash: 'mig-app',
        from: null,
        to: 'app-dest',
        operationCount: 1,
      },
      {
        space: EXT,
        migrationName: '001_ext',
        migrationHash: 'mig-ext',
        from: null,
        to: 'ext-dest',
        operationCount: 1,
      },
    ]);
    expect(await controlAdapter.readLedger(driver, APP)).toHaveLength(1);
  });
});

describe('writeLedgerEntries', { timeout: timeouts.databaseOperation }, () => {
  it('writes a ledger entry that exists in collection, tagged with space', async () => {
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: 'v1',
        to: 'v2',
        migrationName: '001_init',
        migrationHash: 'mig-1',
        operations: [{ id: 'op.one' }],
      },
    ]);

    const entries = await db.collection('prisma_ledger').find({}).toArray();
    expect(entries).toEqual([
      {
        _id: expect.any(ObjectId),
        space: APP,
        from: 'v1',
        to: 'v2',
        migrationName: '001_init',
        migrationHash: 'mig-1',
        operations: [{ id: 'op.one' }],
        appliedAt: expect.any(Date),
      },
    ]);
  });

  it('appends multiple ledger entries (append-only)', async () => {
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: 'v1',
        to: 'v2',
        migrationName: '001_a',
        migrationHash: 'a',
        operations: [{ id: 'a' }],
      },
    ]);
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: 'v2',
        to: 'v3',
        migrationName: '002_b',
        migrationHash: 'b',
        operations: [{ id: 'b' }],
      },
    ]);

    const entries = await db
      .collection('prisma_ledger')
      .find({})
      .sort({ appliedAt: 1, _id: 1 })
      .toArray();
    expect(entries.map((entry) => entry['migrationName'])).toEqual(['001_a', '002_b']);
  });

  it('records the same migration in two spaces as two entries', async () => {
    await controlAdapter.writeLedgerEntries(driver, APP, null, [
      {
        from: '',
        to: 'v1',
        migrationName: '',
        migrationHash: 'v1',
        operations: [],
      },
    ]);
    await controlAdapter.writeLedgerEntries(driver, EXT, null, [
      {
        from: '',
        to: 'v1',
        migrationName: '',
        migrationHash: 'v1',
        operations: [],
      },
    ]);

    const entries = await db.collection('prisma_ledger').find({}).sort({ space: 1 }).toArray();
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e['space'])).toEqual([APP, EXT]);
  });
});

describe('readAllSignatures', () => {
  it('returns an empty map when no signature docs exist', async () => {
    const signatures = await controlAdapter.readAllSignatures(driver);
    expect(signatures.size).toBe(0);
  });

  it('returns one entry per space, keyed by space id', async () => {
    await controlAdapter.initSignature(driver, APP, {
      storageHash: 'app1',
      profileHash: 'p1',
    });
    await controlAdapter.initSignature(driver, EXT, {
      storageHash: 'ext1',
      profileHash: 'p2',
    });

    const signatures = await controlAdapter.readAllSignatures(driver);
    expect(signatures.size).toBe(2);
    expect(signatures.get(APP)?.storageHash).toBe('app1');
    expect(signatures.get(EXT)?.storageHash).toBe('ext1');
  });
});
