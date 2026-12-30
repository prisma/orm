import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import stripAnsi from 'strip-ansi';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  parseJsonOutput,
  runContractEmit,
  runDbInit,
  runDbUpdate,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const FIXTURES_DIR = join(fixtureAppDir, 'fixtures/mongo-cli-journeys');
const DB_NAME = 'mongo_consent_journey';

function withDatabase(baseUri: string, dbName: string): string {
  const url = new URL(baseUri);
  url.pathname = `/${dbName}`;
  return url.toString();
}

function setupProject(connectionString: string): JourneyContext {
  const testDir = join(
    fixtureAppDir,
    `test-mongo-consent-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const outputDir = join(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(join(testDir, 'migrations'), { recursive: true });
  writeProjectManifest(testDir);
  copyFileSync(join(FIXTURES_DIR, 'contract-additive.ts'), join(testDir, 'contract.ts'));
  const config = readFileSync(join(FIXTURES_DIR, 'prisma.config.with-db.ts'), 'utf-8').replace(
    /\{\{DB_URL\}\}/g,
    () => connectionString,
  );
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(configPath, config, 'utf-8');
  return { testDir, configPath, outputDir };
}

function setupPslProject(connectionString: string): JourneyContext {
  const testDir = join(
    fixtureAppDir,
    `test-mongo-init-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const outputDir = join(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  writeProjectManifest(testDir);
  writeFileSync(
    join(testDir, 'contract.prisma'),
    '// use prisma-8\n\nmodel Event {\n  id   ObjectId @id @map("_id")\n  name String\n\n  @@map("events")\n}\n',
  );
  const configPath = writeMongoPslConfig(testDir, connectionString);
  return { testDir, configPath, outputDir };
}

describe('Journey: Mongo db update asks for consent only to lose data', {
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

  it('drops an index without consent, because dropping an index loses no documents', async () => {
    const connectionString = withDatabase(replSet.getUri(), DB_NAME);
    const ctx = setupProject(connectionString);
    created.add(ctx.testDir);

    expect((await runContractEmit(ctx)).exitCode).toBe(0);
    const additive = await runDbUpdate(ctx, ['--no-interactive']);
    expect(additive.exitCode, stripAnsi(additive.stderr)).toBe(0);

    copyFileSync(join(FIXTURES_DIR, 'contract-base.ts'), join(ctx.testDir, 'contract.ts'));
    expect((await runContractEmit(ctx)).exitCode).toBe(0);

    const widening = await runDbUpdate(ctx, ['--no-interactive']);

    expect(widening.exitCode, stripAnsi(widening.stderr)).toBe(0);
    const indexKeys = (await client.db(DB_NAME).collection('users').indexes()).map(
      (index) => index.key,
    );
    expect(indexKeys).toEqual([{ _id: 1 }, { email: 1 }]);
  });

  it('drops a collection once --delete names its model', async () => {
    const dbName = 'mongo_consent_drop_collection';
    const connectionString = withDatabase(replSet.getUri(), dbName);
    const ctx = setupProject(connectionString);
    created.add(ctx.testDir);

    copyFileSync(join(FIXTURES_DIR, 'contract-with-events.ts'), join(ctx.testDir, 'contract.ts'));
    expect((await runContractEmit(ctx)).exitCode).toBe(0);
    const additive = await runDbUpdate(ctx, ['--no-interactive']);
    expect(additive.exitCode, stripAnsi(additive.stderr)).toBe(0);

    copyFileSync(join(FIXTURES_DIR, 'contract-additive.ts'), join(ctx.testDir, 'contract.ts'));
    expect((await runContractEmit(ctx)).exitCode).toBe(0);

    const unconfirmed = await runDbUpdate(ctx, ['--json', '--no-interactive']);
    expect(unconfirmed.exitCode).toBe(2);
    expect(parseJsonOutput(unconfirmed)).toMatchObject({
      code: 'CLI.CONSENT_REQUIRED',
      meta: { unanswered: [{ subject: 'Event', verbs: ['rename', 'delete'] }] },
    });
    const kept = await client.db(dbName).listCollections({ name: 'events' }).toArray();
    expect(kept.map(({ name }) => name)).toEqual(['events']);

    const destructive = await runDbUpdate(ctx, ['--no-interactive', '--delete', 'Event']);

    expect(destructive.exitCode, stripAnsi(destructive.stderr)).toBe(0);
    const collections = await client.db(dbName).listCollections({ name: 'events' }).toArray();
    expect(collections).toEqual([]);
  });

  it('says on db init to change the contract when a collection with data needs a validator, and changes nothing', async () => {
    const dbName = 'mongo_init_journey';
    const connectionString = withDatabase(replSet.getUri(), dbName);
    await client.db(dbName).collection('events').insertOne({ name: 'launch' });
    const ctx = setupPslProject(connectionString);
    created.add(ctx.testDir);

    const emit = await runContractEmit(ctx);
    expect(emit.exitCode, stripAnsi(emit.stderr)).toBe(0);
    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expect(init.exitCode).toBe(2);
    expect(engineError(init)).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      why: expect.stringContaining('Collection "events" has no validator'),
      nextActions: [
        {
          kind: 'user-choice',
          label: expect.stringContaining("`controlPolicy: 'tolerated'` on a model stored in it"),
        },
        {
          kind: 'edit-file',
          label:
            '`db init` only adds what the database lacks. Change the contract source to match what the database has or allows, wherever the two conflict, such as in the type of a field or the name of an index',
        },
        {
          kind: 'run-command',
          label: 'Once the contract source matches the database, emit the contract',
          command: 'prisma-test contract emit',
        },
        {
          kind: 'run-command',
          label: 'Once the changed contract is emitted, run `db init` again',
          command: 'prisma-test db init',
        },
      ],
    });
    const [collection] = await client.db(dbName).listCollections({ name: 'events' }).toArray();
    expect(collection).toMatchObject({ options: {} });
    expect(await client.db(dbName).collection('events').countDocuments()).toBe(1);
  });

  it('says on db init to give the collection another name when a view has it, and changes nothing', async () => {
    const dbName = 'mongo_init_view_journey';
    const connectionString = withDatabase(replSet.getUri(), dbName);
    await client.db(dbName).createCollection('events', { viewOn: 'source', pipeline: [] });
    const ctx = setupPslProject(connectionString);
    created.add(ctx.testDir);
    expect((await runContractEmit(ctx)).exitCode).toBe(0);

    const init = await runDbInit(ctx, ['--no-interactive', '--json']);

    expect(engineError(init)).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringContaining('A view has the name events'),
      nextActions: [
        {
          kind: 'edit-file',
          label: expect.stringContaining(
            'so that nothing collides, such as by giving it another name there',
          ),
        },
        { kind: 'run-command', command: 'prisma-test contract emit' },
        { kind: 'run-command', command: 'prisma-test db init' },
      ],
    });
    const [view] = await client.db(dbName).listCollections({ name: 'events' }).toArray();
    expect(view).toMatchObject({ type: 'view' });
  });

  it('adds the validator with db update to a collection made by hand that holds documents', async () => {
    const dbName = 'mongo_update_adds_validator_journey';
    const connectionString = withDatabase(replSet.getUri(), dbName);
    await client.db(dbName).collection('events').insertOne({ name: 'launch' });
    const ctx = setupPslProject(connectionString);
    created.add(ctx.testDir);
    expect((await runContractEmit(ctx)).exitCode).toBe(0);

    const update = await runDbUpdate(ctx, ['--no-interactive']);

    expect(update.exitCode, stripAnsi(update.stderr)).toBe(0);
    const [collection] = await client.db(dbName).listCollections({ name: 'events' }).toArray();
    expect(collection).toMatchObject({
      options: { validator: { $jsonSchema: expect.any(Object) } },
    });
  });

  it('leaves a collection without a validator as it is on db init when a TypeScript contract tolerates it', async () => {
    const dbName = 'mongo_init_tolerated_journey';
    const connectionString = withDatabase(replSet.getUri(), dbName);
    await client.db(dbName).collection('events').insertOne({ name: 'launch' });
    const ctx = setupProject(connectionString);
    created.add(ctx.testDir);
    copyFileSync(
      join(FIXTURES_DIR, 'contract-events-tolerated.ts'),
      join(ctx.testDir, 'contract.ts'),
    );

    const emit = await runContractEmit(ctx);
    expect(emit.exitCode, stripAnsi(emit.stderr)).toBe(0);
    const init = await runDbInit(ctx, ['--no-interactive']);

    expect(init.exitCode, stripAnsi(init.stderr)).toBe(0);
    const [collection] = await client.db(dbName).listCollections({ name: 'events' }).toArray();
    expect(collection).toMatchObject({ options: {} });
    expect(await client.db(dbName).collection('events').countDocuments()).toBe(1);
  });
});
