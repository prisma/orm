/** A migration that can never finish, and a new one that goes past it: the steps of the message lead from the first to the second. */

import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const contract = (accounts: string, events: string) => `// use prisma-8

model Account {
  id   ObjectId @id @map("_id")
  name String

  @@map("${accounts}")
}

model Event {
  id   ObjectId @id @map("_id")
  kind String

  @@map("${events}")
}
`;

describe('Journeys (MongoDB): a new migration goes past one that can never finish', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let ctx: JourneyContext;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    const url = new URL(replSet.getUri());
    url.pathname = '/gone_past';
    const testDir = join(fixtureAppDir, `test-mongo-gone-past-${Date.now()}`);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    ctx = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir: join(testDir, 'output'),
    };
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    if (ctx !== undefined) await rm(ctx.testDir, { recursive: true, force: true }).catch(() => {});
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  function succeeded(result: EngineCommandResult): void {
    expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
  }

  async function planFromEmpty(name: string, accounts: string, events: string): Promise<string> {
    writeFileSync(join(ctx.testDir, 'contract.prisma'), contract(accounts, events), 'utf-8');
    succeeded(await runContractEmit(ctx, ['--json']));
    succeeded(await runMigrationPlan(ctx, ['--name', name, '--from', '@empty', '--json']));
    return latestMigrationDirName(ctx);
  }

  it('begins with the new one once the record is removed', async () => {
    const db = client.db('gone_past');
    await db.collection('events').insertOne({ legacy: true });
    const old = await planFromEmpty('initial', 'accounts', 'events');
    for (const _run of ['first', 'second']) {
      expect(engineError(await runMigrate(ctx, ['--json']))).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: { operationId: 'collection.events.create' },
      });
    }
    const past = await planFromEmpty('past', 'logins', 'app_events');

    const refused = engineError(await runMigrate(ctx, ['--json']));
    expect(refused).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { reason: 'operationGone', databaseUnchanged: true },
    });
    expect(refused?.why).toContain(
      `Only if "${old}" stops at the same operation every time, and "${past}" was made to go past it`,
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
