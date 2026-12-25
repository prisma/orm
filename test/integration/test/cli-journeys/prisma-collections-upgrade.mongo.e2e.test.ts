/**
 * Prisma's own collections on MongoDB, through the commands.
 *
 * A database a release candidate of Prisma 8 set up keeps Prisma's records in one collection, `_prisma_migrations`. Every command that changes a database moves them into `prisma_signatures`, `prisma_config` and `prisma_ledger` before it reads anything; a command that only reads says an earlier release wrote them and changes nothing. The release candidate's database is made by applying the first migration with this release and then putting its records back as a release candidate keeps them.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PRISMA_CONTRACT_SPACE_ID } from '@prisma/orm-framework/components/control';
import { mongoTargetDescriptor } from '@prisma/orm-target-mongo/target/control';
import { timeouts } from '@repo/test-utils';
import { type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationLog,
  runMigrationPlan,
  runMigrationStatus,
} from '../utils/journey-test-helpers';

const FIXTURES_DIR = join(fixtureAppDir, 'fixtures/mongo-cli-journeys');
const PRISMA_COLLECTIONS_HEAD = mongoTargetDescriptor.contractSpace!.headRef.hash;
const BROUGHT_UP_TO_DATE =
  'The records Prisma keeps for itself in this database were brought up to date.';
const PRISMA_COLLECTIONS = ['prisma_config', 'prisma_ledger', 'prisma_signatures'];

const MIGRATE_ONLY = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-with-consent',
    accessWidening: 'access-widening-with-consent',
  },
};

function withDatabase(baseUri: string, dbName: string): string {
  const url = new URL(baseUri);
  url.pathname = `/${dbName}`;
  return url.toString();
}

function setupProject(connectionString: string): JourneyContext {
  const testDir = join(
    fixtureAppDir,
    `test-mongo-prisma-collections-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const outputDir = join(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(join(testDir, 'migrations'), { recursive: true });
  writeFileSync(
    join(testDir, 'package.json'),
    JSON.stringify({ name: 'mongo-prisma-collections-journey', private: true, type: 'module' }),
    'utf-8',
  );
  const config = readFileSync(join(FIXTURES_DIR, 'prisma.config.with-db.ts'), 'utf-8').replace(
    /\{\{DB_URL\}\}/g,
    () => connectionString,
  );
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(configPath, config, 'utf-8');
  return { testDir, configPath, outputDir };
}

async function emitContract(ctx: JourneyContext, fixture: string): Promise<void> {
  copyFileSync(join(FIXTURES_DIR, fixture), join(ctx.testDir, 'contract.ts'));
  const emitted = await runContractEmit(ctx);
  expect(emitted.exitCode, `emit: ${emitted.stderr}`).toBe(0);
}

/** Puts the application's signature, with migrate-only policies, and its ledger entries back into `_prisma_migrations`, as a release candidate keeps them, and drops Prisma's collections. */
async function asReleaseCandidateLeftIt(db: Db): Promise<void> {
  const app = await db
    .collection<{
      _id: string;
      storageHash: string;
      profileHash: string;
      updatedAt: Date;
      invariants: readonly string[];
    }>('prisma_signatures')
    .findOne({ _id: 'app' });
  const ledger = await db
    .collection('prisma_ledger')
    .find({ space: { $ne: PRISMA_CONTRACT_SPACE_ID } })
    .toArray();
  for (const name of PRISMA_COLLECTIONS) await db.dropCollection(name);
  await db.collection('_prisma_migrations').insertMany([
    {
      _id: 'app',
      space: 'app',
      storageHash: app?.storageHash,
      profileHash: app?.profileHash,
      contractJson: null,
      canonicalVersion: null,
      updatedAt: app?.updatedAt,
      appTag: null,
      meta: { policies: MIGRATE_ONLY },
      invariants: app?.invariants,
    },
    ...ledger.map((entry) => ({
      ...entry,
      type: 'ledger',
      edgeId: `${entry['from']}->${entry['to']}`,
    })),
  ] as Document[]);
}

async function prismaCollections(db: Db): Promise<readonly string[]> {
  return (await db.listCollections({}, { nameOnly: true }).toArray())
    .map(({ name }) => name)
    .filter((name) => name.includes('prisma'))
    .sort();
}

describe("Journeys (MongoDB): Prisma's own collections on a database a release candidate set up", {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const created = new Set<string>();

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  afterEach(async () => {
    for (const dir of created) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    created.clear();
  });

  afterAll(async () => {
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  async function releaseCandidateProject(dbName: string) {
    const db = client.db(dbName);
    const ctx = setupProject(withDatabase(replSet.getUri(), dbName));
    created.add(ctx.testDir);
    await emitContract(ctx, 'contract-base.ts');
    const initial = await runMigrationPlan(ctx, ['--name', 'initial']);
    expect(initial.exitCode, `plan initial: ${initial.stderr}`).toBe(0);
    const applied = await runMigrate(ctx);
    expect(applied.exitCode, `migrate initial: ${applied.stderr}`).toBe(0);
    await asReleaseCandidateLeftIt(db);
    return { db, ctx, first: latestMigrationDirName(ctx) };
  }

  it('commands that only read say the records are not up to date and change nothing', async () => {
    const { db, ctx } = await releaseCandidateProject('mongo_prisma_collections_reads');

    const runs = {
      verify: await runDbVerify(ctx, ['--json']),
      status: await runMigrationStatus(ctx, ['--json']),
      log: await runMigrationLog(ctx, ['--json']),
    };

    for (const [name, run] of Object.entries(runs)) {
      expect(engineError(run), name).toMatchObject({
        code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
        why: expect.stringContaining('_prisma_migrations'),
        meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
      });
    }
    expect(await prismaCollections(db)).toEqual(['_prisma_migrations']);
  });

  it('db update moves the policies into prisma_config and is refused by them', async () => {
    const { db, ctx } = await releaseCandidateProject('mongo_prisma_collections_update');
    await emitContract(ctx, 'contract-additive.ts');

    const update = await runDbUpdate(ctx, ['--json']);

    expect(update.exitCode, 'db update').not.toBe(0);
    expect(engineError(update)).toMatchObject({ code: 'MIGRATION.CHANGE_POLICY_FORBIDS' });
    expect({
      collections: await prismaCollections(db),
      config: await db.collection('prisma_config').find({}).toArray(),
    }).toEqual({ collections: PRISMA_COLLECTIONS, config: [{ _id: 1, policies: MIGRATE_ONLY }] });
  });

  it('db migrate moves every record, applies the pending migration from where the database is, and changes nothing on a second run', async () => {
    const { db, ctx, first } = await releaseCandidateProject('mongo_prisma_collections_migrate');
    await emitContract(ctx, 'contract-additive.ts');
    const planned = await runMigrationPlan(ctx, ['--name', 'add-name-index', '--from', first]);
    expect(planned.exitCode, `plan second: ${planned.stderr}`).toBe(0);
    const second = latestMigrationDirName(ctx);

    const migrate = await runMigrate(ctx);
    expect(migrate.exitCode, `db migrate: ${migrate.stderr}`).toBe(0);
    expect(migrate.stderr).toContain(BROUGHT_UP_TO_DATE);

    const state = async () => ({
      collections: await prismaCollections(db),
      config: await db.collection('prisma_config').find({}).toArray(),
      signatures: (
        await db.collection('prisma_signatures').find({}).sort({ _id: 1 }).toArray()
      ).map(({ _id, storageHash }) => ({ _id, storageHash })),
      ledger: (
        await db.collection('prisma_ledger').find({}).sort({ appliedAt: 1, _id: 1 }).toArray()
      ).map(({ space, migrationName }) => ({ space, migrationName })),
    });
    const expected = {
      collections: PRISMA_COLLECTIONS,
      config: [{ _id: 1, policies: MIGRATE_ONLY }],
      signatures: [
        { _id: PRISMA_CONTRACT_SPACE_ID, storageHash: PRISMA_COLLECTIONS_HEAD },
        { _id: 'app', storageHash: expect.any(String) },
      ],
      ledger: [
        { space: 'app', migrationName: first },
        ...mongoTargetDescriptor.contractSpace!.migrations.map(({ dirName }) => ({
          space: PRISMA_CONTRACT_SPACE_ID,
          migrationName: dirName,
        })),
        { space: 'app', migrationName: second },
      ],
    };
    expect(await state()).toEqual(expected);

    const again = await runMigrate(ctx);
    expect(again.exitCode, `second db migrate: ${again.stderr}`).toBe(0);
    expect(again.stderr).not.toContain(BROUGHT_UP_TO_DATE);
    expect(await state()).toEqual(expected);

    const verify = await runDbVerify(ctx);
    expect(verify.exitCode, `db verify: ${verify.stderr}`).toBe(0);
  });
});
