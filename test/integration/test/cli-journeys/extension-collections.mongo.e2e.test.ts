/**
 * A MongoDB project whose extension has a contract of its own with a collection: `db update`, `db init`, `db verify` and `migration plan` for the application leave that collection as it is (ADR 212, "Disjoint per-space ownership").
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
  latestMigrationDirName,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runDbVerify,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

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
  writeFileSync(
    join(testDir, 'control.ts'),
    `import { contractSpaceFromJson } from '@internal/migration-tools/spaces';
import contractJson from './output/contract.json' with { type: 'json' };
import metadata from './migrations/app/${dirName}/migration.json' with { type: 'json' };
import ops from './migrations/app/${dirName}/ops.json' with { type: 'json' };

export default {
  kind: 'extension',
  id: 'audit',
  familyId: 'mongo',
  targetId: 'mongo',
  version: '0.0.1',
  contractSpace: contractSpaceFromJson({
    spaceId: 'audit',
    contractJson,
    migrations: [{ dirName: '${dirName}', metadata, ops }],
    headRef: { hash: '${to}', invariants: [] },
  }),
  create: () => ({ familyId: 'mongo', targetId: 'mongo' }),
};
`,
    'utf-8',
  );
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
      const recorded = await db
        .collection('prisma_config')
        .updateMany({}, { $set: { 'policies.dataProtection.dataLoss': dataLoss } });
      expect(recorded.matchedCount).toBe(1);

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

  it('db init and db verify, with --strict too, accept both collections', async () => {
    const { ctx, db, state, before } = await setupApplied();

    expectSuccess(await runDbInit(ctx, ['--no-interactive']), 'db init');
    const verified = await runDbVerify(ctx, ['--json']);
    const strict = await runDbVerify(ctx, ['--strict', '--json']);

    expectSuccess(verified, 'db verify');
    expectSuccess(strict, 'db verify --strict');
    expect(parseJsonOutput(verified)).toMatchObject({ unclaimed: [] });
    expect(parseJsonOutput(strict)).toMatchObject({ unclaimed: [] });
    expect(await state()).toEqual(before);

    await db.createCollection('orphans');
    const withOrphan = await runDbVerify(ctx, ['--strict', '--json']);
    expect(withOrphan.exitCode).not.toBe(0);
    expect(withOrphan.stdout).toContain('orphans');
    expect(withOrphan.stdout).not.toContain('audit_events');
  });

  it('migration plan drops nothing when a collection moves from the application to the extension', async () => {
    const { ctx } = await setup();
    writeContract(ctx, USER, AUDIT_EVENT);
    expectSuccess(await runContractEmit(ctx), 'contract emit');
    expectSuccess(await planMigrationAndSelfEmit(ctx, ['--name', 'init']), 'first migration plan');
    declareAuditExtension(ctx);
    writeContract(ctx, USER);
    expectSuccess(await runContractEmit(ctx), 'contract emit without the model');

    const plan = await runMigrationPlan(ctx, ['--name', 'hand-over', '--no-interactive', '--json']);

    expectSuccess(plan, 'migration plan');
    expect(parseJsonOutput(plan)).toMatchObject({ operations: [] });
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
