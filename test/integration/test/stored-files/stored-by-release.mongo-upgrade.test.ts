/**
 * A MongoDB project and database that 8.0.1 made take the upgrade: one validator update for each collection with a number field, every document as before, and Prisma's own collections as 8.0.1 left them. Once through a migration, with the saved contract, and once through `db update` after the saved contract is gone.
 */

import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { BSON, type Db, type Document, Double, Long, MongoClient } from 'mongodb';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { runOnEngine } from '../utils/cli-test-helpers';
import { restoredMongo, type TestDatabase } from './restored-database';
import { fixtureAppDir, samplesDir } from './stored-samples';

const SAMPLE = join(samplesDir, '8.0.1/mongo');
const PRISMA_COLLECTIONS = ['prisma_config', 'prisma_ledger', 'prisma_signatures'];
const ofPrisma = { $or: [{ space: '_prisma' }, { _id: '_prisma' }] } as Document;

async function contentOf(db: Db, filterOf: (name: string) => Document | undefined) {
  const found: Record<string, unknown> = {};
  const collections = await db.listCollections().toArray();
  for (const info of collections.sort((a, b) => a.name.localeCompare(b.name))) {
    const filter = filterOf(info.name);
    if (filter === undefined) continue;
    const documents = await db
      .collection(info.name)
      .find(filter, { sort: { _id: 1 }, promoteValues: false })
      .toArray();
    found[info.name] = {
      documents: BSON.EJSON.serialize(documents, { relaxed: false }),
      options: 'options' in info && filter === ofPrisma ? info.options : undefined,
    };
  }
  return found;
}

const applicationDocuments = (db: Db) =>
  contentOf(db, (name) => (PRISMA_COLLECTIONS.includes(name) ? undefined : {}));
const prismaRecords = (db: Db) =>
  contentOf(db, (name) => (PRISMA_COLLECTIONS.includes(name) ? ofPrisma : undefined));

describe('a MongoDB database that 8.0.1 made', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let testDir: string | undefined;
  let database: TestDatabase | undefined;
  let client: MongoClient | undefined;

  afterEach(async () => {
    await client?.close();
    await database?.close();
    if (testDir !== undefined) rmSync(testDir, { recursive: true, force: true });
  }, timeouts.spinUpMongoMemoryServer);

  it.each([
    { saved: true, title: 'with the saved contract, through a migration' },
    { saved: false, title: 'without the saved contract, through db update' },
  ])('takes the wider number validators and loses nothing, $title', async ({ saved }) => {
    const dir = mkdtempSync(join(fixtureAppDir, 'test-mongo-upgrade-'));
    testDir = dir;
    cpSync(SAMPLE, dir, { recursive: true });
    const project = { testDir: dir, configPath: join(dir, 'prisma.config.ts') };
    const succeeds = async (...command: readonly string[]) => {
      const result = await runOnEngine(project, [...command, '--json']);
      expect(result.exitCode, `${command.join(' ')}: ${result.stdout}${result.stderr}`).toBe(0);
      return result.presented?.data;
    };
    database = await restoredMongo(readFileSync(join(SAMPLE, 'database.json'), 'utf8'));
    client = await new MongoClient(database.url).connect();
    const db = client.db();
    const { url } = database;
    const onDatabase = (...command: readonly string[]) => succeeds(...command, '--db', url);
    if (!saved) {
      // The policy saved in `prisma_config` forbids `db update`, and a database without one allows it.
      await db.collection('prisma_config').deleteMany({});
      rmSync(join(dir, 'migrations'), { recursive: true });
    }
    const documents = await applicationDocuments(db);
    const records = await prismaRecords(db);
    expect(Object.keys(records)).toEqual(PRISMA_COLLECTIONS);

    await succeeds('contract', 'emit');
    const validatorUpdates = ['products', 'users'].map((name) =>
      expect.objectContaining({
        label: expect.stringMatching(`^Update validator on ${name}\\b`),
      }),
    );
    if (saved) {
      expect(await succeeds('migration', 'plan', '--name', 'numbers')).toMatchObject({
        operations: validatorUpdates,
      });
      await onDatabase('db', 'migrate');
    } else {
      expect(await onDatabase('db', 'update', '--no-interactive')).toMatchObject({
        operations: validatorUpdates,
      });
    }

    expect(await applicationDocuments(db)).toEqual(documents);
    expect(await prismaRecords(db)).toEqual(records);
    expect(await onDatabase('db', 'verify')).toMatchObject({ outcome: 'match' });

    const { rows, readRows } = await import(join(dir, 'application.ts'));
    const silent = { info: () => {}, warn: () => {}, error: () => {} };
    expect(await readRows(url, silent)).toEqual(rows);
    await db
      .collection('users')
      .updateOne(
        { email: 'grace@example.com' },
        { $set: { age: new Double(46), visits: 7, scores: [Long.fromNumber(2), null, 4] } },
      );
    const [, grace] = (await readRows(url, silent)).users;
    expect(grace).toMatchObject({ age: 46, visits: 7n, scores: [2, null, 4] });
  });
});
