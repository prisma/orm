/**
 * Going around a MongoDB migration that one database has applied, for another database that still has to run it.
 *
 * The first database applies the `ops.json` that 8.0.1 wrote, whose filter lost a value, or whose check stops on the other database. Its files stay as they are. A new migration from the same contract takes its place on the other database, and the first one never runs that.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  migrationStatusAppSpace,
  parseJsonOutput,
  parseMigrationStatusJson,
  runContractEmit,
  runDbVerify,
  runMigrate,
  runMigrationNew,
  runMigrationPlan,
  runMigrationStatus,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { mongoQueryAstModule, writeMongoPslConfig } from '../utils/journey-workspace-helpers';

interface Event {
  _id: number;
  [field: string]: unknown;
}

const RIGHT = '{ name: /^a/, done: { $exists: false } }';
const SET_DONE = '{ $set: { done: true } }';

/** 8.0.1 wrote `{ name: undefined }` as `{}`, which selects every document. */
const LOST_VALUE = `run: () => rawUpdateMany('events', {}, ${SET_DONE})`;

/** Whether this check can be evaluated depends on the documents that its query returns. */
const STOPPING_CHECK = `check: { source: () => rawAggregate('events', [{ $match: { done: { $exists: false } } }]), filter: MongoFieldFilter.eq('owner.$ref', 'users') }, run: () => rawUpdateMany('events', ${RIGHT}, ${SET_DONE})`;

const CORRECT = `check: { source: () => rawAggregate('events', [{ $match: ${RIGHT} }]) }, run: () => rawUpdateMany('events', ${RIGHT}, ${SET_DONE})`;

/** Corrects what the lost value did. It would also remove a value that an application set on another event. */
const UNDO = `check: { source: () => rawAggregate('events', [{ $match: { name: { $not: /^a/ }, done: true } }]) }, run: () => rawUpdateMany('events', { name: { $not: /^a/ }, done: true }, { $unset: { done: '' } })`;

const transform = (invariantId: string, options: string) =>
  `dataTransform('${invariantId}', { invariantId: '${invariantId}', ${options} })`;

const contract = (fields: string) => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  name String?
${fields}

  @@map("users")
}
`;

describe('Journeys (MongoDB): going around a migration that one database has applied', {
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

  const urlOf = (dbName: string) => {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    return url.toString();
  };

  /** A project at the contract `initial`, and two databases there: `applied` and `other`. */
  const start = async () => {
    const id = Math.random().toString(36).slice(2);
    const testDir = join(fixtureAppDir, `test-mongo-go-around-${id}`);
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    const databases = { applied: `go_around_${id}`, other: `go_around_other_${id}` };
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, urlOf(databases.applied)),
      outputDir: join(testDir, 'output'),
    };
    const migrationsDir = join(testDir, 'migrations/app');

    const ok = async <T extends { exitCode: number; stdout: string; stderr: string }>(
      run: Promise<T>,
    ): Promise<T> => {
      const result = await run;
      expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
      return result;
    };
    const dirNameOf = (name: string) =>
      readdirSync(migrationsDir).find((dirName) => dirName.endsWith(`_${name}`)) ?? name;
    const nameOf = (dirName: string) => dirName.replace(/^[^_]*_/, '');
    const hashAt = (name: string): string =>
      JSON.parse(readFileSync(join(migrationsDir, dirNameOf(name), 'migration.json'), 'utf-8')).to;
    const emit = async (fields: string) => {
      writeFileSync(join(testDir, 'contract.prisma'), contract(fields), 'utf-8');
      await ok(runContractEmit(ctx));
    };
    const plan = async (name: string, from?: string) => {
      await ok(
        runMigrationPlan(ctx, ['--name', name, ...(from === undefined ? [] : ['--from', from])]),
      );
    };
    const add = async (name: string, ...operations: readonly string[]) => {
      const dir = join(migrationsDir, dirNameOf(name));
      const path = join(dir, 'migration.ts');
      const scaffold = readFileSync(path, 'utf-8');
      const module = scaffold.match(/from ['"]([^'"]*\/migration)['"]/)?.[1];
      writeFileSync(
        path,
        scaffold
          .replace(
            /^import /m,
            () =>
              `import { dataTransform, rawAggregate, rawUpdateMany } from '${module}';\nimport { MongoFieldFilter } from '${mongoQueryAstModule}';\nimport `,
          )
          .replace('return [', () => `return [\n${operations.join(',\n')},\n`),
        'utf-8',
      );
      await ok(selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]));
      return readFileSync(join(dir, 'ops.json'), 'utf-8');
    };
    const requireInvariants = (name: string, ...invariants: readonly string[]) => {
      const refs = join(migrationsDir, 'refs');
      mkdirSync(refs, { recursive: true });
      const ref = { formatVersion: 1, hash: hashAt(name), invariants };
      writeFileSync(join(refs, 'production.json'), JSON.stringify(ref), 'utf-8');
    };
    const migrate = (database: string, ...args: readonly string[]) =>
      runMigrate(ctx, ['--to', 'production', '--db', urlOf(database), '--json', ...args]);
    /** The names of the migrations that `db migrate` runs, or with `--dry-run` would run. */
    const migratedBy = async (database: string, ...args: readonly string[]) =>
      parseJsonOutput<{ migrations: { dirName: string }[] }>(
        await ok(migrate(database, ...args)),
      ).migrations.map(({ dirName }) => nameOf(dirName));
    const appliedTo = async (database: string) => {
      const status = await runMigrationStatus(ctx, [
        '--to',
        'production',
        '--db',
        urlOf(database),
        '--json',
      ]);
      return migrationStatusAppSpace(parseMigrationStatusJson(status))
        .migrations.filter(({ status }) => status === 'applied')
        .map(({ dirName }) => nameOf(dirName))
        .sort();
    };
    const eventsIn = (database: string) => client.db(database).collection<Event>('events');
    const doneIn = (database: string) => eventsIn(database).distinct('name', { done: true });
    const verify = async () => {
      for (const database of Object.values(databases)) {
        await ok(runDbVerify(ctx, ['--db', urlOf(database)]));
      }
    };

    await emit('');
    await plan('initial');
    requireInvariants('initial');
    for (const database of Object.values(databases)) {
      expect(await migratedBy(database)).toEqual(['initial']);
      await eventsIn(database).insertMany([
        { _id: 1, name: 'ann' },
        { _id: 2, name: 'bo' },
      ]);
    }
    return {
      ...databases,
      ctx,
      ok,
      hashAt,
      emit,
      plan,
      add,
      requireInvariants,
      migrate,
      migratedBy,
      appliedTo,
      eventsIn,
      doneIn,
      verify,
    };
  };

  it('a later migration exists: the new one spans both, and is the shorter route', async () => {
    const p = await start();
    await p.emit('  age Int?');
    await p.plan('old', p.hashAt('initial'));
    const stored = await p.add('old', transform('done', LOST_VALUE));
    expect(stored, 'nothing 8.0.1 could not have written').not.toContain('valueFormat');
    p.requireInvariants('old', 'done');
    expect(await p.migratedBy(p.applied)).toEqual(['old']);
    expect(await p.doneIn(p.applied)).toEqual(['ann', 'bo']);

    await p.emit('  age Int?\n  email String?');
    await p.plan('later', p.hashAt('old'));
    p.requireInvariants('later', 'done');
    expect(await p.migratedBy(p.other, '--dry-run')).toEqual(['old', 'later']);

    await p.plan('around', p.hashAt('initial'));
    expect(await p.migratedBy(p.other, '--dry-run'), 'without the data step').toEqual([
      'old',
      'later',
    ]);
    await p.add('around', transform('done', CORRECT));
    expect(await p.migratedBy(p.other, '--dry-run')).toEqual(['around']);
    expect(await p.migratedBy(p.other)).toEqual(['around']);
    expect(await p.migratedBy(p.applied)).toEqual(['later']);

    expect(await p.doneIn(p.other)).toEqual(['ann']);
    expect(await p.doneIn(p.applied), 'its data stays wrong').toEqual(['ann', 'bo']);
    expect(await p.appliedTo(p.other)).toEqual(['around', 'initial']);
    expect(await p.appliedTo(p.applied)).toEqual(['initial', 'later', 'old']);
    await p.verify();
  });

  it('the old migration stopped part way: the new one runs from there', async () => {
    const p = await start();
    await p
      .eventsIn(p.applied)
      .updateOne({ _id: 1 }, { $set: { owner: { $ref: 'users', $id: 1 } } });
    await p
      .eventsIn(p.other)
      .updateOne({ _id: 2 }, { $set: { owner: { $ref: 'files', $id: 1, $db: 'fs' } } });
    await p.emit('  age Int?');
    await p.plan('old', p.hashAt('initial'));
    await p.add('old', transform('done', STOPPING_CHECK));
    p.requireInvariants('old', 'done');
    expect(await p.migratedBy(p.applied)).toEqual(['old']);
    const stopped = await p.migrate(p.other);
    expect(stopped.exitCode).not.toBe(0);
    expect(`${stopped.stdout}\n${stopped.stderr}`).toContain('MIGRATION.OPERATION_UNSUPPORTED');
    expect(await p.doneIn(p.other)).toEqual([]);

    await p.emit('  age Int?\n  email String?');
    await p.plan('later', p.hashAt('old'));
    await p.plan('around', p.hashAt('initial'));
    await p.add('around', transform('done', CORRECT));
    p.requireInvariants('later', 'done');
    expect(await p.migratedBy(p.other)).toEqual(['around']);
    expect(await p.migratedBy(p.applied)).toEqual(['later']);
    expect(await p.doneIn(p.other)).toEqual(['ann']);
    await p.verify();
  });

  it('the old migration is the last one: a new invariant decides between equal routes', async () => {
    const p = await start();
    await p.emit('  age Int?');
    await p.plan('old', p.hashAt('initial'));
    await p.add('old', transform('done', LOST_VALUE));
    p.requireInvariants('old', 'done');
    expect(await p.migratedBy(p.applied)).toEqual(['old']);
    await p.eventsIn(p.other).insertOne({ _id: 3, name: 'cy', done: true });

    await p.plan('around', p.hashAt('initial'));
    await p.add('around', transform('done', CORRECT), transform('done-corrected', CORRECT));
    expect(await p.migratedBy(p.other, '--dry-run'), 'the older one wins').toEqual(['old']);

    p.requireInvariants('old', 'done', 'done-corrected');
    expect(await p.migratedBy(p.other, '--dry-run')).toEqual(['around']);
    const stuck = await p.migrate(p.applied);
    expect(`${stuck.stdout}\n${stuck.stderr}`).toContain('MIGRATION.NO_INVARIANT_PATH');
    await p.ok(runMigrationNew(p.ctx, ['--name', 'corrected', '--from', p.hashAt('old')]));
    await p.add('corrected', transform('done-corrected', UNDO));

    expect(await p.migratedBy(p.other)).toEqual(['around']);
    expect(await p.migratedBy(p.applied)).toEqual(['corrected']);
    expect(await p.doneIn(p.applied), 'the wrong data is corrected').toEqual(['ann']);
    expect(await p.doneIn(p.other), 'the value the application set is kept').toEqual(['ann', 'cy']);
    expect(await p.migratedBy(p.other), 'a second run').toEqual([]);
    expect(await p.appliedTo(p.applied)).toEqual(['corrected', 'initial', 'old']);
    await p.verify();
  });

  it('the old migration changes only data: the new one runs on both databases', async () => {
    const p = await start();
    await p.ok(runMigrationNew(p.ctx, ['--name', 'old', '--from', p.hashAt('initial')]));
    await p.add('old', transform('done', LOST_VALUE));
    p.requireInvariants('initial', 'done');
    expect(await p.migratedBy(p.applied)).toEqual(['old']);

    await p.ok(runMigrationNew(p.ctx, ['--name', 'around', '--from', p.hashAt('initial')]));
    await p.add('around', transform('done', CORRECT), transform('done-corrected', CORRECT));
    expect(await p.migratedBy(p.other, '--dry-run'), 'the older one wins').toEqual(['old']);

    p.requireInvariants('initial', 'done', 'done-corrected');
    expect(await p.migratedBy(p.other)).toEqual(['around']);
    expect(await p.migratedBy(p.applied)).toEqual(['around']);
    expect(await p.doneIn(p.other)).toEqual(['ann']);
    await p.verify();
  });
});
