/**
 * A `db migrate` of several MongoDB migrations goes on at the one that stopped.
 *
 * The second of two pending migrations fills a field, changes the validator, and then stops. The first migration's checks no longer hold for the database the second one left, so it must not run again: the next `db migrate` starts at the second one and finishes once the cause is fixed.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  migrationStatusAppSpace,
  parseJsonOutput,
  parseMigrationStatusJson,
  runContractEmit,
  runDbSign,
  runMigrate,
  runMigrationLog,
  runMigrationPlan,
  runMigrationStatus,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const contract = (fields: string, models: string) => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  name String
${fields}

  @@map("users")
}
${models}`;

const NICKNAMES = `
model Nickname {
  id   ObjectId @id @map("_id")
  nick String?

  @@map("nicknames")
}
`;

/** Has no check, so it runs again with a copied migration, and finds nothing once `nick` is gone. */
const COPY_NICKNAMES = `
dataTransform('copy-nicknames', {
  run: () => rawAggregate('users', [
    { $match: { nick: { $exists: true } } },
    { $project: { nick: 1 } },
    { $merge: { into: 'nicknames' } },
  ]),
}),`;

const FACTORIES = ['createIndex', 'dataTransform', 'rawAggregate', 'rawUpdateMany'];

const countRun = (name: string) =>
  `dataTransform('count-${name}', { run: () => rawUpdateMany('counters', {}, { $inc: { ${name}: 1 } }) }),`;

const FILL = `
dataTransform('fill-b', {
  check: { source: () => rawAggregate('users', [{ $match: { b: { $exists: false } } }]) },
  run: () => rawUpdateMany('users', { b: { $exists: false } }, { $set: { b: 1 } }),
}),
${countRun('second')}`;

/** Stops while two users have one name. */
const UNIQUE_NAME = `createIndex('users', [{ field: 'name', direction: 1 }], { name: 'name_unique', unique: true }),`;

const FILL_THEN_STOP = `${FILL}\n${UNIQUE_NAME}`;

describe('Journeys (MongoDB): a db migrate of several migrations stops', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let ctx: JourneyContext;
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

  afterAll(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  function startProject(dbName: string): void {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(
      fixtureAppDir,
      `test-mongo-stopped-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    ctx = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir: join(testDir, 'output'),
    };
  }

  async function emitContract(fields: string, models: string): Promise<void> {
    writeFileSync(join(ctx.testDir, 'contract.prisma'), contract(fields, models), 'utf-8');
    const emitted = await runContractEmit(ctx);
    expect(emitted.exitCode, `contract emit: ${emitted.stderr}`).toBe(0);
  }

  /** Plans the change to `fields` and `models`, and adds `operations` after the planned ones, or before the planned one that starts with `before`. */
  async function planMigration(
    name: string,
    fields: string,
    operations: string,
    from: readonly string[],
    { models = '', before = '];' }: { readonly models?: string; readonly before?: string } = {},
  ): Promise<string> {
    await emitContract(fields, models);
    const planned = await runMigrationPlan(ctx, ['--name', name, ...from]);
    expect(planned.exitCode, `plan ${name}: ${planned.stderr}`).toBe(0);
    const dirName = latestMigrationDirName(ctx);
    if (operations === '') return dirName;
    const dir = join(ctx.testDir, 'migrations/app', dirName);
    const path = join(dir, 'migration.ts');
    const scaffold = readFileSync(path, 'utf-8');
    const [importLine = '', names = '', module = ''] =
      scaffold.match(/import \{([^}]*)\} from ['"]([^'"]*\/migration)['"];?/) ?? [];
    const imported = new Set([...names.split(',').map((item) => item.trim()), ...FACTORIES]);
    imported.delete('');
    const end = scaffold.lastIndexOf(before);
    expect(end, `${before} in ${scaffold}`).toBeGreaterThan(-1);
    writeFileSync(
      path,
      `${scaffold.slice(0, end)}${operations}\n${scaffold.slice(end)}`.replace(
        importLine,
        () => `import { ${[...imported].join(', ')} } from '${module}';`,
      ),
      'utf-8',
    );
    const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
    expect(emitted.exitCode, `node migration.ts: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
    return dirName;
  }

  async function records() {
    const status = await runMigrationStatus(ctx, ['--json']);
    const log = await runMigrationLog(ctx, ['--json']);
    return {
      status: Object.fromEntries(
        migrationStatusAppSpace(parseMigrationStatusJson(status)).migrations.map(
          ({ dirName, status: applied }) => [dirName, applied],
        ),
      ),
      log: parseJsonOutput<{
        readonly records: readonly { readonly spaceId: string; readonly dirName: string }[];
      }>(log)
        .records.filter(({ spaceId }) => spaceId === 'app')
        .map(({ dirName }) => dirName),
    };
  }

  it('shows the first as applied, names it in the failure, and finishes once the cause is fixed without running it again', async () => {
    startProject('stopped_migrations');
    const initial = await planMigration('initial', '', '', []);
    expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
    const db = client.db('stopped_migrations');
    await db.collection('users').insertMany([{ name: 'ada' }, { name: 'ada' }]);
    await db.collection('counters').insertOne({});
    const counts = () => db.collection('counters').findOne({}, { projection: { _id: 0 } });

    const first = await planMigration('first', '  a Int?', countRun('first'), [
      '--from',
      latestMigrationToHash(ctx),
    ]);
    const second = await planMigration('second', '  a Int?\n  b Int?', FILL_THEN_STOP, [
      '--from',
      latestMigrationToHash(ctx),
    ]);

    const stopped = await runMigrate(ctx, ['--json']);

    expect(stopped.exitCode).not.toBe(0);
    expect(engineError(stopped)?.why).toContain(
      `Migration "${first}" is recorded, so the next run starts at migration "${second}".`,
    );
    expect(await records()).toEqual({
      status: { [initial]: 'applied', [first]: 'applied', [second]: 'pending' },
      log: [initial, first],
    });

    await db.collection('users').updateOne({ name: 'ada' }, { $set: { name: 'grace' } });
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, `db migrate: ${finished.stdout}\n${finished.stderr}`).toBe(0);
    expect(await counts()).toEqual({ first: 1, second: 2 });
    expect(await records()).toEqual({
      status: { [initial]: 'applied', [first]: 'applied', [second]: 'applied' },
      log: [initial, first, second],
    });
  });

  it('runs what was written by hand in the stopped migration and the later one when both are planned again as the failure says', async () => {
    startProject('planned_again');
    const from = () => ['--from', latestMigrationToHash(ctx)];
    const initial = await planMigration('initial', '', '', []);
    expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
    const db = client.db('planned_again');
    await db.collection('users').insertMany([{ name: 'ada' }, { name: 'ada' }]);
    await db.collection('counters').insertOne({});
    const first = await planMigration('first', '  a Int?', countRun('first'), from());
    const recordedAt = latestMigrationToHash(ctx);
    const second = await planMigration('second', '  a Int?\n  b Int?', FILL_THEN_STOP, from());
    const third = await planMigration(
      'third',
      '  a Int?\n  b Int?\n  c Int?',
      countRun('third'),
      from(),
    );

    const why = engineError(await runMigrate(ctx, ['--json']))?.why ?? '';

    expect(why).toContain(
      `then run \`prisma migration plan --from ${recordedAt}\`, with the answers you gave before, such as --rename; then copy what you wrote by hand in this migration and every later one into the new migration.ts, in the same order, each operation before the one that removes or drops what it reads and after the one that makes what it needs, and run that file with node if you copied anything; then delete this migration and every later one, but not the new one; then run the command again.`,
    );

    const again = await planMigration(
      'again',
      '  a Int?\n  b Int?\n  c Int?\n  d Int?',
      `${FILL}\n${countRun('third')}`,
      ['--from', recordedAt],
    );
    for (const dirName of [second, third]) {
      await rm(join(ctx.testDir, 'migrations/app', dirName), { recursive: true });
    }
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, `db migrate: ${finished.stdout}\n${finished.stderr}`).toBe(0);
    expect(await db.collection('counters').findOne({}, { projection: { _id: 0 } })).toEqual({
      first: 1,
      second: 2,
      third: 1,
    });
    expect(await records()).toEqual({
      status: { [initial]: 'applied', [first]: 'applied', [again]: 'applied' },
      log: [initial, first, again],
    });
  });

  it('keeps what a copied transform reads when it is put before the operation that removes the field', async () => {
    startProject('planned_again_in_order');
    const from = () => ['--from', latestMigrationToHash(ctx)];
    await planMigration('initial', '  nick String?', '', []);
    expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
    const recordedAt = latestMigrationToHash(ctx);
    const db = client.db('planned_again_in_order');
    const { insertedIds } = await db.collection('users').insertMany([
      { name: 'ada', nick: 'countess' },
      { name: 'ada', nick: 'lovelace' },
    ]);
    const second = await planMigration(
      'second',
      '  nick String?',
      `${UNIQUE_NAME}\n${COPY_NICKNAMES}`,
      from(),
      { models: NICKNAMES },
    );
    const third = await planMigration('third', '', '', [...from(), '--delete', 'User.nick'], {
      models: NICKNAMES,
    });
    const documents = async () => ({
      users: await db.collection('users').find().sort({ nick: 1, _id: 1 }).toArray(),
      nicknames: await db.collection('nicknames').find().sort({ nick: 1 }).toArray(),
    });

    expect(engineError(await runMigrate(ctx, ['--json']))?.why).toContain(
      'each operation before the one that removes or drops what it reads and after the one that makes what it needs',
    );
    expect(await documents()).toEqual({
      users: [
        { _id: insertedIds[0], name: 'ada', nick: 'countess' },
        { _id: insertedIds[1], name: 'ada', nick: 'lovelace' },
      ],
      nicknames: [],
    });

    await planMigration(
      'again',
      '  d Int?',
      COPY_NICKNAMES,
      ['--from', recordedAt, '--delete', 'User.nick'],
      { models: NICKNAMES, before: 'unsetField(' },
    );
    for (const dirName of [second, third]) {
      await rm(join(ctx.testDir, 'migrations/app', dirName), { recursive: true });
    }
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, `db migrate: ${finished.stdout}\n${finished.stderr}`).toBe(0);
    expect(await documents()).toEqual({
      users: [
        { _id: insertedIds[0], name: 'ada' },
        { _id: insertedIds[1], name: 'ada' },
      ],
      nicknames: [
        { _id: insertedIds[0], nick: 'countess' },
        { _id: insertedIds[1], nick: 'lovelace' },
      ],
    });
  });

  it('lets db sign record a migration whose data transform never finished, since db sign compares only the schema', async () => {
    startProject('signed_unfinished');
    await planMigration('initial', '', '', []);
    await planMigration(
      'transform',
      '  a Int?',
      `dataTransform('unfinished', {
        check: { source: () => rawAggregate('counters', [{ $match: { done: false } }]) },
        run: () => rawUpdateMany('counters', {}, { $inc: { runs: 1 } }),
      }),`,
      ['--from', latestMigrationToHash(ctx)],
    );
    const counters = client.db('signed_unfinished').collection('counters');
    await counters.insertOne({ done: false });

    expect(engineError(await runMigrate(ctx, ['--json']))?.code).toBe('MIGRATION.POSTCHECK_FAILED');
    const signed = await runDbSign(ctx);
    const migrated = await runMigrate(ctx);

    expect({
      signed: signed.exitCode,
      migrated: migrated.exitCode,
      counters: await counters.findOne({}, { projection: { _id: 0 } }),
    }).toEqual({ signed: 0, migrated: 0, counters: { done: false, runs: 1 } });
  });

  it('advises db sign on every run for a database that is ahead and has no signature', async () => {
    startProject('ahead_without_signature');
    const from = () => ['--from', latestMigrationToHash(ctx)];
    await planMigration('initial', '', '', []);
    await planMigration('index', '\n  @@index([name])', '', from());
    await planMigration('unique', '\n  @@unique([name])', '', from());
    const applied = await runMigrate(ctx);
    expect(applied.exitCode, `db migrate: ${applied.stdout}\n${applied.stderr}`).toBe(0);
    const db = client.db('ahead_without_signature');
    const signatures = db.collection<{ _id: string }>('prisma_signatures');
    await signatures.deleteOne({ _id: 'app' });

    for (const run of ['first', 'second']) {
      const stopped = engineError(await runMigrate(ctx, ['--json']));
      expect({
        run,
        code: stopped?.code,
        signature: await signatures.findOne({ _id: 'app' }),
      }).toEqual({ run, code: 'MIGRATION.PRECHECK_FAILED', signature: null });
      expect(stopped?.why).toMatch(
        /^The database has no contract signature\. If it was set up without db migrate and already matches the contract, adopt it with db sign/,
      );
    }

    const signed = await runDbSign(ctx);
    expect(signed.exitCode, `db sign: ${signed.stdout}\n${signed.stderr}`).toBe(0);
    expect((await runMigrate(ctx)).exitCode).toBe(0);
  });
});
