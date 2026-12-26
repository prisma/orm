/**
 * A MongoDB project whose extension has a contract of its own with a collection: `db update`, `db init`, `db verify` and `migration plan` for the application leave that collection as it is (ADR 212, "Disjoint per-space ownership").
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import {
  writeMongoExtensionDescriptor,
  writeMongoPslConfig,
} from '../utils/journey-workspace-helpers';

const USER = `model User {
  id    ObjectId @id @map("_id")
  email String   @unique

  @@map("users")
}
`;
const AUDIT_EVENT = `model AuditEvent {
  id     ObjectId @id @map("_id")
  tenant String

  @@index([tenant])
  @@map("audit_events")
}
`;

function writeContract(ctx: JourneyContext, ...models: readonly string[]): void {
  writeFileSync(
    join(ctx.testDir, 'contract.prisma'),
    `// use prisma-8\n\n${models.join('\n')}`,
    'utf-8',
  );
}

function setupProject(testDir: string, connectionString: string): JourneyContext {
  const outputDir = join(testDir, 'output');
  mkdirSync(outputDir, { recursive: true });
  writeProjectManifest(testDir);
  return { testDir, configPath: writeMongoPslConfig(testDir, connectionString), outputDir };
}

function expectSuccess(run: EngineCommandResult, what: string): void {
  expect(run.exitCode, `${what}: ${run.stdout}\n${run.stderr}`).toBe(0);
}

/** Emits and plans the extension's contract in its own project, as its author does, and writes the descriptor that ships them. */
async function writeAuditExtension(testDir: string, connectionString: string): Promise<void> {
  const extension = setupProject(testDir, connectionString);
  writeContract(extension, AUDIT_EVENT);
  expectSuccess(await runContractEmit(extension), 'extension: contract emit');
  expectSuccess(
    await planMigrationAndSelfEmit(extension, ['--name', 'create-audit-events']),
    'extension: migration plan',
  );
  const dirName = latestMigrationDirName(extension);
  const { to } = JSON.parse(
    readFileSync(join(testDir, 'migrations/app', dirName, 'migration.json'), 'utf-8'),
  );
  writeMongoExtensionDescriptor(testDir, { id: 'audit', migration: dirName, headHash: to });
}

function declareAuditExtension(ctx: JourneyContext): void {
  const config = readFileSync(ctx.configPath, 'utf-8');
  const declared = config
    .replace('\nexport default', "import audit from './extension/control';\n\nexport default")
    .replace("output: 'output',", "output: 'output',\n    extensions: [audit],");
  expect(declared).toContain('extensions: [audit]');
  writeFileSync(ctx.configPath, declared, 'utf-8');
}

describe('Journey: MongoDB collections an extension declares', {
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

  async function setup() {
    databases += 1;
    const dbName = `extension_collections_${databases}`;
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(
      fixtureAppDir,
      `test-mongo-extension-collections-${Date.now()}-${databases}`,
    );
    created.add(testDir);
    const ctx = setupProject(testDir, url.toString());
    await writeAuditExtension(join(testDir, 'extension'), url.toString());
    return { ctx, db: client.db(dbName) };
  }

  /** The application and the extension with a collection each in the database, and documents in both. */
  async function setupApplied() {
    const { ctx, db } = await setup();
    declareAuditExtension(ctx);
    writeContract(ctx, USER);
    expectSuccess(await runContractEmit(ctx), 'contract emit');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'first db update');
    await db.collection('users').insertOne({ email: 'ada@example.com' });
    await db.collection('audit_events').insertOne({ tenant: 'acme' });
    const stateOf = async (name: string) => ({
      definition: await db.listCollections({ name }).toArray(),
      indexes: await db.collection(name).indexes(),
      documents: await db.collection(name).find().toArray(),
    });
    const state = async () => ({
      users: await stateOf('users'),
      auditEvents: await stateOf('audit_events'),
    });
    const before = await state();
    expect(before.auditEvents).toMatchObject({
      definition: [{ options: { validator: { $jsonSchema: expect.any(Object) } } }],
      indexes: [{ key: { _id: 1 } }, { key: { tenant: 1 } }],
      documents: [{ tenant: 'acme' }],
    });
    return { ctx, db, state, before };
  }

  it.each(['data-loss-with-consent', 'data-loss-permitted'])(
    'db update again changes nothing, under %s',
    async (dataLoss) => {
      const { ctx, db, state, before } = await setupApplied();
      await db.collection<{ _id: number; policies: object }>('prisma_config').insertOne({
        _id: 1,
        policies: {
          change: ['migrate', 'reconcile'],
          dataProtection: { dataLoss, accessWidening: 'access-widening-with-consent' },
        },
      });

      const again = await runDbUpdate(ctx, ['--no-interactive', '--json']);

      expectSuccess(again, 'second db update');
      expect(await state()).toEqual(before);
    },
  );

  it('db update still asks before it drops a collection no contract declares', async () => {
    const { ctx, db, state, before } = await setupApplied();
    await db.collection('orphans').insertOne({ name: 'left' });

    const unanswered = await runDbUpdate(ctx, ['--no-interactive', '--json']);
    expect(engineError(unanswered)).toMatchObject({
      code: 'CLI.CONSENT_REQUIRED',
      meta: { unanswered: [{ subject: 'orphans' }] },
    });

    expectSuccess(
      await runDbUpdate(ctx, ['--no-interactive', '--delete', 'orphans']),
      'db update --delete orphans',
    );
    expect(await db.listCollections({ name: 'orphans' }).toArray()).toEqual([]);
    expect(await state()).toEqual(before);
  });

  it('db init leaves the collection of a removed extension, and db update says that it drops it', async () => {
    const { ctx, db, state, before } = await setupApplied();
    const config = readFileSync(ctx.configPath, 'utf-8');
    writeFileSync(ctx.configPath, config.replace('extensions: [audit],', ''), 'utf-8');
    expectSuccess(await runContractEmit(ctx), 'contract emit without the extension');

    const initDryRun = await runDbInit(ctx, ['--no-interactive', '--dry-run']);
    expectSuccess(initDryRun, 'db init --dry-run');
    expect(initDryRun.stderr).toContain('The database objects it created stay in the database;');

    const dryRun = await runDbUpdate(ctx, ['--no-interactive', '--dry-run']);
    expectSuccess(dryRun, 'db update --dry-run');
    expect(dryRun.stderr).toContain('Drop collection audit_events');
    expect(dryRun.stderr).toContain(
      'To keep the object, declare it in your own contract first, with its indexes.',
    );
    expect(await state()).toEqual(before);

    const update = await runDbUpdate(ctx, ['--no-interactive', '--delete', 'audit_events']);
    expectSuccess(update, 'db update --delete audit_events');
    expect(update.stderr).toContain('that is listed as a drop above is gone');
    expect(update.stderr).not.toContain('The database objects it created stay');
    expect(await db.listCollections({ name: 'audit_events' }).toArray()).toEqual([]);
  });

  it('db init and db verify, with --strict too, accept both collections', async () => {
    const { ctx, db, state, before } = await setupApplied();

    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'db init');
    const verified = await runDbVerify(ctx, ['--json']);
    const strict = await runDbVerify(ctx, ['--strict', '--json']);

    expectSuccess(verified, 'db verify');
    expectSuccess(strict, 'db verify --strict');
    expect(parseJsonOutput(strict)).toMatchObject({ unclaimed: [] });
    expect(await state()).toEqual(before);

    await db.createCollection('orphans');
    const withOrphan = await runDbVerify(ctx, ['--strict', '--json']);
    expect(withOrphan.exitCode).not.toBe(0);
    expect(withOrphan.stdout).toContain('orphans');
    expect(withOrphan.stdout).not.toContain('audit_events');
  });

  it.each([
    { mode: 'plain', flags: [] },
    { mode: 'strict', flags: ['--strict'] },
  ])('db verify, $mode, fails when a collection of the extension is missing', async ({ flags }) => {
    const { ctx, db } = await setupApplied();
    await db.dropCollection('audit_events');

    const verified = await runDbVerify(ctx, [...flags, '--json']);

    expect(verified.exitCode).not.toBe(0);
    expect(parseJsonOutput(verified)).toMatchObject({
      spaces: [
        { spaceId: 'app', issues: [] },
        { spaceId: 'audit', issues: [{ path: ['audit_events'] }] },
      ],
    });
  });

  it('db update refuses to rename a collection the extension declares, and renames it once the extension is left out', async () => {
    const { ctx, db } = await setup();
    const movedEvent = AUDIT_EVENT.replace('"audit_events"', '"app_events"');
    const documentsOf = (name: string) =>
      db
        .collection(name)
        .find({}, { projection: { _id: 0 } })
        .toArray();
    writeContract(ctx, USER, AUDIT_EVENT);
    expectSuccess(await runContractEmit(ctx), 'contract emit');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'first db update');
    await db.collection('audit_events').insertOne({ tenant: 'acme' });

    const withoutExtension = readFileSync(ctx.configPath, 'utf-8');
    declareAuditExtension(ctx);
    const withExtension = readFileSync(ctx.configPath, 'utf-8');
    writeContract(ctx, USER, movedEvent);
    expectSuccess(await runContractEmit(ctx), 'contract emit with the extension');
    const refused = await runDbUpdate(ctx, ['--no-interactive', '--json']);

    expect(refused.exitCode).not.toBe(0);
    expect(refused.stdout).toContain(
      'another contract space declares collection \\"audit_events\\"',
    );
    expect(await documentsOf('audit_events')).toEqual([{ tenant: 'acme' }]);
    expect(await db.listCollections({ name: 'app_events' }).toArray()).toEqual([]);

    writeFileSync(ctx.configPath, withoutExtension, 'utf-8');
    expectSuccess(await runContractEmit(ctx), 'contract emit without the extension');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update without the extension');
    writeFileSync(ctx.configPath, withExtension, 'utf-8');
    expectSuccess(await runContractEmit(ctx), 'contract emit with the extension again');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update with the extension');

    expect(await documentsOf('app_events')).toEqual([{ tenant: 'acme' }]);
    expect(await db.listCollections({ name: 'audit_events' }).toArray()).toHaveLength(1);
    expect(await documentsOf('audit_events')).toEqual([]);
  });

  it('migration plan drops nothing when a collection moves from the application to the extension', async () => {
    const { ctx } = await setup();
    writeContract(ctx, USER, AUDIT_EVENT);
    expectSuccess(await runContractEmit(ctx), 'contract emit');
    expectSuccess(await planMigrationAndSelfEmit(ctx, ['--name', 'init']), 'first migration plan');
    declareAuditExtension(ctx);
    writeContract(ctx, USER);
    expectSuccess(await runContractEmit(ctx), 'contract emit without the model');

    const plan = await runMigrationPlan(ctx, [
      '--from',
      latestMigrationToHash(ctx),
      '--name',
      'hand-over',
      '--no-interactive',
      '--json',
    ]);

    expectSuccess(plan, 'migration plan');
    expect(parseJsonOutput(plan)).toMatchObject({ operations: [] });
  });

  describe('migrations that created a collection an extension now declares, and renamed it', () => {
    /** The application's three migrations, planned before the extension came, and the extension declared after them. */
    async function setupRenamedBeforeExtension() {
      const { ctx, db } = await setup();
      const login = `model Login {
  id     ObjectId @id @map("_id")
  tenant String
  device String

  @@map("audit_events")
}
`;
      const plan = async (name: string, ...models: readonly string[]) => {
        const from = name === 'init' ? 'empty' : latestMigrationToHash(ctx);
        writeContract(ctx, ...models);
        expectSuccess(await runContractEmit(ctx), `${name}: contract emit`);
        expectSuccess(
          await planMigrationAndSelfEmit(ctx, ['--from', from, '--name', name]),
          `${name}: migration plan`,
        );
      };
      await plan('init', USER);
      const beforeOldCreate = latestMigrationToHash(ctx);
      await plan('add-logins', USER, login);
      await plan(
        'move-logins',
        USER.replace('@unique', '@unique\n  name  String?'),
        login.replace('"audit_events"', '"app_logins"'),
      );
      declareAuditExtension(ctx);
      expectSuccess(await runContractEmit(ctx), 'contract emit with the extension');
      const planPastOldCreate = async () =>
        expectSuccess(
          await planMigrationAndSelfEmit(ctx, ['--from', beforeOldCreate, '--name', 'past-logins']),
          'migration plan past the old create',
        );
      return { ctx, db, planPastOldCreate };
    }

    /** Runs `db migrate` until it stops, and gives the application's and the extension's collection a document each. */
    async function stopAtOldCreate(ctx: JourneyContext, db: Db): Promise<void> {
      expect(engineError(await runMigrate(ctx, ['--json']))).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        summary: expect.stringContaining('collection audit_events already exists'),
      });
      await db.collection('users').insertOne({ email: 'ada@example.com' });
      await db.collection('audit_events').insertOne({ tenant: 'acme' });
    }

    async function expectDocumentsKept(db: Db): Promise<void> {
      const projection = { _id: 0 };
      expect({
        users: await db.collection('users').find({}, { projection }).toArray(),
        auditEvents: await db.collection('audit_events').find({}, { projection }).toArray(),
      }).toEqual({ users: [{ email: 'ada@example.com' }], auditEvents: [{ tenant: 'acme' }] });
    }

    it('db update moves a database on which db migrate stopped at the old create', async () => {
      const { ctx, db } = await setupRenamedBeforeExtension();
      await stopAtOldCreate(ctx, db);

      expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update');

      expectSuccess(await runDbVerify(ctx, ['--strict']), 'db verify --strict');
      await expectDocumentsKept(db);
    });

    it('a migration past the old create moves such a database with db migrate', async () => {
      const { ctx, db, planPastOldCreate } = await setupRenamedBeforeExtension();
      await stopAtOldCreate(ctx, db);

      await planPastOldCreate();
      expectSuccess(await runMigrate(ctx), 'db migrate');

      expectSuccess(await runDbVerify(ctx, ['--strict']), 'db verify --strict');
      await expectDocumentsKept(db);
    });

    it('a migration past the old create lets db migrate create a new database', async () => {
      const { ctx, planPastOldCreate } = await setupRenamedBeforeExtension();

      await planPastOldCreate();
      expectSuccess(await runMigrate(ctx), 'db migrate');

      expectSuccess(await runDbVerify(ctx, ['--strict']), 'db verify --strict');
    });
  });

  it('refuses a contract that declares a collection of the extension', async () => {
    const { ctx } = await setup();
    declareAuditExtension(ctx);
    writeContract(ctx, USER, AUDIT_EVENT);
    expectSuccess(await runContractEmit(ctx), 'contract emit');

    const refused = await runDbUpdate(ctx, ['--no-interactive', '--json']);

    expect(engineError(refused)).toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      summary: expect.stringContaining('audit_events'),
    });
  });
});
