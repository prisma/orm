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
  type Row,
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

  it('subtypes 0 and 4 in a field inside a value object: Bson, then the rewrite, then Uuid without --convert', async () => {
    const { migrateTo, verify, connect, run, mongoDb } = project();
    const users = mongoDb.collection('users');
    await migrateTo(contractWithDevice('Bytes'));
    await users.insertMany([
      { device: { serial: new UUID(ada) } },
      { device: { serial: plain(bob) } },
    ]);

    await migrateTo(contractWithDevice('Bson'));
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
    await orm.users.create({ name: 'step 1', deviceId: deviceId.buffer });
    expect(await users.countDocuments({ deviceId: plain(ada) })).toBe(2);
    await orm.users.create({ name: 'step 2', deviceId });
    const both = MongoFieldFilter.in('deviceId', [
      new MongoParamRef(deviceId),
      new MongoParamRef(deviceId.buffer),
    ]);
    const names = (rows: Row[]) => rows.map(({ name }) => name).sort();
    expect(names(await orm.users.where(both).all())).toEqual(['four', 'step 1', 'step 2', 'zero']);
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(3);

    expect(run('rewrite users deviceId')).toEqual([
      `Read 5 documents of users in database ${dbName}.`,
      'users.deviceId held before the rewrite:',
      '  2 × binary data of subtype 4 (UUID)',
      '  3 × binary data of subtype 0, 16 bytes',
      'Subtype 0 read in the usual byte order: 3 of 3 have a valid UUID version and variant. The first:',
      `  ${ada}`,
      `  ${bob}`,
      `  ${ada}`,
      'Rewrote 3 documents.',
    ]);
    expect(await users.countDocuments({ deviceId: NOT_A_UUID })).toBe(0);

    await migrateTo(contractOf('Uuid'), { convert: 'User.deviceId' });
    await verify();
    expect(names(await connect().orm.users.where({ deviceId: ada }).all())).toEqual([
      'four',
      'step 1',
      'step 2',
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

  it.each(['python', 'csharp', 'java'] as const)(
    'subtype 3 as %s wrote it, and the copies Prisma made as subtype 0: Bson keeps both, and the rewrite gives one UUID',
    async (driver) => {
      const { migrateTo, verify, connect, run, mongoDb } = project();
      const bytes = new UUID(LEGACY_BYTES[driver]).buffer;
      const old = new Binary(bytes, 3);
      await migrateTo(contractOf('Bson'));
      const users = mongoDb.collection('users');
      await users.insertMany([
        { name: 'original', deviceId: old },
        { name: 'copy', deviceId: new Binary(bytes, 0) },
      ]);

      const { orm } = connect();
      const original = orm.users.where({ name: 'original' });
      await original.updateFirst({ deviceId: (await original.first())?.['deviceId'] });
      expect((await users.findOne({ name: 'original' }))?.['deviceId']).toEqual(old);

      expect(run('rewrite users deviceId', 1).at(-1)).toContain('Nothing was rewritten.');
      expect(await users.countDocuments({ deviceId: old })).toBe(1);
      expect(run(`count users deviceId --byte-order ${driver}`).slice(-4)).toEqual([
        `Subtype 0 read in the byte order of ${driver}: 1 of 1 have a valid UUID version and variant. The first:`,
        `  ${LEGACY_UUID}`,
        `Subtype 3 read in the byte order of ${driver}: 1 of 1 have a valid UUID version and variant. The first:`,
        `  ${LEGACY_UUID}`,
      ]);
      expect(run(`rewrite users deviceId --byte-order ${driver}`)).toContain(
        'Rewrote 2 documents.',
      );

      await migrateTo(contractOf('Uuid'), { convert: 'User.deviceId' });
      await verify();
      expect(await connect().orm.users.where({ deviceId: LEGACY_UUID }).all()).toHaveLength(2);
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
