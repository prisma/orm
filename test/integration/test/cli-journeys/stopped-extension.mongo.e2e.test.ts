/** `db update` and `db init` go on with an extension's migration that stopped, when they could have begun it themselves, and refuse otherwise. */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { extensionVersions } from '../contract-space-fixture-mongo/stopped-extension';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  parseJsonOutput,
  runContractEmit,
  runDbInit,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

type Version = keyof typeof extensionVersions;

interface SignatureDocument {
  readonly _id: string;
  readonly unfinishedMigration?: { readonly operations: readonly { readonly id: string }[] };
}

const contract = (models = '') => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  name String

  @@map("users")
}
${models}`;
const POSTS = `
model Post {
  id    ObjectId @id @map("_id")
  title String

  @@map("posts")
}
`;
/** The same model, in a contract that leaves collections alone that it does not declare. */
const TOLERANT_CONTRACT = `import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

const User = model('User', {
  collection: 'users',
  fields: { _id: field.scalar(type.ObjectId()), name: field.scalar(type.String()) },
});

export const contract = defineContract({ defaultControlPolicy: 'tolerated', models: { User } });
`;
const COMMANDS = [
  ['db update', runDbUpdate],
  ['db init', runDbInit],
] as const;

describe('Journeys (MongoDB): the migration of an extension stops', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;
  let ctx: JourneyContext;
  let plainConfig: string;
  let projects = 0;
  const created: string[] = [];

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        {
          args: ['--setParameter', 'enableTestCommands=1'],
          launchTimeout: timeouts.spinUpMongoMemoryServer,
          storageEngine: 'wiredTiger',
        },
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

  async function install(version: Version | undefined): Promise<void> {
    const path = join(ctx.testDir, `prisma.config.${version ?? 'without'}.ts`);
    writeFileSync(
      path,
      version === undefined
        ? plainConfig
        : `import { extensionVersions } from '../../../../contract-space-fixture-mongo/stopped-extension';\n${plainConfig.replace('db: {', () => `extensions: [extensionVersions.${version}],\n    db: {`)}`,
    );
    ctx = { ...ctx, configPath: path };
    succeeded(await runContractEmit(ctx, ['--json']));
  }

  async function changeContract(models?: string): Promise<void> {
    writeFileSync(join(ctx.testDir, 'contract.prisma'), contract(models), 'utf-8');
    succeeded(await runContractEmit(ctx, ['--json']));
  }

  async function startProject(
    version: Version,
    { tolerant = false }: { readonly tolerant?: boolean } = {},
  ): Promise<void> {
    projects += 1;
    const url = new URL(replSet.getUri());
    url.pathname = `/ext_${projects}`;
    db = client.db(`ext_${projects}`);
    const testDir = join(fixtureAppDir, `test-mongo-extension-${Date.now()}-${projects}`);
    created.push(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    writeFileSync(join(testDir, 'contract.prisma'), contract(), 'utf-8');
    const configPath = writeMongoPslConfig(testDir, url.toString());
    plainConfig = readFileSync(configPath, 'utf-8');
    if (tolerant) {
      writeFileSync(join(testDir, 'contract.ts'), TOLERANT_CONTRACT, 'utf-8');
      plainConfig = plainConfig.replace("'./contract.prisma'", "'./contract.ts'");
    }
    ctx = { testDir, configPath, outputDir: join(testDir, 'output') };
    await install(version);
  }

  function succeeded(result: EngineCommandResult): void {
    expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
  }

  /** Makes the server refuse to create `events` once, as a lost connection would, while `run` runs. */
  async function stoppingAtEvents(
    run: () => Promise<EngineCommandResult>,
  ): Promise<EngineCommandResult> {
    const admin = client.db('admin');
    await admin.command({
      configureFailPoint: 'failCommand',
      mode: { times: 1 },
      data: { failCommands: ['create'], namespace: `${db.databaseName}.events`, errorCode: 8000 },
    });
    try {
      return await run();
    } finally {
      await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
    }
  }

  async function finishedOperations(): Promise<readonly string[] | undefined> {
    const signature = await db
      .collection<SignatureDocument>('prisma_signatures')
      .findOne({ _id: 'audit' });
    return signature?.unfinishedMigration?.operations.map(({ id }) => id);
  }

  async function collections(): Promise<readonly string[]> {
    const listed = await db.listCollections({}, { nameOnly: true }).toArray();
    return listed
      .map(({ name }) => name)
      .filter((name) => !name.startsWith('prisma_') && !name.startsWith('system.'))
      .sort();
  }

  const documents = (name: string) =>
    db.collection<{ _id: number }>(name).find().sort({ _id: 1 }).toArray();

  /** The operations a dry run shows for the application and the names it would lose. */
  async function preview(): Promise<unknown> {
    const dryRun = await runDbUpdate(ctx, ['--dry-run', '--json']);
    succeeded(dryRun);
    const { perSpace, dataLoss } = parseJsonOutput<{
      readonly perSpace: readonly {
        readonly spaceId: string;
        readonly operations: readonly { readonly id: string }[];
      }[];
      readonly dataLoss: readonly { readonly argument: string }[];
    }>(dryRun);
    return {
      app: perSpace
        .filter(({ spaceId }) => spaceId === 'app')
        .flatMap(({ operations }) => operations.map(({ id }) => id)),
      loses: dataLoss.map(({ argument }) => argument),
    };
  }

  async function expectFinished(names: readonly string[]): Promise<void> {
    expect(await finishedOperations()).toBeUndefined();
    expect(await collections()).toEqual(names);
    succeeded(await runDbVerify(ctx, ['--json']));
  }

  /** The database as the first version of the extension left it, with two documents of the same `n`. By default it permits the loss of data, so that a planned drop would not even be asked about. */
  async function startWithEntries(
    dataLoss: 'data-loss-permitted' | 'data-loss-with-consent' = 'data-loss-permitted',
  ): Promise<void> {
    await startProject('entries');
    succeeded(await runDbUpdate(ctx, ['--json']));
    await db.collection<{ _id: number }>('prisma_config').updateOne(
      { _id: 1 },
      {
        $set: {
          policies: {
            change: ['migrate', 'reconcile'],
            dataProtection: { dataLoss, accessWidening: 'access-widening-with-consent' },
          },
        },
      },
      { upsert: true },
    );
    await db.collection<{ _id: number; n: number }>('entries').insertMany([
      { _id: 1, n: 1 },
      { _id: 2, n: 1 },
    ]);
  }

  const removeDuplicate = (name: string) =>
    db.collection<{ _id: number }>(name).updateOne({ _id: 2 }, { $set: { n: 2 } });

  function expectFirstMigrationAdvised(refused: EngineCommandResult): void {
    expect(engineError(refused)?.code).toBe('MIGRATION.UNFINISHED');
    expect(refused.stdout).toMatch(/migration plan --name initial --from @empty/);
  }

  async function planFirstMigration(): Promise<void> {
    succeeded(await runMigrationPlan(ctx, ['--name', 'initial', '--from', '@empty', '--json']));
  }

  it.each(COMMANDS)('goes on with %s after it stopped at a create', async (_name, command) => {
    await startProject('createsTwo');
    const stopped = await stoppingAtEvents(() => command(ctx, ['--json']));
    expect(engineError(stopped)?.code, stopped.stdout).toBe('MIGRATION.EXECUTION_FAILED');
    expect(await finishedOperations()).toEqual(['collection.audit_meta.create']);

    succeeded(await command(ctx, ['--json']));

    await expectFinished(['audit_meta', 'events', 'users']);
  });

  it('finishes with db update once a collection of the same name has the right options', async () => {
    await startProject('createsCapped', { tolerant: true });
    await db.createCollection('events');
    const stopped = await runDbUpdate(ctx, ['--json']);
    expect(engineError(stopped)?.code, stopped.stdout).toBe('MIGRATION.PRECHECK_FAILED');
    await db.collection('events').drop();
    await db.createCollection('events', { capped: true, size: 4096 });

    succeeded(await runDbUpdate(ctx, ['--json']));

    await expectFinished(['audit_meta', 'events', 'users']);
  });

  it.each([
    ['collection', 'leavesScratch', 'scratch'],
    ['time-series collection', 'leavesTimeSeries', 'readings'],
  ] as const)(
    'does not drop a %s that a finished create left and no contract has',
    async (_name, version, left) => {
      await startProject(version);
      await stoppingAtEvents(() => runDbUpdate(ctx, ['--json']));

      expect(await preview()).toEqual({ app: ['collection.users.create'], loses: [] });
      succeeded(await runDbUpdate(ctx, ['--json']));

      await expectFinished(['audit_meta', 'events', left, 'users'].sort());
    },
  );

  it('does not drop a collection under the name that a finished rename gave it', async () => {
    await startWithEntries();
    await install('setsAside');
    const stopped = await runDbUpdate(ctx, ['--json']);
    expect(engineError(stopped)?.code, stopped.stdout).toBe('MIGRATION.EXECUTION_FAILED');
    await removeDuplicate('entries_aside');

    expect(await preview()).toEqual({ app: [], loses: [] });
    succeeded(await runDbUpdate(ctx, ['--json']));

    await expectFinished(['entries', 'users']);
    expect(await documents('entries')).toHaveLength(2);
  });

  it('finishes after a fill', async () => {
    await startWithEntries();
    await install('fills');
    const stopped = await runDbUpdate(ctx, ['--json']);
    expect(engineError(stopped)?.code, stopped.stdout).toBe('MIGRATION.EXECUTION_FAILED');
    await removeDuplicate('entries');

    succeeded(await runDbUpdate(ctx, ['--json']));

    await expectFinished(['entries', 'users']);
    expect(await documents('entries')).toEqual([
      { _id: 1, n: 1, qty: 1 },
      { _id: 2, n: 2, qty: 1 },
    ]);
  });

  it('asks again before a drop still to come, and shows it in a dry run', async () => {
    await startWithEntries('data-loss-with-consent');
    await install('replacesEntries');
    const stopped = await stoppingAtEvents(() =>
      runDbUpdate(ctx, ['--json', '--delete', 'entries']),
    );
    expect(engineError(stopped)?.code, stopped.stdout).toBe('MIGRATION.EXECUTION_FAILED');

    expect(await preview()).toMatchObject({ loses: expect.arrayContaining(['entries']) });
    const asked = await runDbUpdate(ctx, ['--json']);
    expect(engineError(asked)?.code).toBe('CLI.CONSENT_REQUIRED');
    expect(await documents('entries')).toHaveLength(2);
    succeeded(await runDbUpdate(ctx, ['--json', '--delete', 'entries']));

    await expectFinished(['audit_meta', 'events', 'users']);
  });

  it.each([
    ['adds a migration', 'createsTwoAndAnother'],
    ['replaced the migration by one with the same operations', 'createsThreeInstead'],
  ] as const)('goes on after an upgrade that %s', async (_name, version) => {
    await startProject('createsTwo');
    await stoppingAtEvents(() => runDbUpdate(ctx, ['--json']));
    await install(version);

    succeeded(await runDbUpdate(ctx, ['--json']));

    await expectFinished(['audit_meta', 'audit_more', 'events', 'users']);
  });

  it('stops after an upgrade whose migration lacks a finished operation, and finishes with the version that began it', async () => {
    await startProject('createsTwo');
    await stoppingAtEvents(() => runDbUpdate(ctx, ['--json']));
    await install('createsOthersInstead');

    const refused = await runDbUpdate(ctx, ['--json']);
    expect(engineError(refused)?.code).toBe('MIGRATION.PRECHECK_FAILED');
    expect(refused.stdout).toContain('Go back to the version of the extension that began this');
    expect(refused.stdout).not.toContain('db migrate');
    expect(await collections()).toEqual(['audit_meta']);
    await install('createsTwo');
    succeeded(await runDbUpdate(ctx, ['--json']));

    await expectFinished(['audit_meta', 'events', 'users']);
  });

  it('names the version to install after a downgrade, which then finishes', async () => {
    await startWithEntries();
    await install('setsAside');
    await runDbUpdate(ctx, ['--json']);
    await removeDuplicate('entries_aside');
    await install('entries');

    const refused = await runDbUpdate(ctx, ['--json']);
    expect(engineError(refused)).toMatchObject({
      code: 'MIGRATION.UNFINISHED',
      why: expect.stringContaining(
        'Install the version of extension "audit" that has migration "20260102T0000_aside", and run this command again.',
      ),
    });
    expect(await collections()).toEqual(['entries_aside', 'users']);
    await install('setsAside');
    succeeded(await runDbUpdate(ctx, ['--json']));

    await expectFinished(['entries', 'users']);
  });

  describe('in a project with migrations', () => {
    it.each([
      ['db migrate', 'db update', runMigrate, runDbUpdate],
      ['db update', 'db migrate', runDbUpdate, runMigrate],
    ] as const)('begins with %s and finishes with %s', async (_from, _to, begin, finish) => {
      await startProject('createsTwo');
      await planFirstMigration();
      const stopped = await stoppingAtEvents(() => begin(ctx, ['--json']));
      expect(engineError(stopped)?.code, stopped.stdout).toBe('MIGRATION.EXECUTION_FAILED');

      succeeded(await finish(ctx, ['--json']));

      await expectFinished(['audit_meta', 'events', 'users']);
    });

    it.each(COMMANDS)(
      'refuses %s before a data transform still to come',
      async (_name, command) => {
        await startProject('transformsLast');
        await planFirstMigration();
        await stoppingAtEvents(() => runMigrate(ctx, ['--json']));

        const refused = await command(ctx, ['--json']);

        expect(engineError(refused)).toMatchObject({
          code: 'MIGRATION.UNFINISHED',
          meta: { spaceId: 'audit', failingSpace: 'audit', databaseUnchanged: true },
        });
        expect(await collections()).toEqual(['audit_meta']);
        succeeded(await runMigrate(ctx, ['--json']));
        await expectFinished(['audit_meta', 'events', 'users']);
      },
    );

    it('refuses db init when it may not run an operation still to come', async () => {
      await startWithEntries();
      await install('setsAside');
      await runDbUpdate(ctx, ['--json']);

      const refused = await runDbInit(ctx, ['--json']);

      expect(engineError(refused)?.code).toBe('MIGRATION.UNFINISHED');
      expect(refused.stdout).toMatch(/run db migrate, which.*Otherwise run db update/);
    });

    it('refuses after a finished copy, also in a dry run', async () => {
      await startWithEntries();
      await planFirstMigration();
      await install('copies');
      await runMigrate(ctx, ['--json']);
      await removeDuplicate('entries_new');

      for (const args of [[], ['--dry-run']]) {
        const refused = await runDbUpdate(ctx, ['--json', ...args]);
        expect(engineError(refused)?.code).toBe('MIGRATION.UNFINISHED');
      }

      expect(await documents('entries_new')).toHaveLength(2);
      succeeded(await runMigrate(ctx, ['--json']));
      await expectFinished(['entries', 'users']);
    });
  });

  describe('in a project without migrations, after an operation that only db migrate goes on after', () => {
    it('finishes a copy with a first migration of the project', async () => {
      await startWithEntries();
      await install('copiesAsWidening');
      await runDbUpdate(ctx, ['--json']);
      await removeDuplicate('entries_new');
      expectFirstMigrationAdvised(await runDbUpdate(ctx, ['--json']));

      await planFirstMigration();
      succeeded(await runMigrate(ctx, ['--json']));

      await expectFinished(['entries', 'users']);
      expect(await documents('entries')).toHaveLength(2);
    });

    it('finishes a copy when the contract has changed since the last db update', async () => {
      await startWithEntries();
      await install('copiesAsWidening');
      await changeContract(POSTS);
      await runDbUpdate(ctx, ['--json']);
      await removeDuplicate('entries_new');
      expectFirstMigrationAdvised(await runDbUpdate(ctx, ['--json']));
      await planFirstMigration();
      expect(engineError(await runMigrate(ctx, ['--json']))?.code).toBe(
        'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      );

      await rm(join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx)), {
        recursive: true,
      });
      await changeContract();
      await planFirstMigration();
      succeeded(await runMigrate(ctx, ['--json']));
      await expectFinished(['entries', 'users']);
      await changeContract(POSTS);
      succeeded(
        await runMigrationPlan(ctx, [
          '--name',
          'posts',
          '--from',
          latestMigrationToHash(ctx),
          '--json',
        ]),
      );
      succeeded(await runMigrate(ctx, ['--json']));

      await expectFinished(['entries', 'posts', 'users']);
      expect(await documents('entries')).toHaveLength(2);
    });

    it('finishes on a database that the application is not in yet', async () => {
      await startProject('uncheckedFirst');
      await stoppingAtEvents(() => runDbUpdate(ctx, ['--json']));
      expectFirstMigrationAdvised(await runDbUpdate(ctx, ['--json']));

      await planFirstMigration();
      succeeded(await runMigrate(ctx, ['--json']));

      await expectFinished(['audit_meta', 'events', 'users']);
    });
  });

  describe('after the extension was removed from the project', () => {
    it.each(COMMANDS)(
      'refuses %s, which finishes once the extension is back',
      async (_name, command) => {
        await startProject('createsTwo');
        await stoppingAtEvents(() => command(ctx, ['--json']));
        await install(undefined);

        const refused = await command(ctx, ['--json']);
        expect(engineError(refused)?.code).toBe('MIGRATION.UNFINISHED');
        expect(refused.stdout).toContain('to the project again, and run this command again');
        expect(refused.stdout).toContain('Only if you give the migration up');
        expect(await collections()).toEqual(['audit_meta']);
        await install('createsTwo');
        succeeded(await command(ctx, ['--json']));

        await expectFinished(['audit_meta', 'events', 'users']);
      },
    );

    it('names db update when db sign refuses', async () => {
      await startProject('createsTwo');
      await stoppingAtEvents(() => runDbUpdate(ctx, ['--json']));

      const refused = await runDbSign(ctx, ['--json']);

      expect(engineError(refused)?.code).toBe('MIGRATION.UNFINISHED');
      expect(refused.stdout).toMatch(/run `\S+ db migrate`, which.*Otherwise run `\S+ db update`/);
    });
  });
});
