/**
 * A `db migrate` of several MongoDB migrations goes on at the one that stopped.
 *
 * The second of two pending migrations fills a field, changes the validator, and then stops. The first migration's checks no longer hold for the database the second one left, so it must not run again: the next `db migrate` starts at the second one and finishes once the cause is fixed.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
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
  'renameCollection',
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
  ): Promise<string> {
    await emitContract(fields);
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
    expect(await counts()).toEqual({ first: 1, second: 2 });
    expect(await records()).toEqual({
      status: { [initial]: 'applied', [first]: 'applied', [second]: 'applied' },
      log: [initial, first, second],
    });
  });

  it('stops before a drop that would delete documents an unrecorded run renamed, and offers no command', async () => {
    startProject('filled_again');
    const from = () => ['--from', latestMigrationToHash(ctx)];
    await planMigration('initial', '', '', []);
    const atInitial = latestMigrationToHash(ctx);
    expect((await runMigrate(ctx)).exitCode).toBe(0);
    const db = client.db('filled_again');
    await db.collection('old').insertOne({ text: 'to be dropped' });
    await db.collection('new').insertMany([{ code: 1 }, { code: 1 }]);
    const drop = await planMigration('drop', '  a Int?', `dropCollection('old'),`, from());
    const rename = await planMigration(
      'rename',
      '  a Int?\n  b Int?',
      `renameCollection('new', 'old'),
      createIndex('old', [{ field: 'code', direction: 1 }], { name: 'code_unique', unique: true }),`,
      from(),
    );
    expect((await runMigrate(ctx)).exitCode).not.toBe(0);
    await db
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne({ _id: 'app' }, { $set: { storageHash: atInitial } });

    const json = engineError(await runMigrate(ctx, ['--json']));
    const terminal = await runMigrate(ctx);
    const shown = stripVTControlCharacters(`${terminal.stdout}\n${terminal.stderr}`);

    expect(json).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      summary: `Nothing was dropped in this contract space: migration "${drop}" would drop collection old, which may hold the documents of collection new`,
      why: expect.stringMatching(
        /an earlier db migrate that stopped may have renamed it already, and then old holds the only copy of the documents that were in new\./,
      ),
      meta: { renamingMigration: rename, databaseUnchanged: true, failingSpace: 'app' },
    });
    expect(json?.nextActions.map(({ kind }) => kind)).toEqual([
      'user-choice',
      'open-url',
      'open-url',
      'open-url',
      'user-choice',
      'user-choice',
      'user-choice',
      'user-choice',
      'user-choice',
    ]);
    for (const { command, commands } of json?.nextActions ?? []) {
      expect({ command, commands }).toEqual({ command: undefined, commands: undefined });
    }
    expect(shown).toMatch(
      /→ Look at what old holds, [^\n]*\. Until db migrate has finished, run neither db sign, except as the upgrade instructions say, [^\n]* nor db update, which can drop old[\s\S]*→ If old holds [\s\S]*→ Only if old does not hold the documents that were in new, [^\n]*: stop the application's writes to old and new, [\s\S]*: restore new, or create it empty if it held nothing[\s\S]*: see that old does not exist, and run the command again/,
    );
    expect(shown).not.toMatch(/prisma\S* db sign/);
    expect(await db.collection('old').countDocuments()).toBe(2);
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

  /** The steps an error gives, in the JSON and in the terminal. */
  async function reportedStop() {
    const json = engineError(await runMigrate(ctx, ['--json']));
    const terminal = await runMigrate(ctx);
    return {
      json,
      terminal: stripVTControlCharacters(`${terminal.stdout}\n${terminal.stderr}`),
    };
  }

  it('begins the steps with an earlier stop, and offers no command that acts on the database, when a check stops a database that an earlier run may have left unrecorded', async () => {
    startProject('ahead_of_its_signature');
    const from = () => ['--from', latestMigrationToHash(ctx)];
    await planMigration('initial', '', '', []);
    const atInitial = latestMigrationToHash(ctx);
    await planMigration('index', '\n  @@index([name])', '', from());
    await planMigration('unique', '\n  @@unique([name])', '', from());
    const applied = await runMigrate(ctx);
    expect(applied.exitCode, `db migrate: ${applied.stdout}\n${applied.stderr}`).toBe(0);
    const signatures = client
      .db('ahead_of_its_signature')
      .collection<{ _id: string; storageHash: string }>('prisma_signatures');
    const upgradeStep = expect.objectContaining({
      kind: 'open-url',
      label: expect.stringContaining('first follow "mongo-recorded-migrations"'),
    });

    await signatures.updateOne({ _id: 'app' }, { $set: { storageHash: atInitial } });
    const signed = await reportedStop();
    expect(signed.json).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringMatching(/^If db migrate of Prisma 8\.0\.1 stopped on this database/),
      meta: {
        failingSpace: 'app',
        databaseUnchanged: true,
        failedCheck: expect.objectContaining({ phase: 'precheck' }),
      },
    });
    expect(signed.json?.nextActions[0]).toEqual(upgradeStep);
    expect(signed.terminal).toMatch(/→ If db migrate of Prisma 8\.0\.1 ever stopped/);
    expect(signed.terminal).not.toContain('db sign');

    await signatures.deleteOne({ _id: 'app' });
    for (const run of ['first', 'second']) {
      const unsigned = await reportedStop();
      expect({ run, signature: await signatures.findOne({ _id: 'app' }) }).toEqual({
        run,
        signature: null,
      });
      expect(unsigned.json).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        why: expect.stringMatching(/^The database has no contract signature\. .*db sign compares/),
      });
      expect(unsigned.json?.nextActions[0]).toEqual(upgradeStep);
      expect(unsigned.terminal).toMatch(
        /→ If a db migrate ever stopped part way[\s\S]*→ If no db migrate ever stopped part way on this database, or that stop is corrected as the upgrade instructions say: if it was set up another way[^\n]*with the same --db and --config as this command/,
      );
      expect(unsigned.terminal).not.toMatch(/prisma\S* db sign/);
      for (const { command, commands } of [
        ...(signed.json?.nextActions ?? []),
        ...(unsigned.json?.nextActions ?? []),
      ]) {
        expect([command, ...(commands ?? [])].join('\n')).not.toMatch(/\bdb\b/);
      }
    }

    const adopted = await runDbSign(ctx);
    expect(adopted.exitCode, `db sign: ${adopted.stdout}\n${adopted.stderr}`).toBe(0);
    expect((await runMigrate(ctx)).exitCode).toBe(0);
  });

  it('offers no db sign after a first run that recorded a migration and then stopped at a check', async () => {
    startProject('stopped_first_run');
    const first = await planMigration(
      'initial',
      '',
      "createIndex('users', [{ field: 'name', direction: 1 }], { name: 'name_1', unique: true }),",
      [],
    );
    const second = await planMigration('index', '\n  @@index([name])', '', [
      '--from',
      latestMigrationToHash(ctx),
    ]);

    const terminal = await runMigrate(ctx);
    const shown = stripVTControlCharacters(`${terminal.stdout}\n${terminal.stderr}`);
    const signatures = client.db('stopped_first_run').collection('prisma_signatures');
    expect(shown).toContain(
      `Migration "${first}" is recorded, so the next run starts at migration "${second}". The database has a contract signature now.`,
    );
    expect(shown).toContain(
      '→ Change the database so that this holds: no index named name_1 exists on users. Then run the command again',
    );
    expect(shown).not.toMatch(/prisma\S* db sign|no contract signature/);

    await signatures.deleteOne({ _id: 'app' as never });
    await client.db('stopped_first_run').collection('users').drop();
    const json = engineError(await runMigrate(ctx, ['--json']));
    expect(json).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { failingSpace: 'app' },
    });
    expect(json?.nextActions.map(({ kind }) => kind)).toEqual([
      'user-choice',
      'edit-file',
      'run-command',
      'user-choice',
      'user-choice',
      'open-url',
    ]);
    expect(JSON.stringify(json?.nextActions)).not.toMatch(/db sign|{bin} db/);
  });

  it.each([
    {
      stopped: 'only added something',
      fields: '  a Int?\n\n  @@index([name])',
      comma: ',',
      signs: true,
    },
    {
      stopped: 'changed a validator',
      fields: '  a Int?\n  b Int?',
      comma: '',
      signs: false,
    },
  ])(
    'records the finished migrations of a run of 8.0.1 with db sign: $signs, when the migration that stopped had $stopped',
    async ({ fields, comma, signs }) => {
      const dbName = `signed_by_command_${signs}`;
      startProject(dbName);
      const db = client.db(dbName);
      const signatures = db.collection<{ _id: string; storageHash: string }>('prisma_signatures');
      const from = () => ['--from', latestMigrationToHash(ctx)];
      await planMigration('initial', '', '', []);
      const atInitial = latestMigrationToHash(ctx);
      expect((await runMigrate(ctx)).exitCode).toBe(0);
      const first = await planMigration('first', '  a Int?', countRun('first'), from());
      const atFirst = latestMigrationToHash(ctx);
      const stop = `createIndex('counters', [{ field: 'n', direction: 1 }], { name: 'n_unique', unique: true }),`;
      await planMigration('second', fields, comma + stop, from());
      const counters = db.collection('counters');
      await counters.insertMany([{ n: 1 }, { n: 1 }]);
      expect((await runMigrate(ctx)).exitCode).not.toBe(0);
      await signatures.updateOne({ _id: 'app' }, { $set: { storageHash: atInitial } });

      const signed = await runDbSign(ctx, [first, '--no-advance-ref']);

      expect({
        exitCode: signed.exitCode,
        signature: (await signatures.findOne({ _id: 'app' }))?.storageHash,
      }).toEqual({ exitCode: signs ? 0 : 2, signature: signs ? atFirst : atInitial });
      if (!signs) return;
      await counters.updateOne({ n: 1 }, { $set: { n: 2 } });
      const finished = await runMigrate(ctx);
      expect(finished.exitCode, `db migrate: ${finished.stdout}\n${finished.stderr}`).toBe(0);
      expect((await counters.findOne({}))?.['first']).toBe(1);
    },
  );
});
