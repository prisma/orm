import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongo from '@internal/mongo/runtime';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { MongoParamRef } from '@internal/mongo-value';
import { timeouts } from '@repo/test-utils';
import { Binary, MongoClient, UUID } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../../utils/cli-test-helpers';
import {
  type JourneyContext,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
} from '../../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../../utils/journey-workspace-helpers';

const SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/mongo-uuid-and-binary-subtypes/app/scripts/mongo-uuids.mjs',
} as const;

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '../../../../..', SCRIPT_PATHS.app);
const integrationPackage = join(here, '../../..');

const ada = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const bob = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const plain = (text: string) => new Binary(new UUID(text).buffer, 0);
const NOT_A_UUID = {
  $ne: null,
  $not: {
    $gte: new UUID('00000000-0000-0000-0000-000000000000'),
    $lte: new UUID('ffffffff-ffff-ffff-ffff-ffffffffffff'),
  },
};

type Row = Readonly<Record<string, unknown>>;

/** The ORM over a contract the test writes, whose types are not known here. */
interface Collection {
  where(filter: unknown): Collection;
  include(relation: string): Collection;
  orderBy(order: Row): Collection;
  all(): Promise<Row[]>;
  first(): Promise<Row | null>;
  create(data: Row): Promise<Row>;
}

interface UntypedClient {
  readonly orm: { readonly users: Collection };
}

function contractOf(type: string): string {
  return `// use prisma-8

model User {
  id       ObjectId @id @map("_id")
  name     String
  deviceId ${type}

  @@map("users")
}
`;
}

function contractWithIds(type: string): string {
  return `// use prisma-8

model User {
  id       ${type} @id @map("_id")
  email    String @unique
  sessions Session[]

  @@map("users")
}

model Session {
  id     ObjectId @id @map("_id")
  userId ${type}
  user   User @relation(fields: [userId], references: [id])

  @@map("sessions")
}
`;
}

describe('the steps of mongo-bytes-reads-plain-bytes-only', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const created: string[] = [];

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = await MongoClient.connect(replSet.getUri());
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true });
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  function project(dbName: string) {
    const url = replSet.getUri(dbName);
    const testDir = join(fixtureAppDir, `test-mongo-uuid-${dbName}-${Date.now()}`);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    created.push(testDir);
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      outputDir,
      configPath: writeMongoPslConfig(testDir, url),
    };

    async function moveTo(psl: string): Promise<void> {
      writeFileSync(join(testDir, 'contract.prisma'), psl);
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, emitted.stderr).toBe(0);
      const updated = await runDbUpdate(ctx, ['--no-interactive']);
      expect(updated.exitCode, `${updated.stdout}\n${updated.stderr}`).toBe(0);
      const verified = await runDbVerify(ctx);
      expect(verified.exitCode, verified.stderr).toBe(0);
    }

    function connect(): UntypedClient {
      const contractJson = JSON.parse(readFileSync(join(outputDir, 'contract.json'), 'utf-8'));
      return mongo({
        contractJson,
        mongoClient: client,
        dbName,
      } as never) as unknown as UntypedClient;
    }

    function run(mode: 'count' | 'rewrite', collection: string, path: string, status = 0): string {
      const result = spawnSync(process.execPath, [script, mode, collection, path], {
        cwd: integrationPackage,
        env: { ...process.env, DATABASE_URL: url },
        encoding: 'utf-8',
      });
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(status);
      return result.stdout;
    }

    return { moveTo, connect, run, mongoDb: client.db(dbName) };
  }

  it('every value is a UUID: the field becomes Uuid with no document rewritten', async () => {
    const { moveTo, connect, run, mongoDb } = project('all_uuids');
    await moveTo(contractOf('Bytes'));
    await mongoDb.collection('users').insertOne({ name: 'Ada', deviceId: new UUID(ada) });
    expect(run('count', 'users', 'deviceId')).toBe(
      'users.deviceId holds:\n  1 × binary data of subtype 4 (UUID)\n',
    );

    await moveTo(contractOf('Uuid'));

    expect((await connect().orm.users.where({ deviceId: ada }).first())?.['deviceId']).toBe(ada);
  });

  it('subtypes 0 and 4 in a field: Bson, then the rewrite, then Uuid', async () => {
    const { moveTo, connect, run, mongoDb } = project('mixed');
    const users = mongoDb.collection('users');
    await moveTo(contractOf('Bytes'));
    await users.insertMany([
      { name: 'four', deviceId: new UUID(ada) },
      { name: 'zero', deviceId: plain(ada) },
      { name: 'other', deviceId: plain(bob) },
    ]);

    await moveTo(contractOf('Bson'));
    const { orm } = connect();
    const deviceId = new UUID(ada);
    await orm.users.create({ name: 'new', deviceId });
    const both = MongoFieldFilter.in('deviceId', [
      new MongoParamRef(deviceId),
      new MongoParamRef(deviceId.buffer),
    ]);
    const names = (rows: Row[]) => rows.map(({ name }) => name).sort();
    expect(names(await orm.users.where(both).all())).toEqual(['four', 'new', 'zero']);
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(2);

    expect(run('rewrite', 'users', 'deviceId')).toBe(
      'users.deviceId holds:\n  2 × binary data of subtype 4 (UUID)\n  2 × binary data of subtype 0, 16 bytes\nRewrote 2 documents.\n',
    );
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(0);

    await moveTo(contractOf('Uuid'));
    const rows = await connect().orm.users.where({ deviceId: ada }).all();
    expect(names(rows)).toEqual(['four', 'new', 'zero']);
  });

  it('subtypes 0 and 4 in an _id: the rewrite of the _id and of what refers to it, then Uuid', async () => {
    const { moveTo, connect, run, mongoDb } = project('ids');
    await moveTo(contractWithIds('Bytes'));
    await mongoDb.collection<{ _id: Binary; email: string }>('users').insertMany([
      { _id: plain(ada), email: 'ada@example.com' },
      { _id: new UUID(bob), email: 'bob@example.com' },
    ]);
    await mongoDb
      .collection('sessions')
      .insertMany([{ userId: plain(ada) }, { userId: new UUID(bob) }]);

    expect(run('rewrite', 'users', '_id')).toContain('Rewrote 1 documents.');
    expect(run('rewrite', 'sessions', 'userId')).toContain('Rewrote 1 documents.');
    expect(run('rewrite', 'users', '_id')).toContain('Rewrote 0 documents.');
    await moveTo(contractWithIds('Uuid'));

    const rows = await connect().orm.users.include('sessions').orderBy({ id: 1 }).all();
    expect(rows).toEqual([
      { id: ada, email: 'ada@example.com', sessions: [{ id: expect.any(String), userId: ada }] },
      { id: bob, email: 'bob@example.com', sessions: [{ id: expect.any(String), userId: bob }] },
    ]);
  });

  it.each(['_id', 'deviceId'])(
    'the script leaves a document whose %s another document already has as a UUID',
    async (path) => {
      const { run, mongoDb } = project(`duplicate${path}`);
      const twins = mongoDb.collection<{ _id: unknown }>('twins');
      await twins.createIndex({ deviceId: 1 }, { unique: true, sparse: true });
      const twin = (value: Binary, n: number) => ({ _id: n, [path]: value });
      await twins.insertMany([twin(new UUID(ada), 1), twin(plain(ada), 2), twin(plain(bob), 3)]);

      expect(run('rewrite', 'twins', path, 1)).toBe(
        [
          `twins.${path} holds:`,
          '  1 × binary data of subtype 4 (UUID)',
          '  2 × binary data of subtype 0, 16 bytes',
          'Rewrote 1 documents.',
          '1 documents were left as they are, because another document already has the UUID and the field is unique:',
          `  ${ada}`,
          '',
        ].join('\n'),
      );
      expect(await twins.countDocuments({ [path]: plain(ada) })).toBe(1);
      expect(await twins.countDocuments()).toBe(3);
    },
  );

  it('text: the rewrite, then Uuid', async () => {
    const { moveTo, connect, run, mongoDb } = project('text');
    await moveTo(contractOf('String'));
    await mongoDb.collection('users').insertOne({ name: 'Ada', deviceId: ada });
    expect(run('rewrite', 'users', 'deviceId')).toBe(
      'users.deviceId holds:\n  1 × text of a UUID\nRewrote 1 documents.\n',
    );

    await moveTo(contractOf('Uuid'));

    expect((await connect().orm.users.where({ deviceId: ada }).first())?.['name']).toBe('Ada');
  });

  it('the script finds and rewrites values in lists and embedded documents, and nothing else', async () => {
    const { run, mongoDb } = project('nested');
    const nested = mongoDb.collection('nested');
    const old = new Binary(new UUID(ada).buffer, 3);
    const short = new Binary(new Uint8Array(3), 0);
    await nested.insertOne({
      devices: [{ ids: [plain(ada), new UUID(bob), old] }, { ids: null }, { ids: [short, 'x', 5] }],
    });

    expect(run('rewrite', 'nested', 'devices.ids')).toBe(
      [
        'nested.devices.ids holds:',
        '  1 × binary data of subtype 0, 16 bytes',
        '  1 × binary data of subtype 4 (UUID)',
        '  1 × binary data of subtype 3, 16 bytes',
        '  1 × binary data of subtype 0, 3 bytes',
        '  1 × other text',
        '  1 × not binary data (Int32)',
        'Rewrote 1 documents.',
        '',
      ].join('\n'),
    );
    const [document] = await nested.find({}, { projection: { _id: 0 } }).toArray();
    expect(document).toEqual({
      devices: [
        { ids: [new Binary(new UUID(ada).buffer, 4), new Binary(new UUID(bob).buffer, 4), old] },
        { ids: null },
        { ids: [short, 'x', 5] },
      ],
    });
  });
});
