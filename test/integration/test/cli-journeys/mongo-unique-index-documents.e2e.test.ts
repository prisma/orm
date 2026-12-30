/**
 * A unique index that the documents of a MongoDB collection do not fit. `db init` keeps what the database has, so it says to change the contract; `db update` and `db migrate` leave it to the user what to change.
 * An index that the database has under another name than the contract gets the same treatment from `db init`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runMigrate,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const CONTRACT = (code: string) =>
  `// use prisma-8\n\nmodel Item {\n  id   ObjectId @id @map("_id")\n  code String? ${code}\n\n  @@map("items")\n}\n`;

const NEEDS = 'MongoDB can build the index only when each document has its own value of "code".';

function expectSuccess(run: EngineCommandResult, what: string): void {
  expect(run.exitCode, `${what}: ${run.stdout}\n${run.stderr}`).toBe(0);
}

describe('Journey: a unique index that the documents of a MongoDB collection do not fit', {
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

  /** A database that satisfies a contract without the index, with `documents`, and the contract that adds it. Without `signed`, the database has no contract signature, as one that is brought under Prisma. */
  async function setup(documents: readonly Document[], { signed }: { readonly signed: boolean }) {
    databases += 1;
    const dbName = `unique_index_documents_${databases}`;
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(fixtureAppDir, `test-mongo-unique-index-${Date.now()}-${databases}`);
    created.add(testDir);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir,
    };
    const declare = async (code: string) => {
      writeFileSync(join(testDir, 'contract.prisma'), CONTRACT(code), 'utf-8');
      expectSuccess(await runContractEmit(ctx), 'contract emit');
    };
    await declare('');
    expectSuccess(await planMigrationAndSelfEmit(ctx, ['--name', 'init']), 'first migration');
    expectSuccess(await runMigrate(ctx, []), 'first db migrate');
    if (!signed) {
      await client
        .db(dbName)
        .collection<{ _id: string }>('prisma_signatures')
        .deleteOne({ _id: 'app' });
    }
    const items = client.db(dbName).collection('items');
    await items.insertMany(documents.map((document) => ({ ...document })));
    await declare('@unique');
    return { ctx, items, declare };
  }

  const cases = [
    {
      documents: 'hold the same value',
      stored: [{ code: 'a' }, { code: 'a' }],
      says: 'A document without the field counts as holding null.',
    },
    {
      documents: 'lack the field',
      stored: [{}, {}],
      says: 'The documents that collide lack "code" or hold null in it',
    },
  ];

  it.each(cases)(
    'db init says to change the contract when two documents $documents, and then succeeds',
    async ({ stored, says }) => {
      const { ctx, items, declare } = await setup(stored, { signed: false });

      const stopped = await runDbInit(ctx, ['--no-interactive', '--json']);

      const error = engineError(stopped);
      expect(error).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
      expect(error?.why).toContain(says);
      expect(error?.why).toContain(NEEDS);
      expect(error?.nextActions).toMatchObject([
        {
          kind: 'edit-file',
          label: expect.stringContaining('change the contract source to match the database'),
        },
        { kind: 'run-command', command: 'prisma-test contract emit' },
        { kind: 'run-command', command: 'prisma-test db init' },
      ]);
      expect(stopped.stdout).not.toMatch(/duplicates|--backfill|db update|migration plan/);

      await declare('');
      expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'db init without the index');
      expect(await items.countDocuments()).toBe(2);
    },
  );

  it.each(cases)(
    'db update and db migrate say what the index needs when two documents $documents, and succeed once each has its own value',
    async ({ stored, says }) => {
      const { ctx, items } = await setup(stored, { signed: true });

      const update = await runDbUpdate(ctx, ['--no-interactive', '--json']);
      expectSuccess(await planMigrationAndSelfEmit(ctx, ['--name', 'unique-code']), 'plan');
      const migrate = await runMigrate(ctx, ['--json']);

      for (const run of [update, migrate]) {
        const error = engineError(run);
        expect(error).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
        expect(error?.why).toContain(says);
        expect(error?.why).toContain(NEEDS);
        expect(error?.nextActions).toEqual([
          {
            kind: 'user-choice',
            label:
              'Give each document in collection items its own value of "code", or remove the duplicates',
          },
          {
            kind: 'user-choice',
            label:
              'Once no two documents in collection items hold the same value of "code", run the command again with all the flags you gave it',
          },
        ]);
      }

      for (const { _id } of await items.find().toArray()) {
        await items.updateOne({ _id }, { $set: { code: _id.toHexString() } });
      }
      expectSuccess(await runMigrate(ctx, []), 'db migrate once each has its own value');
      expect(await items.countDocuments()).toBe(2);
    },
  );

  it('db init says to change the contract when the database has the index under another name, and then succeeds and keeps the index', async () => {
    const { ctx, items, declare } = await setup([{ code: 'a' }], { signed: false });
    await items.createIndex({ code: 1 }, { unique: true, name: 'by_code' });
    const indexNames = async () => (await items.indexes()).map(({ name }) => name).sort();

    const refused = await runDbInit(ctx, ['--no-interactive', '--json']);

    const summary = 'widening operation disallowed: Drop index by_code on items (code:1)';
    expect(engineError(refused)).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      why: summary,
      meta: {
        conflicts: [
          {
            kind: 'MIGRATION.POLICY_VIOLATION',
            summary,
            why: '`db init` only adds what the database lacks, so the contract has to match what the database has.',
          },
        ],
      },
      nextActions: [
        { kind: 'edit-file', label: expect.stringContaining('the name of an index') },
        { kind: 'run-command', command: 'prisma-test contract emit' },
        { kind: 'run-command', command: 'prisma-test db init' },
      ],
    });
    expect(refused.stdout).not.toMatch(/db update|migration (plan|new)/);
    expect(await indexNames()).toEqual(['_id_', 'by_code']);

    await declare('@unique(map: "by_code")');
    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'db init with the index as it is');
    expect(await indexNames()).toEqual(['_id_', 'by_code']);
  });
});
