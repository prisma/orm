import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { timeouts } from '@repo/test-utils';
import { Binary, BSON, type Document, Long, UUID } from 'mongodb';
import { parse } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  ada,
  bob,
  integrationPackage,
  LEGACY_BYTES,
  LEGACY_UUID,
  NOT_A_UUID,
  plain,
  projectsOnOneServer,
  script,
} from './uuid-project';

/** Inserts a document into `copied` with its one-character text `value` replaced by a byte that is not UTF-8, which the driver would refuse to write. */
async function insertInvalidText(url: string, dbName: string, document: Document): Promise<void> {
  const body = BSON.serialize({ insert: 'copied', documents: [document], $db: dbName });
  body[Buffer.from(body).indexOf('\u0002\0\0\0\u0001\0', 'latin1') + 4] = 0xff;
  const header = Buffer.alloc(21);
  header.writeInt32LE(header.length + body.length, 0);
  header.writeInt32LE(2013, 12);
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname);
  socket.write(Buffer.concat([header, body]));
  const reply: Buffer = await new Promise((resolve, reject) => {
    socket.once('data', resolve);
    socket.once('error', reject);
  });
  socket.destroy();
  expect(BSON.deserialize(reply.subarray(21))).toMatchObject({ ok: 1, n: 1 });
}

describe('the script mongo-uuids.mjs', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const project = projectsOnOneServer();

  describe.each(['_id', 'deviceId'])('a UUID stored in two forms in a unique %s', (path) => {
    it.each<[string, Binary, unknown]>([
      ['subtypes 4 and 0', new UUID(ada), plain(ada)],
      ['subtypes 3 and 0', new Binary(new UUID(ada).buffer, 3), plain(ada)],
      ['plain bytes and text', plain(ada), ada],
    ])('%s: nothing is written, and both documents are named', async (_name, one, other) => {
      const { run, mongoDb } = project();
      const twins = mongoDb.collection<{ _id: unknown }>('twins');
      await twins.createIndex({ deviceId: 1 }, { unique: true, sparse: true });
      const twin = (value: unknown, n: number) => ({ _id: n, [path]: value });
      await twins.insertMany([twin(one, 1), twin(other, 2), twin(plain(bob), 3)]);
      const before = await twins.find().toArray();

      for (const mode of ['count', 'rewrite']) {
        const lines = run(`${mode} twins ${path} --byte-order python`, 1);
        expect(lines.at(-2)).toContain('stored in two documents');
        expect(lines.at(-1)).toContain(ada);
      }

      expect(await twins.find().toArray()).toEqual(before);
    });
  });

  it('two documents are told apart by _ids that JavaScript would round to one number', async () => {
    const { run, mongoDb } = project();
    const users = mongoDb.collection<{ _id: Long; deviceId: Binary }>('users');
    await users.createIndex({ deviceId: 1 }, { unique: true });
    await users.insertMany([
      { _id: Long.fromString('9007199254740992'), deviceId: new UUID(ada) },
      { _id: Long.fromString('9007199254740993'), deviceId: plain(ada) },
    ]);

    const lines = run('rewrite users deviceId', 1);

    expect(lines.at(-2)).toContain('stored in two documents');
    expect(lines.at(-1)).toContain('9007199254740992');
    expect(lines.at(-1)).toContain('9007199254740993');
  });

  it('a unique index over two fields does not make a field named after both unique', async () => {
    const { run, mongoDb } = project();
    const users = mongoDb.collection('users');
    await users.createIndex({ a: 1, b: 1 }, { unique: true });
    await users.insertMany([
      { a: 1, b: 1, 'a,b': new UUID(ada) },
      { a: 1, b: 2, 'a,b': plain(ada) },
    ]);

    expect(run('rewrite users a,b')).toContain('Rewrote 1 documents.');
    expect(await users.countDocuments({ 'a,b': new UUID(ada) })).toBe(2);
  });

  it('a list too long for one query is searched for duplicates in parts', async () => {
    const { run, mongoDb } = project();
    const users = mongoDb.collection<{ _id: number; deviceIds: Binary[] }>('users');
    await users.createIndex({ deviceIds: 1 }, { unique: true });
    const deviceIds = Array.from({ length: 140_000 }, () => plain(randomUUID()));
    await users.insertMany([
      { _id: 1, deviceIds: [...deviceIds, plain(ada)] },
      { _id: 2, deviceIds: [new UUID(ada)] },
    ]);

    const lines = run('count users deviceIds', 1);

    expect(lines.at(-2)).toContain('stored in two documents');
    expect(lines.at(-1)).toContain(ada);
  });

  it('a partial unique index allows both forms, unless both documents are in it', async () => {
    const { run, mongoDb } = project();
    const partial = mongoDb.collection('partial');
    await partial.createIndex(
      { deviceId: 1 },
      { unique: true, partialFilterExpression: { active: true } },
    );
    await partial.insertMany([
      { active: false, deviceId: new UUID(ada) },
      { active: true, deviceId: plain(ada) },
      { active: true, deviceId: new UUID(bob) },
    ]);
    expect(run('rewrite partial deviceId')).toContain('Rewrote 1 documents.');

    await partial.insertOne({ active: true, deviceId: plain(bob) });
    const lines = run('rewrite partial deviceId', 1);

    expect(lines).toContain('Rewrote 0 documents.');
    expect(lines.at(-2)).toContain('another document already has');
  });

  it.each(['python', 'csharp', 'java'] as const)(
    'an _id of subtype 3 as %s wrote it becomes the UUID',
    async (driver) => {
      const { run, mongoDb } = project();
      const ids = mongoDb.collection<{ _id: Binary }>('ids');
      await ids.insertOne({ _id: new Binary(new UUID(LEGACY_BYTES[driver]).buffer, 3) });

      expect(run('rewrite ids _id', 1).at(-1)).toContain('Nothing was rewritten.');
      expect(run(`rewrite ids _id --byte-order ${driver}`)).toContain('Rewrote 1 documents.');

      expect(String((await ids.findOne())?._id)).toBe(LEGACY_UUID);
    },
  );

  it('plain bytes that give no valid UUID are not rewritten until the byte order is named', async () => {
    const { run, mongoDb } = project();
    const users = mongoDb.collection('users');
    const withoutVersion = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    await users.insertMany([
      { deviceId: plain(ada) },
      { deviceId: plain(LEGACY_BYTES.java) },
      { deviceId: plain(withoutVersion) },
    ]);
    const before = await users.find().toArray();

    expect(run('rewrite users deviceId', 1).at(-1)).toContain(
      'Nothing was rewritten. 2 of 3 plain values would give a UUID without a valid version',
    );
    expect(await users.find().toArray()).toEqual(before);

    expect(run('rewrite users deviceId --byte-order python')).toContain('Rewrote 3 documents.');
    expect((await users.find().toArray()).map(({ deviceId }) => String(deviceId))).toEqual([
      ada,
      LEGACY_BYTES.java,
      withoutVersion,
    ]);
  });

  it('a wrong byte order shows in how many UUIDs have a valid version and variant', async () => {
    const { run, mongoDb } = project();
    await mongoDb.collection('users').insertOne({ deviceId: plain(ada) });

    expect(run('count users deviceId').at(-2)).toContain('1 of 1 have a valid UUID version');
    expect(run('count users deviceId --byte-order java').at(-2)).toContain(
      '0 of 1 have a valid UUID version',
    );
  });

  it('the script rewrites values in lists and embedded documents, and nothing else', async () => {
    const { run, mongoDb } = project();
    const nested = mongoDb.collection('nested');
    const other = new Binary(new UUID(ada).buffer, 5);
    const short = new Binary(new Uint8Array(3), 0);
    await nested.insertOne({
      devices: [
        { ids: [plain(ada), new UUID(bob), other] },
        { ids: null },
        { ids: [short, 'x', 5] },
      ],
    });
    expect(await nested.countDocuments({ 'devices.ids': NOT_A_UUID })).toBe(0);
    expect(
      await nested.countDocuments({ devices: { $elemMatch: { ids: { $elemMatch: NOT_A_UUID } } } }),
    ).toBe(1);

    expect(run('rewrite nested devices.ids').slice(1)).toEqual([
      'nested.devices.ids held before the rewrite:',
      '  1 × binary data of subtype 0, 16 bytes',
      '  1 × binary data of subtype 4 (UUID)',
      '  1 × binary data of subtype 5, 16 bytes',
      '  1 × binary data of subtype 0, 3 bytes',
      '  1 × other text',
      '  1 × not binary data (Number)',
      'Subtype 0 read in the usual byte order: 1 of 1 have a valid UUID version and variant. The first:',
      `  ${ada}`,
      'Rewrote 1 documents.',
    ]);
    const [document] = await nested.find({}, { projection: { _id: 0 } }).toArray();
    expect(document).toEqual({
      devices: [
        { ids: [new UUID(ada), new UUID(bob), other] },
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

  it('the script names a document whose text is not valid UTF-8, and goes on to the next', async () => {
    const { run, url, dbName, mongoDb } = project();
    const copied = mongoDb.collection<{ _id: Binary }>('copied');
    await insertInvalidText(url, dbName, { _id: plain(ada), value: '\u0001' });
    await copied.insertOne({ _id: plain(bob) });

    const lines = run('rewrite copied _id', 1);

    expect(lines).toContain('Rewrote 1 documents.');
    expect(lines.at(-1)).toContain(plain(ada).toString('base64'));
    expect(await copied.countDocuments({ _id: plain(ada) })).toBe(1);
    expect(await copied.countDocuments({ _id: new UUID(bob) })).toBe(1);
  });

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

  it.each<[string, (uuid: string) => Document, Document]>([
    ['the field', (uuid) => ({ deviceId: uuid }), { deviceId: [ada, bob] }],
    ['an embedded document', (uuid) => ({ deviceId: { id: uuid } }), { deviceId: [{ id: ada }] }],
  ])(
    'a value is left alone when %s became a list after it was read',
    async (_name, document, list) => {
      const { run, env, mongoDb } = project();
      const path = 'id' in Object(document(ada)['deviceId']) ? 'deviceId.id' : 'deviceId';
      const users = mongoDb.collection('users');
      const last = 999;
      await users.insertMany(
        Array.from({ length: last + 1 }, (_, n) => ({
          n,
          ...document(n === last ? ada : randomUUID()),
        })),
      );
      const child = spawn(process.execPath, [script, 'rewrite', 'users', path], {
        cwd: integrationPackage,
        env,
      });
      const status = new Promise((resolve) => child.on('close', resolve));
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      const rewritten = () => users.countDocuments({ [path]: { $type: 'binData' } });
      await expect.poll(rewritten, { timeout: 30_000, interval: 5 }).toBeGreaterThan(0);
      child.kill('SIGSTOP');
      await users.updateOne({ n: last, [path]: ada }, { $set: list });
      child.kill('SIGCONT');

      expect(await status).toBe(1);
      expect(output).toContain('Left as they are: 1 documents that changed while this ran');
      expect(await users.findOne({ n: last })).toMatchObject(list);
      expect(run(`count users ${path}`).slice(0, 1)[0]).toContain('Read 1000 documents');
    },
  );

  it('the script says where to run it when the folder has no mongodb', () => {
    const result = spawnSync(process.execPath, [script, 'count', 'users', 'deviceId'], {
      cwd: parse(script).root,
      // pnpm sets NODE_PATH for the test run, which would find the repository's mongodb.
      env: { ...process.env, NODE_PATH: '', DATABASE_URL: 'mongodb://127.0.0.1:1/app' },
      encoding: 'utf-8',
    });

    expect({ status: result.status, stderr: result.stderr }).toEqual({
      status: 2,
      stderr:
        'The package mongodb is not installed in /. Run this script in the folder of the package that has it.\n',
    });
  });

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
