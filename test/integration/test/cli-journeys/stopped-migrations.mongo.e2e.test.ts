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
  runDbInit,
  runDbSign,
  runDbUpdate,
  runMigrate,
  runMigrationLog,
  runMigrationNew,
  runMigrationPlan,
  runMigrationStatus,
  runRef,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const contract = (fields: string) => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  name String
${fields}

  @@map("users")
}
`;

const FACTORIES = [
  'createIndex',
  'dataTransform',
  'dropCollection',
  'rawAggregate',
  'rawUpdateMany',
];

const countRun = (name: string) =>
  `dataTransform('count-${name}', { run: () => rawUpdateMany('counters', {}, { $inc: { ${name}: 1 } }) }),`;

const FILL_THEN_STOP = `
dataTransform('fill-b', {
  check: { source: () => rawAggregate('users', [{ $match: { b: { $exists: false } } }]) },
  run: () => rawUpdateMany('users', { b: { $exists: false } }, { $set: { b: 1 } }),
}),
${countRun('second')}
createIndex('users', [{ field: 'name', direction: 1 }], { name: 'name_unique', unique: true }),`;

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

  async function emitContract(fields: string): Promise<void> {
    writeFileSync(join(ctx.testDir, 'contract.prisma'), contract(fields), 'utf-8');
    const emitted = await runContractEmit(ctx);
    expect(emitted.exitCode, `contract emit: ${emitted.stderr}`).toBe(0);
  }

  /** Plans the change to `fields`, and adds `operations` after the planned ones. */
  async function planMigration(
    name: string,
    fields: string,
    operations: string,
    from: readonly string[],
    command: typeof runMigrationPlan = runMigrationPlan,
  ): Promise<string> {
    await emitContract(fields);
    const planned = await command(ctx, ['--name', name, ...from]);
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
    const end = scaffold.lastIndexOf('];');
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
    expect(await counts()).toEqual({ first: 1, second: 1 });
    expect(await records()).toEqual({
      status: { [initial]: 'applied', [first]: 'applied', [second]: 'applied' },
      log: [initial, first, second],
    });
  });

  it('refuses db sign while a data transform is unfinished, and signs once the rest was done by hand and the record is removed', async () => {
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
    const signatures = client
      .db('signed_unfinished')
      .collection<{ _id: string }>('prisma_signatures');
    const before = await signatures.find().toArray();

    const refused = await runDbSign(ctx, ['--json']);

    const error = engineError(refused);
    expect({ exitCode: refused.exitCode, code: error?.code }).toEqual({
      exitCode: 2,
      code: 'MIGRATION.UNFINISHED',
    });
    expect(error?.summary).toContain(latestMigrationDirName(ctx));
    expect(refused.stdout).toContain('$unset: { unfinishedMigration:');
    expect(refused.stdout).toContain('Only if you give the migration up');
    expect(await signatures.find().toArray()).toEqual(before);

    await counters.updateOne({}, { $set: { done: true } });
    await signatures.updateOne({ _id: 'app' }, { $unset: { unfinishedMigration: '' } });
    const signed = await runDbSign(ctx);
    const migrated = await runMigrate(ctx);

    expect({
      signed: signed.exitCode,
      migrated: migrated.exitCode,
      counters: await counters.findOne({}, { projection: { _id: 0 } }),
    }).toEqual({ signed: 0, migrated: 0, counters: { done: true, runs: 1 } });
  });

  it.each([
    { command: 'db update', run: runDbUpdate, signed: true },
    { command: 'db init', run: runDbInit, signed: false },
  ])(
    'refuses $command, a dry run too, before it asks about lost data, and lets it sign once the record is removed',
    async ({ command, run, signed }) => {
      const dbName = `no_operation_left_${command.replace(' ', '_')}`;
      startProject(dbName);
      if (signed) {
        await planMigration('initial', '', '', []);
        expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
      }
      await planMigration(
        'transform',
        '  a Int?',
        `dataTransform('unfinished', {
          check: { source: () => rawAggregate('users', [{ $collStats: { count: {} } }, { $set: { _id: 1 } }]) },
          run: () => rawUpdateMany('users', {}, { $set: { a: 1 } }),
        }),`,
        signed ? ['--from', latestMigrationToHash(ctx)] : [],
      );
      const db = client.db(dbName);
      const stopped = await runMigrate(ctx, ['--json']);
      expect(engineError(stopped)?.code, stopped.stdout).toBe('MIGRATION.POSTCHECK_FAILED');
      const signature = () =>
        db.collection<{ _id: string }>('prisma_signatures').findOne({ _id: 'app' });
      expect(await signature()).toHaveProperty('unfinishedMigration');

      await db.collection('stray').insertOne({ text: 'copy' });
      const before = await signature();

      for (const args of [['--json'], ['--dry-run', '--json']]) {
        const refused = await run(ctx, args);
        expect({ args, code: engineError(refused)?.code }).toEqual({
          args,
          code: 'MIGRATION.UNFINISHED',
        });
        expect(refused.stdout).not.toContain('--delete');
      }
      expect(await signature()).toEqual(before);

      await db.collection('stray').drop();
      await db
        .collection<{ _id: string }>('prisma_signatures')
        .updateOne({ _id: 'app' }, { $unset: { unfinishedMigration: '' } });
      const done = await run(ctx);

      expect(done.exitCode, `${command}: ${done.stdout}\n${done.stderr}`).toBe(0);
      const after = await signature();
      expect(after).toMatchObject({ storageHash: latestMigrationToHash(ctx) });
      expect(after).not.toHaveProperty('unfinishedMigration');
    },
  );

  it('refuses db sign for the unfinished migration also when the schema does not fit', async () => {
    startProject('unfinished_other_schema');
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
    await client.db('unfinished_other_schema').collection('counters').insertOne({ done: false });
    expect(engineError(await runMigrate(ctx, ['--json']))?.code).toBe('MIGRATION.POSTCHECK_FAILED');
    await emitContract('  a Int?\n  other String\n\n  @@unique([other])');

    const refused = await runDbSign(ctx, ['--json']);

    expect(engineError(refused)?.code).toBe('MIGRATION.UNFINISHED');
  });

  it('gives a stopped rebuild up with the steps of the message, and keeps what was written since', async () => {
    startProject('given_up');
    await planMigration('initial', '', '', []);
    expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
    const db = client.db('given_up');
    await db.collection('users').insertOne({ name: 'ada' });
    await db.collection('log').insertMany([{ n: 1 }, { n: 1 }]);
    await planMigration(
      'rebuild',
      '  a Int?',
      `dataTransform('copy', { run: () => rawAggregate('users', [{ $out: 'users_new' }]) }),
createIndex('log', [{ field: 'n', direction: 1 }], { name: 'n_unique', unique: true }),`,
      ['--from', latestMigrationToHash(ctx)],
    );
    expect(engineError(await runMigrate(ctx, ['--json']))?.code).toBe('MIGRATION.EXECUTION_FAILED');
    await db.collection('users').insertOne({ name: 'late' });
    const refused = await runDbUpdate(ctx, ['--json']);
    expect(engineError(refused)?.code).toBe('MIGRATION.UNFINISHED');
    const steps = [
      'Stop the writes',
      'compare the two, and copy into the copy',
      'rename the old collection to an unused name, and then the copy',
      'Remove the record',
    ].map((text) => refused.stdout.indexOf(text));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps[0]).toBeGreaterThan(refused.stdout.indexOf('which finishes the migration'));

    await db
      .collection('users')
      .aggregate([{ $merge: 'users_new' }])
      .toArray();
    await db.collection('users').rename('users_before');
    await db.collection('users_new').rename('users');
    expect(engineError(await runDbUpdate(ctx, ['--json']))?.code).toBe('MIGRATION.UNFINISHED');
    await db
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne({ _id: 'app' }, { $unset: { unfinishedMigration: '' } });
    const done = await runDbUpdate(ctx, ['--delete', 'users_before', '--delete', 'log', '--json']);

    expect(done.exitCode, `${done.stdout}\n${done.stderr}`).toBe(0);
    expect((await db.collection('users').find().toArray()).map(({ name }) => name).sort()).toEqual([
      'ada',
      'late',
    ]);
  });

  describe('at an index after a $out, with an update of the source in the next migration', () => {
    const COPY_THEN_INDEX = (invariant: string) => `
dataTransform('copy-counters', {${invariant}
  run: () => rawAggregate('counters', [{ $out: 'counters_before' }]),
}),
createIndex('log', [{ field: 'n', direction: 1 }], { name: 'n_unique', unique: true }),`;
    const MULTIPLY =
      "dataTransform('to-cents', { run: () => rawUpdateMany('counters', {}, { $mul: { price: 100 } }) }),";

    it.each([
      ['the same --to', true],
      ['the commands that the message prints', false],
    ])(
      'keeps late writes when the next command leaves the --to out, and goes on with %s',
      async (_name, sameTo) => {
        const dbName = `left_out_${sameTo}`;
        startProject(dbName);
        await planMigration('initial', '', '', []);
        expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
        const db = client.db(dbName);
        await db.collection('counters').insertOne({ price: 1 });
        await db.collection('log').insertMany([{ n: 1 }, { n: 1 }]);
        const from = () => ['--from', latestMigrationToHash(ctx)];
        const first = await planMigration(
          'first',
          '',
          COPY_THEN_INDEX(" invariantId: 'copied',"),
          from(),
          runMigrationNew,
        );
        const second = await planMigration(
          'second',
          '  a Int?',
          "dropCollection('counters'),",
          from(),
        );
        await runRef(ctx, ['set', 'production', second]);
        await runRef(ctx, ['invariant', 'add', 'production', 'copied']);
        const toProduction = ['--to', 'production', '--json'];
        expect(engineError(await runMigrate(ctx, toProduction))?.code).toBe(
          'MIGRATION.EXECUTION_FAILED',
        );
        await db.collection('log').deleteOne({ n: 1 });
        await db.collection('counters').updateOne({ price: 1 }, { $set: { price: 5 } });
        await db.collection('counters').insertOne({ price: 2 });
        const runCommands = async (why: string) => {
          const commands = [...why.matchAll(/^ {5}prisma ((?:db|migration) .*)$/gm)];
          expect(commands).toHaveLength(4);
          for (const [, command = ''] of commands) {
            const [group, , ...args] = command
              .replace('<each invariantId in its migration.ts>', 'copied')
              .split(' ');
            const done = group === 'db' ? await runMigrate(ctx, args) : await runRef(ctx, args);
            expect(done.exitCode, `${command}: ${done.stdout}\n${done.stderr}`).toBe(0);
          }
        };

        const refused = engineError(await runMigrate(ctx, ['--json']));
        expect(refused?.summary).toContain(`migration "${first}" is unfinished`);
        const why = refused?.why ?? '';
        expect(why).toContain('Compare counters with counters_before');
        await db
          .collection('counters')
          .aggregate([{ $merge: 'counters_before' }])
          .toArray();
        if (sameTo) {
          const again = engineError(await runMigrate(ctx, toProduction));
          expect(again?.summary).toContain('collection counters_before may lack documents');
          await runCommands(again?.why ?? '');
          expect((await runMigrate(ctx, toProduction)).exitCode).toBe(0);
        } else {
          await runCommands(why);
        }
        const finished = await runMigrate(ctx);
        expect(finished.exitCode, `${finished.stdout}\n${finished.stderr}`).toBe(0);

        expect(
          (await db.collection('counters_before').find().sort({ price: 1 }).toArray()).map(
            ({ price }) => price,
          ),
        ).toEqual([2, 5]);
        expect(await db.listCollections({ name: 'counters' }).toArray()).toEqual([]);
        expect((await records()).status).toMatchObject({ [first]: 'applied', [second]: 'applied' });
      },
    );

    it.each([
      ['the name of the first', false],
      ['a ref, when the first ends at the contract it starts from', true],
    ])('finishes both with the commands of the message, by %s', async (_name, sameContract) => {
      const dbName = sameContract ? 'stopped_same_contract' : 'stopped_before_next';
      startProject(dbName);
      await planMigration('initial', '', '', []);
      expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
      const db = client.db(dbName);
      await db.collection('counters').insertOne({ price: 1 });
      await db.collection('log').insertMany([{ n: 1 }, { n: 1 }]);
      const from = () => ['--from', latestMigrationToHash(ctx)];
      const first = sameContract
        ? await planMigration(
            'first',
            '',
            COPY_THEN_INDEX(" invariantId: 'copied',"),
            from(),
            runMigrationNew,
          )
        : await planMigration('first', '  a Int?', COPY_THEN_INDEX(''), from());
      const second = await planMigration('second', '  a Int?\n  b Int?', MULTIPLY, from());
      for (const args of [
        ['set', 'production', second],
        ...(sameContract ? [['invariant', 'add', 'production', 'copied']] : []),
      ]) {
        const set = await runRef(ctx, args);
        expect(set.exitCode, set.stderr).toBe(0);
      }
      const toProduction = ['--to', 'production', '--json'];
      expect(engineError(await runMigrate(ctx, toProduction))?.code).toBe(
        'MIGRATION.EXECUTION_FAILED',
      );
      await db.collection('log').deleteOne({ n: 1 });
      const late = await db.collection('counters').insertOne({ price: 2 });

      const why = engineError(await runMigrate(ctx, toProduction))?.why ?? '';
      const commands = [...why.matchAll(/^ {5}prisma ((?:db|migration) .*)$/gm)].map(
        ([, command = '']) => command,
      );
      expect(commands).toEqual(
        sameContract
          ? [
              `migration ref set unfinished ${first}`,
              'migration ref invariant add unfinished copied',
              'db migrate --to unfinished',
              'migration ref delete unfinished',
            ]
          : [`db migrate --to ${first}`],
      );
      await db.collection('counters_before').insertOne({ _id: late.insertedId, price: 2 });
      for (const command of commands) {
        const [group, verb, ...args] = command.split(' ');
        const done = group === 'db' ? await runMigrate(ctx, args) : await runRef(ctx, args);
        expect(done.exitCode, `${group} ${verb}: ${done.stdout}\n${done.stderr}`).toBe(0);
      }
      const finished = await runMigrate(ctx, toProduction);
      expect(finished.exitCode, `${finished.stdout}\n${finished.stderr}`).toBe(0);

      const prices = async (collection: string) =>
        (await db.collection(collection).find().sort({ price: 1 }).toArray()).map(
          ({ price }) => price,
        );
      expect({
        counters: await prices('counters'),
        before: await prices('counters_before'),
      }).toEqual({ counters: [100, 200], before: [1, 2] });
      expect((await records()).status).toMatchObject({ [first]: 'applied', [second]: 'applied' });
    });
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
