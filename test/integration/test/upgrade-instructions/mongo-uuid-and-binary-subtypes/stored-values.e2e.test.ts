import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { MongoParamRef } from '@internal/mongo-value';
import { timeouts } from '@repo/test-utils';
import { Binary, UUID } from 'mongodb';
import { join } from 'pathe';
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
  repoRoot,
} from './uuid-project';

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
  const project = projectsOnOneServer();

  it('every value is a UUID: the field becomes Uuid, by a migration without operations', async () => {
    const { migrateTo, verify, connect, run, dbName, mongoDb } = project();
    await migrateTo(contractOf('Bytes'));
    await mongoDb.collection('users').insertOne({ name: 'Ada', deviceId: new UUID(ada) });
    expect(run('count users deviceId')).toEqual([
      `Read 1 documents of users in database ${dbName}.`,
      'users.deviceId holds:',
      '  1 × binary data of subtype 4 (UUID)',
    ]);

    expect(await migrateTo(contractOf('Uuid'))).toContain('Planned 0 operation(s)');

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

  it('a field inside a value object that was left Bson becomes Uuid without --convert', async () => {
    const { migrateTo, verify, connect, run, mongoDb } = project();
    await migrateTo(contractWithDevice('Bson'));
    await mongoDb
      .collection('users')
      .insertMany([{ device: { serial: new UUID(ada) } }, { device: { serial: plain(bob) } }]);

    expect(run('rewrite users device.serial')).toContain('Rewrote 1 documents.');
    const output = await migrateTo(contractWithDevice('Uuid'));

    expect(output).toContain('MIGRATION.DOCUMENTS_NOT_REWRITTEN');
    await verify();
    const rows = await connect().orm.users.all();
    expect(rows.map(({ device }) => device)).toEqual([{ serial: ada }, { serial: bob }]);
  });

  it('a migration does not find plain bytes that nobody rewrote, and count does', async () => {
    const { migrateTo, connect, run, mongoDb } = project();
    await migrateTo(contractOf('Bson'));
    await mongoDb.collection('users').insertOne({ name: 'Ada', deviceId: plain(ada) });

    await migrateTo(contractOf('Uuid'), { convert: 'User.deviceId' });

    await expect(connect().orm.users.first()).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
    });
    expect(run('count users deviceId')).toContain('  1 × binary data of subtype 0, 16 bytes');
  });

  it('subtypes 0 and 4 in a field: the rewrite, then Uuid, by a migration without operations', async () => {
    const { migrateTo, verify, connect, run, dbName, mongoDb } = project();
    const users = mongoDb.collection('users');
    await migrateTo(contractOf('Bytes'));
    await users.insertMany([
      { name: 'four', deviceId: new UUID(ada) },
      { name: 'zero', deviceId: plain(ada) },
      { name: 'other', deviceId: plain(bob) },
    ]);
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(2);

    expect(run('rewrite users deviceId')).toEqual([
      `Read 3 documents of users in database ${dbName}.`,
      'users.deviceId held before the rewrite:',
      '  1 × binary data of subtype 4 (UUID)',
      '  2 × binary data of subtype 0, 16 bytes',
      'Subtype 0 read in the usual byte order: 2 of 2 have a valid UUID version and variant. The first:',
      `  ${ada}`,
      `  ${bob}`,
      'Rewrote 2 documents.',
    ]);
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(0);
    expect(run('count users deviceId').slice(2)).toEqual(['  3 × binary data of subtype 4 (UUID)']);

    expect(await migrateTo(contractOf('Uuid'))).toContain('Planned 0 operation(s)');
    await verify();
    const rows = await connect().orm.users.where({ deviceId: ada }).all();
    expect(rows.map(({ name }) => name)).toEqual(['four', 'zero']);
  });

  it('a field left Bson keeps every form, and a filter asks for each', async () => {
    const { migrateTo, connect, mongoDb } = project();
    const users = mongoDb.collection('users');
    const old = new Binary(new UUID(ada).buffer, 3);
    await migrateTo(contractOf('Bytes'));
    await users.insertMany([
      { name: 'four', deviceId: new UUID(ada) },
      { name: 'zero', deviceId: plain(ada) },
      { name: 'three', deviceId: old },
    ]);
    await migrateTo(contractOf('Bson'));
    const { orm } = connect();
    const deviceId = new UUID(ada);

    const both = orm.users.where(
      MongoFieldFilter.in('deviceId', [
        new MongoParamRef(deviceId),
        new MongoParamRef(deviceId.buffer),
      ]),
    );
    expect((await both.all()).map(({ name }) => name)).toEqual(['four', 'zero']);

    await orm.users.create({ name: 'new', deviceId });
    const byUuid = await users.find({ deviceId: new UUID(ada) }).toArray();
    expect(byUuid.map(({ name }) => name)).toEqual(['four', 'new']);
    expect((await both.all()).map(({ name }) => name)).toEqual(['four', 'zero', 'new']);

    const bytes = Buffer.from(new UUID(LEGACY_UUID).buffer);
    for (const [start, end] of [
      [0, 4],
      [4, 6],
      [6, 8],
    ]) {
      bytes.subarray(start, end).reverse();
    }
    await users.insertOne({
      name: 'csharp',
      deviceId: new Binary(new UUID(LEGACY_BYTES.csharp).buffer, 3),
    });
    await orm.users.create({ name: 'copy', deviceId: bytes });
    const inCsharpOrder = await orm.users
      .where(
        MongoFieldFilter.in(
          'deviceId',
          [new Binary(bytes, 3), bytes].map((form) => new MongoParamRef(form)),
        ),
      )
      .all();
    expect(inCsharpOrder.map(({ name }) => name)).toEqual(['csharp', 'copy']);

    const three = orm.users.where({ name: 'three' });
    await three.updateFirst({ deviceId: (await three.first())?.['deviceId'] });
    expect((await users.findOne({ name: 'three' }))?.['deviceId']).toEqual(old);
  });

  it('a relation whose _id holds only plain bytes and whose other side holds both: rewritten together, then Uuid', async () => {
    const { migrateTo, verify, connect, run, mongoDb } = project();
    await migrateTo(contractWithIds('Bytes'));
    await mongoDb.collection<{ _id: Binary; email: string }>('users').insertMany([
      { _id: plain(ada), email: 'ada@example.com' },
      { _id: plain(bob), email: 'bob@example.com' },
    ]);
    await mongoDb
      .collection('sessions')
      .insertMany([{ userId: plain(ada) }, { userId: new UUID(bob) }]);

    expect(run('rewrite users _id')).toContain('Rewrote 2 documents.');
    expect(run('rewrite sessions userId')).toContain('Rewrote 1 documents.');
    expect(run('count users _id').at(-1)).toBe('  2 × binary data of subtype 4 (UUID)');
    expect(run('count sessions userId').at(-1)).toBe('  2 × binary data of subtype 4 (UUID)');

    expect(await migrateTo(contractWithIds('Uuid'))).toContain('Planned 0 operation(s)');
    await verify();
    expect(await connect().orm.users.include('sessions').orderBy({ id: 1 }).all()).toEqual([
      { id: ada, email: 'ada@example.com', sessions: [{ id: expect.any(String), userId: ada }] },
      { id: bob, email: 'bob@example.com', sessions: [{ id: expect.any(String), userId: bob }] },
    ]);
  });

  it.each(['python', 'csharp', 'java'] as const)(
    'an _id of subtype 3 as %s wrote it, and a reference Prisma copied as plain bytes: rewritten in that order, then Uuid',
    async (driver) => {
      const { migrateTo, verify, connect, run, mongoDb } = project();
      const bytes = new UUID(LEGACY_BYTES[driver]).buffer;
      await migrateTo(contractWithIds('Bytes'));
      await mongoDb
        .collection<{ _id: Binary; email: string }>('users')
        .insertOne({ _id: new Binary(bytes, 3), email: 'ada@example.com' });
      await mongoDb.collection('sessions').insertOne({ userId: new Binary(bytes, 0) });

      expect(run('rewrite users _id', 1).at(-1)).toContain('Nothing was rewritten.');
      for (const field of ['users _id', 'sessions userId']) {
        expect(run(`count ${field} --byte-order ${driver}`).slice(-2)).toEqual([
          expect.stringContaining(`in the byte order of ${driver}: 1 of 1 have a valid UUID`),
          `  ${LEGACY_UUID}`,
        ]);
        expect(run(`rewrite ${field} --byte-order ${driver}`)).toContain('Rewrote 1 documents.');
      }

      await migrateTo(contractWithIds('Uuid'));
      await verify();
      expect(await connect().orm.users.include('sessions').all()).toMatchObject([
        { id: LEGACY_UUID, sessions: [{ userId: LEGACY_UUID }] },
      ]);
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
});
