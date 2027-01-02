/**
 * `db init` on a MongoDB database that has collections and indexes no contract declares: it only adds, so it leaves them as they are.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  parseJsonOutput,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runDbVerify,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const USER = `// use prisma-8

model User {
  id    ObjectId @id @map("_id")
  email String
  name  String

  @@index([email])
  @@map("users")
}
`;

function expectSuccess(run: EngineCommandResult, what: string): void {
  expect(run.exitCode, `${what}: ${run.stdout}\n${run.stderr}`).toBe(0);
}

describe('Journey: db init on a MongoDB database with undeclared objects', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let databases = 0;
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
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    created.clear();
  });

  afterAll(async () => {
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  /** A project whose database already has a collection of someone else's, with a document and an index. */
  async function setup() {
    databases += 1;
    const dbName = `undeclared_objects_${databases}`;
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(fixtureAppDir, `test-mongo-undeclared-${Date.now()}-${databases}`);
    created.add(testDir);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    writeProjectManifest(testDir);
    writeFileSync(join(testDir, 'contract.prisma'), USER, 'utf-8');
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir,
    };
    const db = client.db(dbName);
    await db.collection('reports').insertOne({ title: 'left by another program' });
    await db.collection('reports').createIndex({ title: 1 });
    expectSuccess(await runContractEmit(ctx), 'contract emit');
    const reports = async () => ({
      documents: await db.collection('reports').find().toArray(),
      indexes: await db.collection('reports').indexes(),
    });
    return { ctx, db, reports };
  }

  const indexNames = async (indexes: Promise<readonly { readonly name?: string }[]>) =>
    (await indexes).map(({ name }) => name);

  it('creates what the contract declares and leaves an undeclared collection', async () => {
    const { ctx, db, reports } = await setup();
    const before = await reports();

    const dryRun = await runDbInit(ctx, ['--no-interactive', '--dry-run', '--json']);
    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expectSuccess(dryRun, 'db init --dry-run');
    expectSuccess(init, 'db init');
    const labels = [
      { label: 'Create collection users' },
      { label: 'Create index email_1 on users (email:1)' },
    ];
    expect(parseJsonOutput(dryRun)).toMatchObject({ operations: labels });
    expect(parseJsonOutput(init)).toMatchObject({ operations: labels });
    expect(await reports()).toEqual(before);
    expect(await indexNames(db.collection('users').indexes())).toEqual(['_id_', 'email_1']);
    expectSuccess(await runDbVerify(ctx, ['--json']), 'db verify');
  });

  it('leaves an index made by hand on a declared collection', async () => {
    const { ctx, db } = await setup();
    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'first db init');
    await db.collection('users').createIndex({ name: 1 }, { name: 'by_hand' });

    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expectSuccess(init, 'second db init');
    expect(parseJsonOutput(init)).toMatchObject({ operations: [] });
    expect(await indexNames(db.collection('users').indexes())).toEqual([
      '_id_',
      'email_1',
      'by_hand',
    ]);
  });

  it.each([
    { what: 'unique', options: { unique: true } },
    { what: 'sparse', options: { sparse: true } },
    { what: 'partial', options: { partialFilterExpression: { email: { $gt: '' } } } },
    { what: 'with a collation', options: { collation: { locale: 'en' } } },
  ])(
    'creates a declared index beside one made by hand on the same keys that is $what',
    async ({ options }) => {
      const { ctx, db } = await setup();
      expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'first db init');
      await db.collection('users').dropIndex('email_1');
      await db.collection('users').createIndex({ email: 1 }, { name: 'by_hand', ...options });

      expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'second db init');
      expect(await indexNames(db.collection('users').indexes())).toEqual([
        '_id_',
        'by_hand',
        'email_1',
      ]);
      expectSuccess(await runDbVerify(ctx, ['--json']), 'db verify');
    },
  );

  it('leaves change stream images switched on by hand', async () => {
    const { ctx, db } = await setup();
    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'first db init');
    await db.command({ collMod: 'users', changeStreamPreAndPostImages: { enabled: true } });

    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'second db init');
    expect(await db.listCollections({ name: 'users' }).toArray()).toMatchObject([
      { options: { changeStreamPreAndPostImages: { enabled: true } } },
    ]);
    expectSuccess(await runDbVerify(ctx, ['--json']), 'db verify');
  });

  it('db update says in its plan that it switches change stream images off, and how to keep them', async () => {
    const { ctx, db } = await setup();
    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'db init');
    await db.command({ collMod: 'users', changeStreamPreAndPostImages: { enabled: true } });

    const human = await runDbUpdate(ctx, ['--no-interactive', '--dry-run']);
    const json = await runDbUpdate(ctx, ['--no-interactive', '--dry-run', '--json']);

    expectSuccess(human, 'db update --dry-run');
    expect(human.stderr).toContain('Switch off change stream images on users');
    expect(human.stderr).toContain('MIGRATION.CHANGE_STREAM_IMAGES_SWITCHED_OFF');
    expect(human.stderr).toContain('changeStreamPreAndPostImages: { enabled: true }');
    expect(JSON.parse(json.stdout)).toMatchObject({
      result: {
        operations: expect.arrayContaining([
          expect.objectContaining({
            id: 'options.users.update',
            label: 'Switch off change stream images on users',
          }),
        ]),
      },
      diagnostics: [{ code: 'MIGRATION.CHANGE_STREAM_IMAGES_SWITCHED_OFF', severity: 'warn' }],
    });
  });

  it('still refuses to replace an index the contract declares with other options', async () => {
    const { ctx, db } = await setup();
    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'first db init');
    await db.collection('users').dropIndex('email_1');
    await db.collection('users').createIndex({ email: 1 }, { unique: true });

    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expect(engineError(init)).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      meta: {
        conflicts: [
          { kind: 'MIGRATION.POLICY_VIOLATION', summary: expect.stringContaining('Drop index') },
        ],
      },
    });
    expect(await db.collection('users').indexes()).toMatchObject([{}, { unique: true }]);
  });

  it.each([{ dryRun: ['--dry-run'] }, { dryRun: [] }])(
    'names an index made by hand that MongoDB cannot tell from a missing declared one, with $dryRun',
    async ({ dryRun }) => {
      const { ctx, db } = await setup();
      expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'first db init');
      await db.collection('users').dropIndex('email_1');
      await db.collection('users').createIndex({ email: 1 }, { name: 'by_hand' });

      const init = await runDbInit(ctx, ['--no-interactive', '--json', ...dryRun]);

      expect(engineError(init)).toMatchObject({
        code: 'MIGRATION.PLANNING_FAILED',
        meta: {
          conflicts: [
            { kind: 'MIGRATION.POLICY_VIOLATION', summary: expect.stringContaining('by_hand') },
          ],
        },
      });
    },
  );

  it('refuses to replace a text index made by hand, as the database reports it, by a declared one', async () => {
    const { ctx, db } = await setup();
    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'first db init');
    await db.collection('users').createIndex({ email: 'text' }, { name: 'by_hand' });
    writeFileSync(
      join(ctx.testDir, 'contract.prisma'),
      USER.replace('@@index([email])', '@@index([email])\n  @@textIndex([name])'),
      'utf-8',
    );
    expectSuccess(await runContractEmit(ctx), 'contract emit with a text index');

    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expect(engineError(init)).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      meta: {
        conflicts: [
          { kind: 'MIGRATION.POLICY_VIOLATION', summary: expect.stringContaining('by_hand') },
        ],
      },
    });
  });

  it('refuses a capped collection the contract does not declare as capped', async () => {
    const { ctx, db } = await setup();
    await db.createCollection('users', { capped: true, size: 4096 });

    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expect(engineError(init)).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      meta: {
        conflicts: [
          {
            kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
            summary: "Cannot change collection option 'capped' on users",
          },
        ],
      },
    });
  });

  it('refuses a declared collection without a validator, and changes nothing', async () => {
    const { ctx, db } = await setup();
    await db.collection('users').insertOne({ email: 'ada@example.com' });

    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expect(engineError(init)).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      meta: {
        conflicts: [
          {
            kind: 'MIGRATION.POLICY_VIOLATION',
            summary: 'widening operation disallowed: Add validator on users',
          },
        ],
      },
    });
    expect(await indexNames(db.collection('users').indexes())).toEqual(['_id_']);
  });

  it('leaves a validator set by hand where the contract describes none, as in one from a Prisma 6 schema', async () => {
    const { ctx, db } = await setup();
    const url = new URL(replSet.getUri());
    url.pathname = `/${db.databaseName}`;
    const config = readFileSync(
      join(fixtureAppDir, 'fixtures/mongo-cli-journeys/prisma.config.prisma6.ts'),
      'utf-8',
    );
    writeFileSync(
      ctx.configPath,
      config.replace('{{DB_URL}}', () => url.toString()),
      'utf-8',
    );
    writeFileSync(
      join(ctx.testDir, 'schema.prisma'),
      'datasource db {\n  provider = "mongodb"\n  url      = env("DATABASE_URL")\n}\n\nmodel User {\n  id    String @id @default(auto()) @map("_id") @db.ObjectId\n  email String @unique\n  name  String\n\n  @@map("users")\n}\n',
      'utf-8',
    );
    expectSuccess(await runContractEmit(ctx), 'contract emit');
    const validator = {
      $jsonSchema: { bsonType: 'object', properties: { email: { bsonType: 'string' } } },
    };
    await db.createCollection('users', { validator });

    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'db init');

    expect(await db.listCollections({ name: 'users' }).toArray()).toMatchObject([
      { options: { validator } },
    ]);
    const verified = await runDbVerify(ctx, ['--strict']);
    expect(verified.exitCode).not.toBe(0);
    expect(verified.stderr).toContain('users/validator');
    expect(await indexNames(db.collection('users').indexes())).toEqual(['_id_', 'users_email_key']);
  });

  it('db update still asks before it drops the undeclared collection', async () => {
    const { ctx, reports } = await setup();
    const before = await reports();

    const update = await runDbUpdate(ctx, ['--no-interactive', '--json']);

    expect(engineError(update)).toMatchObject({
      code: 'CLI.CONSENT_REQUIRED',
      meta: { unanswered: [{ subject: 'reports' }] },
    });
    expect(await reports()).toEqual(before);
  });
});
