/**
 * The commands on a real MongoDB 6.0 server, which is older than the oldest version Prisma supports.
 *
 * No command can sign a database there, so a signed one is made on the supported server the other tests run, as an earlier release could have made it on 6.0, and copied across.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir } from './utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runDbInit,
  runDbSchema,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from './utils/journey-test-helpers';

const UNSUPPORTED_VERSION = '6.0.27';
const REFUSAL = `This release of Prisma requires MongoDB 7.0 or later. This database runs MongoDB ${UNSUPPORTED_VERSION}. Upgrade the database to MongoDB 7.0 or later.`;
const FIXTURES_DIR = join(fixtureAppDir, 'fixtures/mongo-cli-journeys');
const created = new Set<string>();

function connectTo(ctx: JourneyContext, server: MongoMemoryReplSet, dbName: string): void {
  const url = new URL(server.getUri());
  url.pathname = `/${dbName}`;
  const template = readFileSync(join(FIXTURES_DIR, 'prisma.config.with-db.ts'), 'utf-8');
  writeFileSync(
    ctx.configPath,
    template.replaceAll('{{DB_URL}}', () => url.toString()),
    'utf-8',
  );
}

function setupProject(): JourneyContext {
  const testDir = join(
    fixtureAppDir,
    `test-unsupported-mongo-server-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  created.add(testDir);
  const outputDir = join(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(join(testDir, 'migrations'), { recursive: true });
  writeFileSync(
    join(testDir, 'package.json'),
    JSON.stringify({ name: 'unsupported-mongo-server', private: true, type: 'module' }),
    'utf-8',
  );
  return { testDir, configPath: join(testDir, 'prisma.config.ts'), outputDir };
}

async function emitContract(ctx: JourneyContext, fixture: string): Promise<void> {
  copyFileSync(join(FIXTURES_DIR, fixture), join(ctx.testDir, 'contract.ts'));
  expectSuccess(await runContractEmit(ctx));
}

function expectSuccess(run: EngineCommandResult): void {
  expect(run.exitCode, run.stderr).toBe(0);
}

function expectRunRefused(run: EngineCommandResult): void {
  expect(run.exitCode, run.stderr).not.toBe(0);
  const error = engineError(run);
  expect(error?.code).toBe('MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED');
  expect(`${error?.summary} ${error?.why}`).toContain(REFUSAL);
}

function codesOf(run: EngineCommandResult): readonly string[] {
  return (run.presented?.diagnostics ?? run.envelope?.diagnostics ?? []).map(({ code }) => code);
}

function expectVerificationRefused(run: EngineCommandResult): void {
  expect(run.exitCode, run.stderr).not.toBe(0);
  const diagnostics = run.presented?.diagnostics ?? run.envelope?.diagnostics ?? [];
  expect(diagnostics.map(({ code, summary }) => ({ code, summary }))).toEqual([
    { code: 'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED', summary: REFUSAL },
  ]);
}

async function contentOf(db: Db) {
  const collections = await db.listCollections({}, { nameOnly: false }).toArray();
  return Promise.all(
    collections
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(async ({ name, options }) => ({
        name,
        options,
        indexes: await db.collection(name).listIndexes().toArray(),
        documents: await db.collection<Document>(name).find().sort({ _id: 1 }).toArray(),
      })),
  );
}

async function copyDatabase(from: Db, to: Db): Promise<void> {
  await to.dropDatabase();
  for (const { name, options, indexes, documents } of await contentOf(from)) {
    const collection = await to.createCollection<Document>(name, options);
    for (const { key, v: _version, ...index } of indexes) {
      if (index['name'] !== '_id_') await collection.createIndex(key, index);
    }
    if (documents.length > 0) await collection.insertMany(documents);
  }
}

describe(`commands on MongoDB ${UNSUPPORTED_VERSION}`, {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let supported: MongoMemoryReplSet;
  let unsupported: MongoMemoryReplSet;
  let supportedClient: MongoClient;
  let unsupportedClient: MongoClient;

  beforeAll(async () => {
    const options = {
      instanceOpts: [{ launchTimeout: timeouts.spinUpMongoMemoryServer }],
      replSet: { count: 1, storageEngine: 'wiredTiger' as const },
    };
    supported = await MongoMemoryReplSet.create(options);
    unsupported = await MongoMemoryReplSet.create({
      ...options,
      binary: { version: UNSUPPORTED_VERSION },
    });
    supportedClient = await new MongoClient(supported.getUri()).connect();
    unsupportedClient = await new MongoClient(unsupported.getUri()).connect();
  }, timeouts.spinUpMongoMemoryServer * 2);

  afterEach(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true });
    created.clear();
  });

  afterAll(async () => {
    await supportedClient?.close();
    await unsupportedClient?.close();
    await supported?.stop();
    await unsupported?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  async function emptyDatabase(dbName: string) {
    const ctx = setupProject();
    connectTo(ctx, unsupported, dbName);
    await emitContract(ctx, 'contract-base.ts');
    return { ctx, db: unsupportedClient.db(dbName) };
  }

  async function migratedDatabase(dbName: string) {
    const ctx = setupProject();
    await supportedClient.db(dbName).dropDatabase();
    connectTo(ctx, supported, dbName);
    await emitContract(ctx, 'contract-base.ts');
    expectSuccess(await runMigrationPlan(ctx, ['--name', 'initial']));
    expectSuccess(await runMigrate(ctx));
    const db = unsupportedClient.db(dbName);
    await copyDatabase(supportedClient.db(dbName), db);
    connectTo(ctx, unsupported, dbName);
    return { ctx, db };
  }

  it('runs on the server it names', async () => {
    const { version } = await unsupportedClient.db('admin').command({ buildInfo: 1 });

    expect(version).toBe(UNSUPPORTED_VERSION);
  });

  it('db init and db sign refuse an empty database and leave it empty', async () => {
    const { ctx, db } = await emptyDatabase('unsupported_empty');

    expectRunRefused(await runDbInit(ctx, ['--json']));
    expectRunRefused(await runDbSign(ctx, ['--json']));

    expect(await contentOf(db)).toEqual([]);
  });

  it('db init, db update, db sign and db verify refuse a database that is up to date', async () => {
    const { ctx, db } = await migratedDatabase('unsupported_up_to_date');
    const before = await contentOf(db);

    expectRunRefused(await runDbInit(ctx, ['--json']));
    expectRunRefused(await runDbUpdate(ctx, ['--json']));
    expectVerificationRefused(await runDbSign(ctx, ['--json']));
    expectVerificationRefused(await runDbVerify(ctx, ['--json']));
    expectVerificationRefused(await runDbVerify(ctx, ['--schema-only', '--json']));

    expect(await contentOf(db)).toEqual(before);
  });

  it('db migrate succeeds with nothing pending, and is refused once a migration is', async () => {
    const { ctx, db } = await migratedDatabase('unsupported_migrate');
    const before = await contentOf(db);
    const initial = latestMigrationDirName(ctx);

    expectSuccess(await runMigrate(ctx, ['--json']));

    await emitContract(ctx, 'contract-additive.ts');
    expectSuccess(await runMigrationPlan(ctx, ['--name', 'second', '--from', initial]));
    expectSuccess(await runMigrate(ctx, ['--dry-run', '--json']));
    expectRunRefused(await runMigrate(ctx, ['--json']));
    expect(codesOf(await runDbVerify(ctx, ['--json']))).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);
    expect(codesOf(await runDbVerify(ctx, ['--schema-only', '--json']))).toEqual([
      'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED',
    ]);

    expect(await contentOf(db)).toEqual(before);
  });

  it('commands that only read are not refused', async () => {
    const { ctx, db } = await migratedDatabase('unsupported_reads');
    const before = await contentOf(db);

    expectSuccess(await runDbSchema(ctx, ['--json']));
    expectSuccess(await runDbVerify(ctx, ['--signature-only', '--json']));
    expectSuccess(await runDbInit(ctx, ['--dry-run', '--json']));
    expectSuccess(await runDbUpdate(ctx, ['--dry-run', '--json']));

    expect(await contentOf(db)).toEqual(before);
  });

  it('names the setting to raise when a server upgraded from 6.0 refuses a compound wildcard index', async () => {
    const admin = supportedClient.db('admin');
    const setCompatibility = (setFeatureCompatibilityVersion: string) =>
      admin.command({ setFeatureCompatibilityVersion, confirm: true });
    const ctx = setupProject();
    connectTo(ctx, supported, 'compound_wildcard');
    await supportedClient.db('compound_wildcard').dropDatabase();
    await emitContract(ctx, 'contract-compound-wildcard-index.ts');

    await setCompatibility('6.0');
    try {
      const refused = engineError(await runDbInit(ctx, ['--json']));
      expect(refused?.code).toBe('MIGRATION.EXECUTION_FAILED');
      expect(`${refused?.summary} ${refused?.why}`).toMatch(
        /wildcard indexes do not allow compounding.*setFeatureCompatibilityVersion: "7\.0"/s,
      );
    } finally {
      await setCompatibility('7.0');
    }

    expectSuccess(await runDbInit(ctx, ['--json']));
  });
});
