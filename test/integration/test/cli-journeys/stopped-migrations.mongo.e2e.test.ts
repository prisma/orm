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
import {
  fixtureAppDir,
  runOnEngine as runCliOnEngine,
  writeProjectManifest,
} from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  migrationStatusAppSpace,
  parseJsonOutput,
  parseMigrationStatusJson,
  runContractEmit,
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

const FACTORIES = ['createIndex', 'dataTransform', 'rawAggregate', 'rawUpdateMany'];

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

  function urlOf(dbName: string): string {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    return url.toString();
  }

  function startProject(dbName: string): void {
    const testDir = join(
      fixtureAppDir,
      `test-mongo-stopped-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    ctx = {
      testDir,
      configPath: writeMongoPslConfig(testDir, urlOf(dbName)),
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
      `Migration "${first}" finished and is recorded, so the next run starts at migration "${second}".`,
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
    expect(shown).toContain(
      `Migration "${first}" finished and is recorded, so the next run starts at migration "${second}".`,
    );
    expect(shown).not.toMatch(/prisma\S* db sign|no contract signature/);
    expect(shown).toMatch(/prisma\S* db verify/);
  });

  it('offers db sign when a check fails on a database that has no signature', async () => {
    startProject('stopped_unsigned');
    await planMigration('initial', '', '', []);
    expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
    await planMigration('index', '\n  @@index([name])', '', ['--from', latestMigrationToHash(ctx)]);
    const db = client.db('stopped_unsigned');
    await db.collection<{ _id: string }>('prisma_signatures').deleteMany({ _id: 'app' });
    await db.collection('prisma_ledger').deleteMany({ space: 'app' });
    await db.collection('users').createIndex({ name: 1 }, { name: 'name_1', unique: true });

    const terminal = await runMigrate(ctx);

    expect(stripVTControlCharacters(`${terminal.stdout}\n${terminal.stderr}`)).toMatch(
      /no contract signature[\s\S]*db sign/,
    );
    expect((await records()).log).toEqual([]);
  });

  describe('a collection is dropped, another takes its name, and the third migration fails', () => {
    const model = (name: string, field: string, map: string) => `
model ${name} {
  id ObjectId @id @map("_id")
  ${field}

  @@map("${map}")
}
`;
    const schema = (...models: readonly string[]) => `// use prisma-8\n${models.join('')}`;

    async function plan(name: string, source: string, args: readonly string[]): Promise<string> {
      writeFileSync(join(ctx.testDir, 'contract.prisma'), source, 'utf-8');
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, `contract emit: ${emitted.stderr}`).toBe(0);
      const planned = await runMigrationPlan(ctx, ['--name', name, ...args]);
      expect(planned.exitCode, `plan ${name}: ${planned.stdout}\n${planned.stderr}`).toBe(0);
      return latestMigrationDirName(ctx);
    }

    const dbRef = (): string =>
      JSON.parse(readFileSync(join(ctx.testDir, 'migrations/app/refs/db.json'), 'utf-8')).hash;

    /** Runs the three migrations with `args` and `env`, and returns the contracts before and after the two that finish. */
    async function interrupt(
      dbName: string,
      args: readonly string[] = [],
      env: Readonly<Record<string, string>> = {},
    ) {
      startProject(dbName);
      const before = schema(model('A', 'note String', 'a'), model('B', 'total Int', 'b'));
      await plan('initial', before, []);
      const initial = latestMigrationToHash(ctx);
      expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
      expect(dbRef()).toBe(initial);
      const db = client.db(dbName);
      await db.collection('b').insertMany([{ total: 1 }, { total: 1 }]);

      const from = () => ['--from', latestMigrationToHash(ctx)];
      await plan('drop-a', schema(model('B', 'total Int', 'b')), [...from(), '--delete', 'A']);
      await plan('b-to-a', schema(model('B', 'total Int', 'a')), from());
      const reached = latestMigrationToHash(ctx);
      const failing = await plan('unique', schema(model('B', 'total Int @unique', 'a')), from());

      const stopped = await runCliOnEngine(ctx, ['db', 'migrate', ...args], { env });
      expect(stopped.exitCode).not.toBe(0);
      expect(stripVTControlCharacters(stopped.stderr)).toContain(
        `so the next run starts at migration "${failing}"`,
      );
      return { db, initial, reached, failing };
    }

    it('plans the next change from the contract that the database has reached', async () => {
      const { db, reached, failing } = await interrupt('stopped_then_planned');
      expect(dbRef()).toBe(reached);

      await rm(join(ctx.testDir, 'migrations/app', failing), { recursive: true });
      await plan('again', schema(model('B', 'total Int\n  note String?', 'a')), []);
      const finished = await runMigrate(ctx);

      expect(finished.exitCode, `db migrate: ${finished.stdout}\n${finished.stderr}`).toBe(0);
      expect(await db.collection('a').countDocuments()).toBe(2);
      expect(dbRef()).toBe(latestMigrationToHash(ctx));
    });

    it.each([
      { when: 'in CI', dbName: 'stopped_in_ci', args: () => [], env: { CI: 'true' } },
      {
        when: 'with --db',
        dbName: 'stopped_db_flag',
        args: () => ['--db', urlOf('stopped_db_flag')],
        env: {},
      },
    ])('leaves the db ref where it was $when', async ({ dbName, args, env }) => {
      const { initial } = await interrupt(dbName, args(), env);

      expect(dbRef()).toBe(initial);
    });
  });
});
