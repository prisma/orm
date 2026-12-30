/**
 * `db init` always gives its own advice, so what an extension's migration needs, and what the database has instead, has to be in the message.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runDbInit,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import {
  contractSnapshotFile,
  writeMongoExtensionConfig,
  writeMongoPslConfig,
} from '../utils/journey-workspace-helpers';

const DB_NAME = 'extension_collection_exists';

const model = (name: string, collection: string) => `// use prisma-8

model ${name} {
  id   ObjectId @id @map("_id")
  name String

  @@map("${collection}")
}
`;

/** An application that leaves collections alone which its contract doesn't name, so that `db init` gets past its plan. */
const APP_CONTRACT = `import { defineContract, field, model, type } from '@prisma/orm-mongo/contract-builder';

export const contract = defineContract({
  defaultControlPolicy: 'external',
  models: {
    User: model('User', {
      collection: 'users',
      controlPolicy: 'managed',
      fields: { _id: field.scalar(type.ObjectId()) },
    }),
  },
});
`;

describe('Journey (MongoDB): db init with an extension whose collection already exists', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const root = join(fixtureAppDir, `test-mongo-init-extension-${Date.now()}`);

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
    await rm(root, { recursive: true, force: true }).catch(() => {});
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  function project(name: string, schema: string, configOf: (dir: string, url: string) => string) {
    const testDir = join(root, name);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    const url = new URL(replSet.getUri());
    url.pathname = `/${DB_NAME}`;
    writeFileSync(join(testDir, 'contract.prisma'), schema, 'utf-8');
    return {
      testDir,
      configPath: configOf(testDir, url.toString()),
      outputDir: join(testDir, 'output'),
    };
  }

  it('says what the database has and what the migration creates, and does not advise to drop it', async () => {
    const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf-8'));
    const pack: JourneyContext = project('pack', model('Audit', 'events'), writeMongoPslConfig);
    expect((await runContractEmit(pack)).exitCode).toBe(0);
    expect((await runMigrationPlan(pack, ['--name', 'initial'])).exitCode).toBe(0);
    const dirName = latestMigrationDirName(pack);
    const dir = join(pack.testDir, 'migrations/app', dirName);
    const metadata = readJson(join(dir, 'migration.json'));

    const app: JourneyContext = project('app', model('User', 'users'), (testDir, url) =>
      writeMongoExtensionConfig(testDir, url, 'audit'),
    );
    writeFileSync(join(app.testDir, 'contract.ts'), APP_CONTRACT, 'utf-8');
    writeFileSync(
      app.configPath,
      readFileSync(app.configPath, 'utf-8').replace('./contract.prisma', './contract.ts'),
      'utf-8',
    );
    writeFileSync(
      join(app.testDir, 'extension.json'),
      JSON.stringify({
        contractJson: readJson(join(pack.outputDir, 'contract.json')),
        migrations: [
          {
            dirName,
            metadata,
            ops: readJson(join(dir, 'ops.json')),
            endContractJson: readJson(
              contractSnapshotFile(pack.testDir, metadata.to, 'contract.json'),
            ),
          },
        ],
        headRef: { formatVersion: 1, hash: metadata.to, invariants: [] },
      }),
      'utf-8',
    );
    const emitted = await runContractEmit(app);
    expect(emitted.exitCode, emitted.stderr).toBe(0);
    const db = client.db(DB_NAME);
    await db.createCollection('events', { capped: true, size: 4096 });

    const error = engineError(await runDbInit(app, ['--json']));

    expect(error).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringMatching(
        /The database has collection events with the options \{"capped":true,"size":4096\}, and this migration creates it with the options \{"validator":\{"\$jsonSchema":/,
      ),
    });
    expect(`${error?.why}${JSON.stringify(error?.nextActions)}`).not.toMatch(/drop it|drop events/);
    expect(await db.listCollections({ name: 'events' }).toArray()).toHaveLength(1);
  });
});
