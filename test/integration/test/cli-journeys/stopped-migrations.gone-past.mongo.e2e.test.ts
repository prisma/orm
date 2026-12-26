/** A migration that can never finish, and a new one that goes past it: the steps of the message lead from the first to the second. */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const model = (name: string, collection: string, fields = '') => `
model ${name} {
  id   ObjectId @id @map("_id")
  name String
${fields}
  @@map("${collection}")
}
`;

describe('Journeys (MongoDB): a new migration goes past one that can never finish', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let ctx: JourneyContext;
  const created: string[] = [];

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

  afterAll(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  function succeeded(result: EngineCommandResult): void {
    expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
  }

  function startProject(dbName: string): Db {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(fixtureAppDir, `test-mongo-gone-past-${Date.now()}-${dbName}`);
    created.push(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    ctx = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir: join(testDir, 'output'),
    };
    return client.db(dbName);
  }

  async function plan(name: string, from: string, ...models: readonly string[]): Promise<string> {
    writeFileSync(
      join(ctx.testDir, 'contract.prisma'),
      `// use prisma-8\n${models.join('')}`,
      'utf-8',
    );
    succeeded(await runContractEmit(ctx, ['--json']));
    succeeded(await runMigrationPlan(ctx, ['--name', name, '--from', from, '--json']));
    return latestMigrationDirName(ctx);
  }

  /** Changes the operations of the migration in `dirName`, and writes its ops.json again. */
  async function edit(dirName: string, change: (source: string) => string): Promise<string> {
    const dir = join(ctx.testDir, 'migrations/app', dirName);
    const path = join(dir, 'migration.ts');
    const source = change(readFileSync(path, 'utf-8'));
    writeFileSync(path, source, 'utf-8');
    const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
    expect(emitted.exitCode, `${emitted.stdout}\n${emitted.stderr}\n${source}`).toBe(0);
    return source;
  }

  async function stopsAtEvents(): Promise<void> {
    expect(engineError(await runMigrate(ctx, ['--json']))).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { operationId: 'collection.events.create' },
    });
  }

  it('goes on from a new one that keeps what has finished at its start', async () => {
    const db = startProject('kept');
    const counters = db.collection<{ _id: string; n: number }>('counters');
    await plan('initial', '@empty', model('User', 'users'));
    const start = latestMigrationToHash(ctx);
    succeeded(await runMigrate(ctx, ['--json']));
    await db.collection('events').insertOne({ legacy: true });
    await counters.insertOne({ _id: 'old', n: 1 });
    const COUNT =
      "dataTransform('count', { run: () => rawUpdateMany('counters', {}, { $inc: { n: 1 } }) }),";
    const withCount = (source: string) =>
      source
        .replace(/import \{/, 'import { collMod, dataTransform, rawUpdateMany,')
        .replace('return [', `return [\n${COUNT}`);
    const createAccounts = /createCollection\(\s*["']accounts["'][\s\S]*?\n {6}\}\),/;
    const old = await edit(
      await plan(
        'events',
        start,
        model('User', 'users'),
        model('Account', 'accounts'),
        model('Event', 'events'),
      ),
      withCount,
    );
    await stopsAtEvents();
    await stopsAtEvents();
    await counters.insertOne({ _id: 'late', n: 1 });
    const kept = old.match(createAccounts)?.[0];
    expect(kept).toBeDefined();

    await edit(
      await plan(
        'past',
        start,
        model('User', 'users'),
        model('Account', 'accounts', '  note String?\n'),
        model('Event', 'app_events'),
      ),
      (source) =>
        withCount(source).replace(
          createAccounts,
          (changed) => `${kept}\n${changed.replace('createCollection', 'collMod')}`,
        ),
    );
    succeeded(await runMigrate(ctx, ['--json']));

    succeeded(await runDbVerify(ctx, ['--json']));
    expect(await counters.find().sort({ _id: 1 }).toArray()).toEqual([
      { _id: 'late', n: 1 },
      { _id: 'old', n: 2 },
    ]);
    const [accounts] = await db.listCollections({ name: 'accounts' }).toArray();
    expect(JSON.stringify(accounts)).toContain('"note"');
  });

  it('begins with the new one once the record is removed', async () => {
    const db = startProject('replaced');
    await db.collection('events').insertOne({ legacy: true });
    const old = await plan(
      'initial',
      '@empty',
      model('Account', 'accounts'),
      model('Event', 'events'),
    );
    await stopsAtEvents();
    await stopsAtEvents();
    const past = await plan(
      'past',
      '@empty',
      model('Account', 'logins'),
      model('Event', 'app_events'),
    );

    const refused = engineError(await runMigrate(ctx, ['--json']));
    expect(refused).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { reason: 'operationGone', databaseUnchanged: true },
    });
    expect(refused?.why).toContain(
      `Only if "${old}" stops at the same operation every time, and "${past}" was made to go past it: put the operations that have finished (collection.accounts.create) at the start`,
    );
    expect(refused?.why).toContain(
      '\n     db.prisma_signatures.updateOne({ _id: "app" }, { $unset: { unfinishedMigration: "" } })\n',
    );
    expect(engineError(await runDbUpdate(ctx, ['--json']))?.code).toBe('MIGRATION.UNFINISHED');

    await db
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne({ _id: 'app' }, { $unset: { unfinishedMigration: '' } });
    succeeded(await runMigrate(ctx, ['--json']));

    succeeded(await runDbVerify(ctx, ['--json']));
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map(
      ({ name }) => name,
    );
    expect(names).toEqual(expect.arrayContaining(['app_events', 'events', 'logins']));
    expect(await db.collection('events').countDocuments()).toBe(1);
  });
});
