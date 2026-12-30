/**
 * Every BSON value written in a MongoDB migration reaches the database with its type.
 *
 * Each test writes a `migration.ts`, runs it to write `ops.json`, and applies it with `db migrate`: transforms that filter by and write each BSON type, a check, a partial index and a validator that hold such values, checks that tell binary data by its subtype, a transform that stopped half way, and the refusals that write no `ops.json`.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { BSON, type Collection, type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  runContractEmit,
  runDbInit,
  runDbUpdate,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { mongoQueryAstModule, writeMongoPslConfig } from '../utils/journey-workspace-helpers';

interface NumberedDocument {
  _id: number;
  [field: string]: unknown;
}

const contract = (fields: string) => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  name String?
${fields}

  @@map("users")
}
`;

const FACTORIES = [
  'collMod',
  'createCollection',
  'createIndex',
  'dataTransform',
  'fillField',
  'rawAggregate',
  'rawUpdateMany',
];

const BSON_IMPORTS = `import { Binary, BSONRegExp, BSONSymbol, Code, Decimal128, Double, Int32, Long, MaxKey, MinKey, ObjectId, Timestamp, UUID } from 'mongodb';
import { MongoFieldFilter } from '${mongoQueryAstModule}';
`;

const {
  Binary,
  BSONSymbol,
  Code,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID,
} = BSON;

/** Each value as `migration.ts` has it, the same value for the document to match, and another of its type. */
const VALUES: ReadonlyArray<
  readonly [name: string, source: string, value: unknown, other: unknown]
> = [
  [
    'objectId',
    "new ObjectId('64b000000000000000000001')",
    new ObjectId('64b000000000000000000001'),
    new ObjectId('64b000000000000000000002'),
  ],
  ['date', "new Date('2020-01-01T00:00:00.5Z')", new Date('2020-01-01T00:00:00.5Z'), new Date(0)],
  ['earlyDate', "new Date('1969-07-20T20:17:40Z')", new Date('1969-07-20T20:17:40Z'), new Date(0)],
  [
    'long',
    "Long.fromString('9007199254740993')",
    Long.fromString('9007199254740993'),
    Long.fromString('9007199254740992'),
  ],
  ['bigint', '5n', new Long(5), new Long(6)],
  ['int32', 'new Int32(5)', new Int32(5), new Int32(6)],
  ['double', 'new Double(5)', new Double(5), new Double(6)],
  ['nan', 'Number.NaN', new Double(Number.NaN), new Double(1)],
  ['negativeZero', '-0', new Double(-0), new Double(1)],
  ['decimal', "new Decimal128('1.50')", new Decimal128('1.50'), new Decimal128('1.51')],
  ['number', '7', new Int32(7), new Int32(8)],
  ['largeNumber', '2 ** 40', new Double(2 ** 40), new Double(1)],
  [
    'binary',
    'new Binary(new Uint8Array([1, 2]), 5)',
    new Binary(new Uint8Array([1, 2]), 5),
    new Binary(new Uint8Array([1, 3]), 5),
  ],
  [
    'bytes',
    'new Uint8Array([1, 2])',
    new Binary(new Uint8Array([1, 2]), 0),
    new Binary(new Uint8Array([1, 3]), 0),
  ],
  [
    'uuid',
    "new UUID('00112233-4455-6677-8899-aabbccddeeff')",
    new UUID('00112233-4455-6677-8899-aabbccddeeff'),
    new UUID('00112233-4455-6677-8899-aabbccddeef0'),
  ],
  [
    'timestamp',
    'new Timestamp({ t: 1, i: 2 })',
    new Timestamp({ t: 1, i: 2 }),
    new Timestamp({ t: 1, i: 3 }),
  ],
  ['code', "new Code('f()')", new Code('f()'), new Code('g()')],
  [
    'codeWithScope',
    "new Code('f()', { a: new Long(1) })",
    new Code('f()', { a: new Long(1) }),
    new Code('f()', { a: new Long(2) }),
  ],
  ['symbol', "new BSONSymbol('s')", new BSONSymbol('s'), new BSONSymbol('t')],
  ['minKey', 'new MinKey()', new MinKey(), new MaxKey()],
  ['maxKey', 'new MaxKey()', new MaxKey(), new MinKey()],
];

describe('Journeys (MongoDB): BSON values in a migration', {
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

  interface Project {
    readonly ctx: JourneyContext;
    readonly db: Db;
    /** Writes and emits a contract whose model has `fields` too. */
    emitContract(fields: string): Promise<void>;
    /** Writes a migration that adds `fields` after `operations`, and runs its `migration.ts`. */
    author(
      operations: string,
      fields?: string,
    ): Promise<{
      readonly emitted: Awaited<ReturnType<typeof selfEmitMigration>>;
      readonly dir: string;
      readonly opsPath: string;
      readonly ops: () => readonly Document[];
    }>;
  }

  async function initializedProject(
    dbName: string,
    urlOptions: Readonly<Record<string, string>> = {},
  ): Promise<Project> {
    const url = new URL(replSet.getUri());
    for (const [name, value] of Object.entries(urlOptions)) url.searchParams.set(name, value);
    url.pathname = `/${dbName}`;
    const testDir = join(
      fixtureAppDir,
      `test-mongo-bson-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir: join(testDir, 'output'),
    };
    const emitContract = async (fields: string) => {
      writeFileSync(join(testDir, 'contract.prisma'), contract(fields), 'utf-8');
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, `contract emit: ${emitted.stderr}`).toBe(0);
    };
    await emitContract('');
    const initial = await runMigrationPlan(ctx, ['--name', 'initial']);
    expect(initial.exitCode, `plan initial: ${initial.stderr}`).toBe(0);
    expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
    const origin = latestMigrationToHash(ctx);

    return {
      ctx,
      db: client.db(dbName),
      emitContract,
      async author(operations, fields = '  age Int?') {
        await emitContract(fields);
        const planned = await runMigrationPlan(ctx, ['--name', 'values', '--from', origin]);
        expect(planned.exitCode, `plan: ${planned.stderr}`).toBe(0);
        const dir = join(testDir, 'migrations/app', latestMigrationDirName(ctx));
        const path = join(dir, 'migration.ts');
        const scaffold = readFileSync(path, 'utf-8');
        const imports = scaffold.match(/import \{([^}]*)\} from ['"]([^'"]*\/migration)['"];?/);
        const [importLine = '', names = '', module = ''] = imports ?? [];
        const factories = new Set([...names.split(',').map((name) => name.trim()), ...FACTORIES]);
        factories.delete('');
        writeFileSync(
          path,
          scaffold
            .replace(
              importLine,
              () => `import { ${[...factories].join(', ')} } from '${module}';\n${BSON_IMPORTS}`,
            )
            .replace('return [', () => `return [\n${operations},\n`),
          'utf-8',
        );
        const opsPath = join(dir, 'ops.json');
        rmSync(opsPath);
        const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
        return { emitted, dir, opsPath, ops: () => JSON.parse(readFileSync(opsPath, 'utf-8')) };
      },
    };
  }

  async function expectApplied(
    project: Project,
    operations: string,
    fields?: string,
  ): Promise<readonly Document[]> {
    const { emitted, ops } = await project.author(operations, fields);
    expect(emitted.exitCode, `node migration.ts: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
    const applied = await runMigrate(project.ctx);
    expect(applied.exitCode, `db migrate: ${applied.stdout}\n${applied.stderr}`).toBe(0);
    return ops();
  }

  /** The documents by their `_id`, with the BSON type of each value kept. */
  async function documentsOf(events: Collection<NumberedDocument>): Promise<unknown> {
    const documents = await events
      .find({}, { promoteValues: false, bsonRegExp: true })
      .sort({ _id: 1 })
      .toArray();
    return BSON.EJSON.serialize(documents, { relaxed: false });
  }

  it('matches and stores a value of each BSON type', async () => {
    const project = await initializedProject('bson_values');
    for (const [name, , value, other] of VALUES) {
      await project.db.collection<NumberedDocument>(`e_${name}`).insertMany([
        { _id: 1, v: value },
        { _id: 2, v: other },
      ]);
    }
    const transforms = VALUES.map(
      ([name, source]) =>
        `dataTransform('${name}', { run: () => rawUpdateMany('e_${name}', { v: ${source} }, { $set: { stored: ${source} } }) })`,
    );
    await expectApplied(project, transforms.join(',\n'));

    for (const [name, , value, other] of VALUES) {
      expect(await documentsOf(project.db.collection<NumberedDocument>(`e_${name}`)), name).toEqual(
        BSON.EJSON.serialize(
          [
            { _id: 1, v: value, stored: value },
            { _id: 2, v: other },
          ],
          { relaxed: false },
        ),
      );
    }
  });

  it('matches by a regular expression, and stores one with its options', async () => {
    const project = await initializedProject('bson_regular_expressions');
    const events = project.db.collection<NumberedDocument>('events');
    await events.insertMany([
      { _id: 1, name: 'ann\nb', at: new Date('2021-01-01T00:00:00Z') },
      { _id: 2, name: 'bo', at: new Date('2021-01-01T00:00:00Z') },
      { _id: 3, name: 'ANN', at: new Date('2019-01-01T00:00:00Z') },
    ]);
    const set = (field: string, value: string) => `{ $set: { ${field}: ${value} } }`;
    await expectApplied(
      project,
      [
        `dataTransform('literal', { run: () => rawUpdateMany('events', { name: /^a/ }, ${set('literal', '/a.b/is')}) })`,
        `dataTransform('dotAll', { run: () => rawUpdateMany('events', { name: /n.b/s }, ${set('dotAll', "new BSONRegExp('a b', 'x')")}) })`,
        `dataTransform('operators', { run: () => rawUpdateMany('events', { name: { $regex: '^a', $options: 'i' }, at: { $gt: new Date('2020-01-01T00:00:00Z') } }, ${set('operators', 'true')}) })`,
        `dataTransform('reference', { run: () => rawUpdateMany('events', { _id: 2 }, ${set('owner', "{ $ref: 'users', $id: new ObjectId('64b000000000000000000001') }")}) })`,
      ].join(',\n'),
    );
    const at = { $date: { $numberLong: '1609459200000' } };
    expect(await documentsOf(events)).toEqual([
      {
        _id: { $numberInt: '1' },
        name: 'ann\nb',
        at,
        literal: { $regularExpression: { pattern: 'a.b', options: 'is' } },
        dotAll: { $regularExpression: { pattern: 'a b', options: 'x' } },
        operators: true,
      },
      {
        _id: { $numberInt: '2' },
        name: 'bo',
        at,
        owner: { $ref: 'users', $id: { $oid: '64b000000000000000000001' } },
      },
      {
        _id: { $numberInt: '3' },
        name: 'ANN',
        at: { $date: { $numberLong: '1546300800000' } },
      },
    ]);
  });

  it('passes the checks of a transform, a partial index and a validator that hold BSON values, and skips them on a second run', async () => {
    const project = await initializedProject('bson_checks');
    const { db } = project;
    await db.collection('events').insertMany([
      { at: new Date('2021-01-01T00:00:00Z'), n: new Long(5) },
      { at: new Date('2019-01-01T00:00:00Z'), n: new Long(5) },
    ]);
    const values =
      "{ at: { $gt: new Date('2020-01-01T00:00:00Z') }, ref: new ObjectId('64b000000000000000000001'), n: { $gt: new Long(5) }, price: new Decimal128('1.50') }";
    const validator =
      "{ $nor: [{ at: new Date('1999-01-01T00:00:00Z') }, { ref: new ObjectId('64b000000000000000000009') }, { n: new Long(99) }, { price: new Decimal128('9.90') }, { name: /x y/i }, { name: new BSONRegExp('z  z', 'isx') }] }";
    const pending = "{ at: { $lt: new Date('2020-01-01T00:00:00Z') } }";
    const operations = [
      `createIndex('events', [{ field: 'n', direction: 1 }], { partialFilterExpression: ${values} })`,
      `collMod('events', { validator: ${validator} }, { checkDocuments: true })`,
      `createCollection('checked', { validator: ${validator} })`,
      `dataTransform('old', { check: { source: () => rawAggregate('events', [{ $match: ${pending} }, { $limit: 1 }]) }, run: () => rawUpdateMany('events', ${pending}, { $set: { at: new Date('2020-01-01T00:00:00Z') } }) })`,
    ].join(',\n');
    const { emitted, dir } = await project.author(
      `${operations},\ncreateIndex('events', [{ field: 'boom', direction: 1 }], { partialFilterExpression: { $where: 'no' } })`,
    );
    expect(emitted.exitCode, emitted.stderr).toBe(0);
    const stopped = await runMigrate(project.ctx);
    expect(stopped.exitCode, 'the last operation fails').not.toBe(0);
    expect(
      await db
        .collection('events')
        .countDocuments({ at: { $lt: new Date('2020-01-01T00:00:00Z') } }),
    ).toBe(0);

    rmSync(dir, { recursive: true });
    const { emitted: again } = await project.author(operations);
    expect(again.exitCode, again.stderr).toBe(0);
    await db.command({ profile: 2 });
    const finished = await runMigrate(project.ctx);
    expect(finished.exitCode, `${finished.stdout}\n${finished.stderr}`).toBe(0);
    await db.command({ profile: 0 });
    const repeated = await db
      .collection('system.profile')
      .find({
        ns: { $in: [`${db.databaseName}.events`, `${db.databaseName}.checked`] },
        $or: [
          { op: 'update' },
          { 'command.collMod': { $exists: true } },
          { 'command.create': { $exists: true } },
        ],
      })
      .toArray();
    expect(repeated).toEqual([]);
  });

  it('finishes a transform that stopped half way', async () => {
    const project = await initializedProject('bson_half_way');
    const events = project.db.collection<NumberedDocument>('events');
    const old = new Date('2019-01-01T00:00:00Z');
    await events.insertMany([
      { _id: 1, at: new Date('2020-01-01T00:00:00Z'), changes: 1 },
      { _id: 2, at: old, changes: 0 },
      { _id: 3, at: old, changes: 0 },
    ]);
    const pending = "{ at: { $lt: new Date('2020-01-01T00:00:00Z') } }";
    await expectApplied(
      project,
      `dataTransform('old', { check: { source: () => rawAggregate('events', [{ $match: ${pending} }, { $limit: 1 }]) }, run: () => rawUpdateMany('events', ${pending}, { $set: { at: new Date('2020-01-01T00:00:00Z') }, $inc: { changes: 1 } }) })`,
    );
    const at = new Date('2020-01-01T00:00:00Z');
    expect(await events.find().sort({ _id: 1 }).toArray()).toEqual([
      { _id: 1, at, changes: 1 },
      { _id: 2, at, changes: 1 },
      { _id: 3, at, changes: 1 },
    ]);
  });

  it.each([
    ['', 'bson_subtypes', {}],
    [', also with promoteBuffers in the URL', 'bson_subtypes_buffers', { promoteBuffers: 'true' }],
  ])(
    'tells the same bytes of different subtypes apart in a check%s',
    async (_name, dbName, urlOptions) => {
      const project = await initializedProject(dbName, urlOptions);
      const devices = project.db.collection<NumberedDocument>('devices');
      const uuid = new UUID('00112233-4455-6677-8899-aabbccddeeff');
      await devices.insertMany([
        { _id: 1, v: uuid },
        { _id: 2, v: new Binary(uuid.buffer, 0) },
        { _id: 3, v: new Binary(uuid.buffer, 3) },
        { _id: 4, v: new Binary(uuid.buffer, 5) },
      ]);
      const source = "new UUID('00112233-4455-6677-8899-aabbccddeeff')";
      const values: ReadonlyArray<readonly [name: string, value: string]> = [
        ['uuid', source],
        ['bytes', `new Uint8Array(${source}.buffer)`],
        ['oldUuid', `new Binary(${source}.buffer, 3)`],
        ['md5', `new Binary(${source}.buffer, 5)`],
      ];
      await expectApplied(
        project,
        values
          .map(
            ([name, value]) =>
              `dataTransform('${name}', { check: { source: () => rawAggregate('devices', [{ $match: {} }]), filter: MongoFieldFilter.eq('v', ${value}) }, run: () => rawUpdateMany('devices', { v: ${value} }, { $set: { v: '${name}' } }) })`,
          )
          .join(',\n'),
      );
      expect(await devices.find().sort({ _id: 1 }).toArray()).toEqual([
        { _id: 1, v: 'uuid' },
        { _id: 2, v: 'bytes' },
        { _id: 3, v: 'oldUuid' },
        { _id: 4, v: 'md5' },
      ]);
    },
  );

  it('fills a new required Uuid and Bytes field with values of their subtypes', async () => {
    const project = await initializedProject('bson_fill');
    const users = project.db.collection('users');
    await users.insertOne({ name: 'Ada' });
    const ops = await expectApplied(
      project,
      [
        "fillField({ collection: 'users', field: 'deviceId', value: new UUID('00112233-4455-6677-8899-aabbccddeeff') })",
        "fillField({ collection: 'users', field: 'digest', value: new Uint8Array([1, 2]) })",
      ].join(',\n'),
      '  deviceId Uuid\n  digest   Bytes',
    );
    const deviceId = { $binary: { base64: 'ABEiM0RVZneImaq7zN3u/w==', subType: '04' } };
    const digest = { $binary: { base64: 'AQI=', subType: '00' } };
    expect(ops.slice(0, 2)).toMatchObject([
      { run: [{ command: { update: [{ $set: { deviceId } }] } }] },
      { run: [{ command: { update: [{ $set: { digest } }] } }] },
    ]);
    const stored = await users.findOne({}, { projection: { _id: 0 } });
    expect(BSON.EJSON.serialize(stored ?? {}, { relaxed: false })).toEqual({
      name: 'Ada',
      deviceId,
      digest,
    });
  });

  it('stops db init and db update on a field named like a key of Extended JSON, and points at the contract', async () => {
    const project = await initializedProject('bson_field_name');
    await project.emitContract('  at String? @map("$date")');
    for (const run of [runDbInit, runDbUpdate]) {
      await project.db.dropDatabase();
      const stopped = await run(project.ctx);
      const output = `${stopped.stdout}\n${stopped.stderr}`;
      expect(stopped.exitCode, output).not.toBe(0);
      expect(output).toContain('MIGRATION.INVALID_OPERATION_ENTRY');
      expect(output).toContain('a field with the name "$date", which Prisma cannot store');
      expect(output).toContain(
        'In the contract, give the field another stored name (@map in a Prisma schema)',
      );
      expect(output).toContain('Once the contract is emitted, run the command again');
      expect(output).not.toContain('migration.ts');
    }
  });

  it.each([
    ['undefined', 'undefined', 'holds undefined', 'write the value that is missing'],
    ['a flag MongoDB has no option for', '/a/g', 'the flag "g"', 'without it'],
    ['Extended JSON', "{ $oid: '64b000000000000000000001' }", 'the key "$oid"', 'new ObjectId('],
  ])('refuses %s and writes no ops.json', async (_name, source, found, fix) => {
    const project = await initializedProject('bson_refusals');
    const { emitted, opsPath } = await project.author(
      `dataTransform('refused', { run: () => rawUpdateMany('events', { ref: ${source} }, { $set: { a: 1 } }) })`,
    );
    expect(emitted.exitCode).not.toBe(0);
    expect(existsSync(opsPath)).toBe(false);
    const output = `${emitted.stdout}\n${emitted.stderr}`;
    expect(output).toContain('MIGRATION.INVALID_OPERATION_ENTRY');
    expect(output).toContain('data_transform.refused');
    expect(output).toContain('run[0].command.filter.ref');
    expect(output).toContain(found);
    expect(output).toContain(fix);
    await project.db.dropDatabase();
  });
});
