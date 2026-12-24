import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { MongoParamRef } from '@internal/mongo-value';
import { timeouts } from '@repo/test-utils';
import { Binary, type Document, Long, MongoClient, UUID } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../../utils/journey-workspace-helpers';

const SCRIPT_PATHS = {
  app: 'upgrade-instructions/pending/mongo-uuid-and-binary-subtypes/app/scripts/mongo-uuids.mjs',
} as const;

const here = dirname(fileURLToPath(import.meta.url));
const integrationPackage = join(here, '../../..');
const repoRoot = join(here, '../../../../..');
const script = join(repoRoot, SCRIPT_PATHS.app);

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
  updateFirst(data: Row): Promise<Row | null>;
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

function contractWithDevice(type: string): string {
  return `// use prisma-8

type Device {
  serial ${type}
}

model User {
  id     ObjectId @id @map("_id")
  device Device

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

  let projects = 0;

  function project() {
    projects += 1;
    const dbName = `uuids_${projects}`;
    const url = replSet.getUri(dbName);
    const testDir = join(fixtureAppDir, `test-mongo-uuid-${Date.now()}-${projects}`);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    created.push(testDir);
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      outputDir,
      configPath: writeMongoPslConfig(testDir, url),
    };
    let origin: string | undefined;
    let steps = 0;

    async function emit(psl: string): Promise<void> {
      writeFileSync(join(testDir, 'contract.prisma'), psl);
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, emitted.stderr).toBe(0);
    }

    /** Emits the contract, plans the change from the last migration, and applies it. `convert` names a field whose values are already rewritten: its data transform is deleted from the plan, as the instructions say. */
    async function migrateTo(psl: string, options: { readonly convert?: string } = {}) {
      await emit(psl);
      steps += 1;
      const planned = await runMigrationPlan(ctx, [
        ...['--name', `step-${steps}`],
        ...(origin === undefined ? [] : ['--from', origin]),
        ...(options.convert === undefined ? [] : ['--convert', options.convert]),
      ]);
      const output = `${planned.stdout}\n${planned.stderr}`;
      expect(planned.exitCode, output).toBe(0);
      const latest = latestMigrationDirName(ctx);
      if (latest === origin) return output;
      origin = latest;
      if (options.convert !== undefined) {
        const dir = join(testDir, 'migrations/app', latest);
        const file = join(dir, 'migration.ts');
        const source = readFileSync(file, 'utf-8');
        const edited = source.replace(/ {6}dataTransform\([\s\S]*?\n {6}\}\),\n/, '');
        expect(edited).not.toBe(source);
        writeFileSync(file, edited);
        const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
        expect(emitted.exitCode, `${emitted.stdout}\n${emitted.stderr}`).toBe(0);
      }
      const migrated = await runMigrate(ctx);
      expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0);
      return output;
    }

    async function verify(): Promise<void> {
      const verified = await runDbVerify(ctx);
      expect(verified.exitCode, `${verified.stdout}\n${verified.stderr}`).toBe(0);
    }

    function connect(): UntypedClient {
      const contractJson = JSON.parse(readFileSync(join(outputDir, 'contract.json'), 'utf-8'));
      return mongo({
        contract: contractFromJson(contractJson),
        mongoClient: client,
        dbName,
      } as never) as unknown as UntypedClient;
    }

    const env = { ...process.env, DATABASE_URL: url };

    /** Runs the script and returns its lines, or fails when it ends with another status. */
    function run(args: string, status = 0, databaseUrl = url): string[] {
      const result = spawnSync(process.execPath, [script, ...args.split(' ')], {
        cwd: integrationPackage,
        env: { ...env, DATABASE_URL: databaseUrl },
        encoding: 'utf-8',
      });
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(status);
      return `${result.stdout}${result.stderr}`.trimEnd().split('\n');
    }

    return { migrateTo, verify, connect, run, env, dbName, mongoDb: client.db(dbName) };
  }

  it('every value is a UUID: the field becomes Uuid, with nothing to migrate', async () => {
    const { migrateTo, verify, connect, run, dbName, mongoDb } = project();
    await migrateTo(contractOf('Bytes'));
    await mongoDb.collection('users').insertOne({ name: 'Ada', deviceId: new UUID(ada) });
    expect(run('count users deviceId')).toEqual([
      `Read 1 documents of users in database ${dbName}.`,
      'users.deviceId holds:',
      '  1 × binary data of subtype 4 (UUID)',
    ]);

    expect(await migrateTo(contractOf('Uuid'))).toContain('No changes detected');

    await verify();
    expect((await connect().orm.users.where({ deviceId: ada }).first())?.['deviceId']).toBe(ada);
  });

  it('a field inside a value object: the plan has no operation, and a warning that needs nothing', async () => {
    const { migrateTo, verify, connect, mongoDb } = project();
    await migrateTo(contractWithDevice('Bytes'));
    await mongoDb.collection('users').insertOne({ device: { serial: new UUID(ada) } });

    const output = await migrateTo(contractWithDevice('Uuid'));

    expect(output).toContain('Planned 0 operation(s)');
    expect(output).toContain('MIGRATION.DOCUMENTS_NOT_REWRITTEN');
    await verify();
    expect((await connect().orm.users.first())?.['device']).toEqual({ serial: ada });
  });

  it('subtypes 0 and 4 in a field: Bson, then the rewrite, then Uuid', async () => {
    const { migrateTo, verify, connect, run, dbName, mongoDb } = project();
    const users = mongoDb.collection('users');
    await migrateTo(contractOf('Bytes'));
    await users.insertMany([
      { name: 'four', deviceId: new UUID(ada) },
      { name: 'zero', deviceId: plain(ada) },
      { name: 'other', deviceId: plain(bob) },
    ]);

    await migrateTo(contractOf('Bson'));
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

    expect(run('rewrite users deviceId')).toEqual([
      `Read 4 documents of users in database ${dbName}.`,
      'users.deviceId held before the rewrite:',
      '  2 × binary data of subtype 4 (UUID)',
      '  2 × binary data of subtype 0, 16 bytes',
      'Rewrote 2 documents.',
    ]);
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(0);

    await migrateTo(contractOf('Uuid'), { convert: 'User.deviceId' });
    await verify();
    expect(names(await connect().orm.users.where({ deviceId: ada }).all())).toEqual([
      'four',
      'new',
      'zero',
    ]);
  });

  it('subtypes 0 and 4 in an _id: the rewrite of the _id and of what refers to it, then Uuid', async () => {
    const { migrateTo, verify, connect, run, mongoDb } = project();
    await migrateTo(contractWithIds('Bytes'));
    await mongoDb.collection<{ _id: Binary; email: string }>('users').insertMany([
      { _id: plain(ada), email: 'ada@example.com' },
      { _id: new UUID(bob), email: 'bob@example.com' },
    ]);
    await mongoDb
      .collection('sessions')
      .insertMany([{ userId: plain(ada) }, { userId: new UUID(bob) }]);

    expect(run('rewrite users _id')).toContain('Rewrote 1 documents.');
    expect(run('rewrite sessions userId')).toContain('Rewrote 1 documents.');
    expect(run('rewrite users _id')).toContain('Rewrote 0 documents.');
    await migrateTo(contractWithIds('Uuid'));
    await verify();

    expect(await connect().orm.users.include('sessions').orderBy({ id: 1 }).all()).toEqual([
      { id: ada, email: 'ada@example.com', sessions: [{ id: expect.any(String), userId: ada }] },
      { id: bob, email: 'bob@example.com', sessions: [{ id: expect.any(String), userId: bob }] },
    ]);
  });

  it.each(['_id', 'deviceId'])(
    'a UUID stored in both forms in a unique %s: nothing is written, and both documents are named',
    async (path) => {
      const { run, mongoDb } = project();
      const twins = mongoDb.collection<{ _id: unknown }>('twins');
      await twins.createIndex({ deviceId: 1 }, { unique: true, sparse: true });
      const twin = (value: Binary, n: number) => ({ _id: n, [path]: value });
      await twins.insertMany([twin(new UUID(ada), 1), twin(plain(ada), 2), twin(plain(bob), 3)]);
      const before = await twins.find().toArray();

      for (const mode of ['count', 'rewrite']) {
        const lines = run(`${mode} twins ${path}`, 1);
        expect(lines.at(-2)).toContain('stored in two documents');
        expect(lines.at(-1)).toContain(ada);
      }

      expect(await twins.find().toArray()).toEqual(before);
    },
  );

  it.each([
    ['python', '00112233-4455-6677-8899-aabbccddeeff'],
    ['csharp', '33221100-5544-7766-8899-aabbccddeeff'],
    ['java', '77665544-3322-1100-ffee-ddccbbaa9988'],
  ])(
    'subtype 3 as %s wrote it: Bson keeps it, and the rewrite gives the UUID',
    async (driver, bytes) => {
      const uuid = '00112233-4455-6677-8899-aabbccddeeff';
      const { migrateTo, verify, connect, run, mongoDb } = project();
      const old = new Binary(new UUID(bytes).buffer, 3);
      await migrateTo(contractOf('Bson'));
      const users = mongoDb.collection('users');
      await users.insertOne({ name: 'Ada', deviceId: old });

      const { orm } = connect();
      const read = await orm.users.first();
      await orm.users.where({ name: 'Ada' }).updateFirst({ deviceId: read?.['deviceId'] });
      expect((await users.findOne())?.['deviceId']).toEqual(old);

      expect(run(`count users deviceId --subtype-3 ${driver}`).at(-1)).toBe(`  ${uuid}`);
      expect(run(`rewrite users deviceId --subtype-3 ${driver}`)).toContain('Rewrote 1 documents.');
      await mongoDb.collection<{ _id: Binary }>('ids').insertOne({ _id: old });
      expect(run(`rewrite ids _id --subtype-3 ${driver}`)).toContain('Rewrote 1 documents.');
      expect(String((await mongoDb.collection('ids').findOne())?._id)).toBe(uuid);

      await migrateTo(contractOf('Uuid'), { convert: 'User.deviceId' });
      await verify();
      expect((await connect().orm.users.where({ deviceId: uuid }).first())?.['name']).toBe('Ada');
    },
  );

  it('text: the example in the scalar types page, then Uuid', async () => {
    const { migrateTo, verify, connect, env, mongoDb } = project();
    const users = mongoDb.collection('users');
    await migrateTo(contractOf('String'));
    await users.insertMany([
      { name: 'Ada', deviceId: ada },
      { name: 'Bob', deviceId: 'legacy-1' },
    ]);
    await users.insertMany(
      [
        { name: 'Cid', deviceId: plain(bob) },
        { name: 'Dee', deviceId: new Binary(new UUID(bob).buffer, 3) },
        { name: 'Eve', deviceId: new UUID(bob) },
      ],
      { bypassDocumentValidation: true },
    );
    const page = readFileSync(join(repoRoot, 'docs/reference/scalar-types.md'), 'utf-8');
    const example = /```js\n(import \{ Binary, MongoClient, UUID \}[\s\S]*?)```/.exec(page)?.[1];

    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', example ?? ''], {
      cwd: integrationPackage,
      env,
      encoding: 'utf-8',
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      expect.stringMatching(/^left as it is: .*legacy-1/),
      expect.stringMatching(/^left as it is: /),
    ]);
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(2);
    await users.deleteMany({ name: { $in: ['Bob', 'Dee'] } });

    await migrateTo(contractOf('Uuid'), { convert: 'User.deviceId' });
    await verify();
    expect((await connect().orm.users.where({ deviceId: ada }).first())?.['name']).toBe('Ada');
  });

  it('the script rewrites values in lists and embedded documents, and nothing else', async () => {
    const { run, mongoDb } = project();
    const nested = mongoDb.collection('nested');
    const old = new Binary(new UUID(ada).buffer, 3);
    const short = new Binary(new Uint8Array(3), 0);
    await nested.insertOne({
      devices: [{ ids: [plain(ada), new UUID(bob), old] }, { ids: null }, { ids: [short, 'x', 5] }],
    });
    expect(await nested.countDocuments({ 'devices.ids': NOT_A_UUID })).toBe(0);
    expect(
      await nested.countDocuments({ devices: { $elemMatch: { ids: { $elemMatch: NOT_A_UUID } } } }),
    ).toBe(1);

    expect(run('rewrite nested devices.ids').slice(1)).toEqual([
      'nested.devices.ids held before the rewrite:',
      '  1 × binary data of subtype 0, 16 bytes',
      '  1 × binary data of subtype 4 (UUID)',
      '  1 × binary data of subtype 3, 16 bytes',
      '  1 × binary data of subtype 0, 3 bytes',
      '  1 × other text',
      '  1 × not binary data (Number)',
      'Rewrote 1 documents.',
    ]);
    const [document] = await nested.find({}, { projection: { _id: 0 } }).toArray();
    expect(document).toEqual({
      devices: [
        { ids: [new UUID(ada), new UUID(bob), old] },
        { ids: null },
        { ids: [short, 'x', 5] },
      ],
    });
  });

  it.each<[string, Document]>([
    ['a date JavaScript cannot hold', { $toDate: Long.MAX_VALUE }],
    [
      'keys that look like integers',
      {
        $literal: new Map([
          ['b', 1],
          ['1', 2],
        ]),
      },
    ],
  ])(
    'the script leaves a document alone that has %s, when its _id would change',
    async (_name, value) => {
      const { run, mongoDb } = project();
      const copied = mongoDb.collection<{ _id: Binary }>('copied');
      await copied.insertOne({ _id: plain(ada) });
      await copied.updateOne({}, [{ $set: { value } }]);
      const before = await copied.find({}, { raw: true }).next();

      const lines = run('rewrite copied _id', 1);

      expect(lines).toContain('Rewrote 0 documents.');
      expect(lines.at(-2)).toContain('Left as they are: 1 documents that hold a value');
      expect(await copied.find({}, { raw: true }).next()).toEqual(before);
    },
  );

  it.each(['deviceId', '_id'])(
    'a rewrite of %s that is stopped halfway goes on when it is run again',
    async (path) => {
      const { run, env, mongoDb } = project();
      const many = mongoDb.collection('many');
      const uuids = Array.from({ length: 3000 }, () => randomUUID());
      const stored = (uuid: string): Document =>
        path === '_id' ? { _id: plain(uuid) } : { deviceId: plain(uuid) };
      await many.insertMany(uuids.map((uuid, n) => ({ ...stored(uuid), n })));
      const rewritten = () => many.countDocuments({ [path]: { $gte: new UUID('0'.repeat(32)) } });

      const child = spawn(process.execPath, [script, 'rewrite', 'many', path], {
        cwd: integrationPackage,
        env,
      });
      const closed = new Promise((resolve) => child.on('close', resolve));
      await expect.poll(rewritten, { timeout: 30_000, interval: 10 }).toBeGreaterThan(50);
      child.kill('SIGKILL');
      await closed;
      expect(await rewritten()).toBeLessThan(3000);
      expect(await many.countDocuments()).toBe(3000);

      run(`rewrite many ${path}`);

      const rows = await many.find().sort({ n: 1 }).toArray();
      expect(rows.map((row) => String(row[path]))).toEqual(uuids);
      expect(await rewritten()).toBe(3000);
    },
  );

  it('the script refuses names that match nothing, a URL without a database and a path inside _id', async () => {
    const { run, mongoDb } = project();
    await mongoDb.collection('users').insertOne({ deviceId: new UUID(ada) });

    expect(run('count users device_id', 1).at(-1)).toContain('None has a value at device_id');
    expect(run('count user deviceId', 1)[0]).toContain('Read 0 documents of user');
    expect(run('count users deviceId', 2, 'mongodb://127.0.0.1:1/?a=b')).toEqual([
      'DATABASE_URL names no database. Write it after the host: mongodb://host/database',
    ]);
    expect(run('rewrite users _id.tenant', 2)[0]).toContain('inside an _id');
  });
});
