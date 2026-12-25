/**
 * A filter of a MongoDB index holds dates, ObjectIds and other BSON values.
 *
 * F1 plans and applies an index for each type, and checks which documents it holds, that `migration.ts` writes the planner's `ops.json`, and that `db verify --strict` and further plans find no difference. F2 does the same with `db update`, and changes only the type of a number. F3 replaces an index whose filter compares with the object `{ $oid: … }`, which release 8.0.1 created for an ObjectId.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { BSON, type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  expectMigrationTsReproducesOps,
  type JourneyContext,
  latestMigrationDirName,
  parseJsonOutput,
  runContractEmit,
  runDbSchema,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const { Binary, Decimal128, Long, ObjectId } = BSON;

const OID = '64b000000000000000000005';

/** Each field with its type in the schema, the value its index's filter starts at, and a document's value below and above it. */
const VALUES: ReadonlyArray<
  readonly [field: string, type: string, stored: unknown, below: unknown, above: unknown]
> = [
  ['at', 'DateTime', { $date: '2020-01-01T00:00:00Z' }, new Date(0), new Date('2021-01-01')],
  [
    'by',
    'ObjectId',
    { $oid: OID },
    new ObjectId('64b000000000000000000001'),
    new ObjectId('64b000000000000000000009'),
  ],
  [
    'total',
    'BigInt',
    { $numberLong: '9007199254740993' },
    Long.fromString('9007199254740992'),
    Long.fromString('9007199254740994'),
  ],
  ['price', 'Decimal', { $numberDecimal: '1.50' }, new Decimal128('1.49'), new Decimal128('1.51')],
  [
    'hash',
    'Bytes',
    { $binary: { base64: 'AQI=', subType: '00' } },
    new Binary(new Uint8Array([1, 1]), 0),
    new Binary(new Uint8Array([1, 3]), 0),
  ],
];

function eventsPsl(attributes: readonly string[]): string {
  return `// use prisma-8

model Event {
  id ObjectId @id @map("_id")
${VALUES.map(([field, type]) => `  ${field} ${type}?`).join('\n')}

${attributes.map((attribute) => `  ${attribute}`).join('\n')}
  @@map("events")
}
`;
}

function filteredIndex(field: string, stored: unknown, attribute = '@@index'): string {
  const filter = JSON.stringify(JSON.stringify({ [field]: { $gte: stored } }));
  return `${attribute}([${field}], filter: ${filter})`;
}

/** Values whose keys `contract.json` holds in another order than they are written in. */
const SORTED_VALUES = JSON.stringify(
  JSON.stringify({
    changedAt: { $gte: { $timestamp: { t: 1, i: 2 } } },
    name: { $eq: { $regularExpression: { pattern: '^a', options: 'i' } } },
  }),
);

const EVERY_INDEX = [
  ...VALUES.map(([field, , stored]) => filteredIndex(field, stored)),
  `@@index([by], map: "sorted_values", filter: ${SORTED_VALUES})`,
];

describe('Journeys (MongoDB): BSON values in the filter of an index', {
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
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    created.clear();
  });

  afterAll(async () => {
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  async function project(dbName: string, attributes: readonly string[]) {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(
      fixtureAppDir,
      `test-mongo-filter-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir: join(testDir, 'output'),
    };
    const emit = async (written: readonly string[]) => {
      writeFileSync(join(testDir, 'contract.prisma'), eventsPsl(written), 'utf-8');
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, `contract emit: ${emitted.stderr}`).toBe(0);
    };
    await emit(attributes);
    return { ctx, db: client.db(dbName), emit };
  }

  /** The operations `db update` would run now. */
  async function furtherUpdate(ctx: JourneyContext): Promise<readonly unknown[]> {
    const update = await runDbUpdate(ctx, ['--dry-run', '--no-interactive', '--json']);
    expect(update.exitCode, `db update --dry-run: ${update.stderr}`).toBe(0);
    return parseJsonOutput<{ operations: readonly unknown[] }>(update).operations;
  }

  async function expectNoDifference(ctx: JourneyContext): Promise<void> {
    const verified = await runDbVerify(ctx, ['--strict']);
    expect(verified.exitCode, `db verify: ${verified.stdout}\n${verified.stderr}`).toBe(0);
    expect(await furtherUpdate(ctx)).toEqual([]);
  }

  async function expectRightDocuments(db: Db): Promise<void> {
    const events = db.collection('events');
    for (const [field, , , below, above] of VALUES) {
      await events.insertMany([{ [field]: below }, { [field]: above }, { [field]: null }, {}]);
      const held = await events.find<Document>({}, { promoteValues: false }).hint(`${field}_1`);
      const values = (await held.toArray()).map((document) => document[field]);
      expect(BSON.EJSON.stringify(values), field).toBe(BSON.EJSON.stringify([above]));
    }
  }

  it('F1: migrates an index for each type', async () => {
    const { ctx, db } = await project('filter_migrate', EVERY_INDEX);
    const planned = await runMigrationPlan(ctx, ['--name', 'initial']);
    expect(planned.exitCode, planned.stderr).toBe(0);
    const dir = join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
    const source = readFileSync(join(dir, 'migration.ts'), 'utf-8');
    expect(source).toMatch(
      /import \{ [^}]*\bObjectId\b[^}]* \} from ['"]@prisma\/orm-mongo\/bson['"]/,
    );
    expect(source).toContain(`new ObjectId('${OID}')`);
    await expectMigrationTsReproducesOps(ctx, dir, 'F1');
    const migrated = await runMigrate(ctx);
    expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0);

    await expectRightDocuments(db);
    await expectNoDifference(ctx);
    const again = await runMigrationPlan(ctx, ['--from', latestMigrationDirName(ctx), '--json']);
    expect(parseJsonOutput<{ noOp: boolean }>(again).noOp).toBe(true);
  });

  it('F2: updates a database with an index for each type, and rebuilds none for another type of number', async () => {
    const { ctx, db, emit } = await project('filter_update', EVERY_INDEX);
    const updated = await runDbUpdate(ctx, ['--no-interactive']);
    expect(updated.exitCode, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    await expectRightDocuments(db);
    await expectNoDifference(ctx);

    await emit([filteredIndex('total', 5)]);
    expect((await runDbUpdate(ctx, ['--no-interactive'])).exitCode).toBe(0);
    await emit([filteredIndex('total', { $numberLong: '5' })]);
    expect(await furtherUpdate(ctx)).toEqual([]);
  });

  it('F3: reports and replaces an index that compares with an ordinary object', async () => {
    const { ctx, db, emit } = await project('filter_literal', []);
    expect((await runDbUpdate(ctx, ['--no-interactive'])).exitCode).toBe(0);
    await emit([filteredIndex('by', { $oid: OID }, '@@unique')]);
    await db
      .collection('events')
      .createIndex(
        { by: 1 },
        { name: 'by_1', unique: true, partialFilterExpression: { by: { $gte: { $oid: OID } } } },
      );

    const schema = await runDbSchema(ctx, ['--json']);
    expect(schema.stdout).toContain('$literal');
    const verified = await runDbVerify(ctx, ['--strict', '--schema-only']);
    expect(verified.exitCode, verified.stdout).not.toBe(0);
    expect(`${verified.stdout}\n${verified.stderr}`).toContain('by_1');

    const replaced = await runDbUpdate(ctx, ['--no-interactive']);
    expect(replaced.exitCode, `${replaced.stdout}\n${replaced.stderr}`).toBe(0);
    const indexes = await db.collection('events').listIndexes().toArray();
    expect(indexes.find(({ name }) => name === 'by_1')?.['partialFilterExpression']).toEqual({
      by: { $gte: new ObjectId(OID) },
    });
    await expectNoDifference(ctx);
  });
});
