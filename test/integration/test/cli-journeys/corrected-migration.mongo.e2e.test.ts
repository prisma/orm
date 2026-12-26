/**
 * Correcting a MongoDB migration that one database has applied, for another database that has not.
 *
 * The first database applies the `ops.json` that 8.0.1 wrote. Then `migration.ts` is corrected and run, which gives the migration another hash, and a later migration is planned. On the first database `db migrate` applies only the later one, and `db verify` passes. The other database applies the corrected one.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { type Collection, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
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

interface Correction {
  /** The `filter` of the write, and of the check if there is one, that gives the `ops.json` of 8.0.1. */
  readonly asStored: string;
  readonly corrected: string;
  readonly applied: { readonly before: readonly Event[]; readonly after: readonly Event[] };
  /** Written to the first database after it applied the migration. Both forms of it would change this. */
  readonly late: Event;
  readonly other: { readonly before: readonly Event[]; readonly after: readonly Event[] };
  /** What stops `db migrate` on the other database while the migration is as 8.0.1 wrote it. */
  readonly stopsWith?: string;
}

const INVARIANT = 'events-done';

const transform = (invariantId: string | undefined, options: string) =>
  `dataTransform('events', { ${invariantId === undefined ? '' : `invariantId: '${invariantId}', `}${options} })`;

/** 8.0.1 wrote `{ name: undefined }` as `{}`, which selects every document. */
const LOST_VALUE: Correction = {
  asStored: "run: () => rawUpdateMany('events', {}, { $set: { done: true } })",
  corrected: "run: () => rawUpdateMany('events', { name: /^a/ }, { $set: { done: true } })",
  applied: {
    before: [
      { _id: 1, name: 'ann' },
      { _id: 2, name: 'bo' },
    ],
    after: [
      { _id: 1, name: 'ann', done: true },
      { _id: 2, name: 'bo', done: true },
    ],
  },
  late: { _id: 3, name: 'abe' },
  other: {
    before: [
      { _id: 1, name: 'ann' },
      { _id: 2, name: 'bo' },
    ],
    after: [
      { _id: 1, name: 'ann', done: true },
      { _id: 2, name: 'bo' },
    ],
  },
};

const toUsers = { $ref: 'users', $id: 1 };
const toFiles = { $ref: 'files', $id: 1, $db: 'fs' };
const PENDING = "{ 'owner.$ref': 'users', done: { $exists: false } }";
const RUN = `run: () => rawUpdateMany('events', ${PENDING}, { $set: { done: true } })`;

/** Whether the check can be evaluated depends on the documents, so one release applies it to the first database and stops on the other. */
const STOPPING_CHECK: Correction = {
  asStored: `check: { source: () => rawAggregate('events', [{ $match: { done: { $exists: false } } }]), filter: MongoFieldFilter.eq('owner.$ref', 'users') }, ${RUN}`,
  corrected: `check: { source: () => rawAggregate('events', [{ $match: ${PENDING} }]) }, ${RUN}`,
  applied: {
    before: [{ _id: 1, owner: toUsers }],
    after: [{ _id: 1, owner: toUsers, done: true }],
  },
  late: { _id: 3, owner: toUsers },
  other: {
    before: [
      { _id: 1, owner: toFiles },
      { _id: 2, owner: toUsers },
    ],
    after: [
      { _id: 1, owner: toFiles },
      { _id: 2, owner: toUsers, done: true },
    ],
  },
  stopsWith: 'MIGRATION.OPERATION_UNSUPPORTED',
};

const contract = (fields: string) => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  name String?
${fields}

  @@map("users")
}
`;

describe('Journeys (MongoDB): correcting a migration that one database has applied', {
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

  /** The events, with a reference as the document MongoDB holds. */
  const eventsIn = (events: Collection<Event>) =>
    events
      .find()
      .sort({ _id: 1 })
      .map((event) => JSON.parse(JSON.stringify(event)))
      .toArray();

  /** A project whose migration `values` holds the transform, with a database that applies it and another that does not. */
  async function projectWith(invariant: string | undefined, onlyData: boolean) {
    const id = Math.random().toString(36).slice(2);
    const [appliedDb, otherDb] = [`corrected_${id}`, `corrected_other_${id}`];
    const testDir = join(fixtureAppDir, `test-mongo-corrected-${id}`);
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, urlOf(appliedDb)),
      outputDir: join(testDir, 'output'),
    };
    const ok = async (run: Promise<{ exitCode: number; stdout: string; stderr: string }>) => {
      const result = await run;
      expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
    };
    const emitContract = async (fields: string) => {
      writeFileSync(join(testDir, 'contract.prisma'), contract(fields), 'utf-8');
      await ok(runContractEmit(ctx));
    };
    let required = invariant;
    /** `db migrate` to a ref that requires the invariant, if there is one. */
    const migrate = (dbName: string) => {
      const refs = join(testDir, 'migrations/app/refs');
      mkdirSync(refs, { recursive: true });
      const ref = {
        formatVersion: 1,
        hash: latestMigrationToHash(ctx),
        invariants: required === undefined ? [] : [required],
      };
      writeFileSync(join(refs, 'production.json'), JSON.stringify(ref), 'utf-8');
      return runMigrate(ctx, ['--to', 'production', '--db', urlOf(dbName), '--json']);
    };
    const migratedBy = async (dbName: string) => {
      const run = await migrate(dbName);
      expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0);
      return parseJsonOutput<{ migrations: { dirName: string }[] }>(run).migrations.map(
        ({ dirName }) => dirName,
      );
    };

    await emitContract('');
    await ok(runMigrationPlan(ctx, ['--name', 'initial']));
    const initial = latestMigrationDirName(ctx);
    const origin = latestMigrationToHash(ctx);
    if (onlyData) {
      await ok(runMigrationNew(ctx, ['--name', 'values', '--from', origin]));
    } else {
      await emitContract('  age Int?');
      await ok(runMigrationPlan(ctx, ['--name', 'values', '--from', origin]));
    }
    const values = latestMigrationDirName(ctx);
    const dir = join(testDir, 'migrations/app', values);
    const migrationTs = join(dir, 'migration.ts');
    const scaffold = readFileSync(migrationTs, 'utf-8');
    const module = scaffold.match(/from ['"]([^'"]*\/migration)['"]/)?.[1];
    const write = async (source: string, invariantId = invariant) => {
      required = invariantId;
      writeFileSync(
        migrationTs,
        scaffold
          .replace(
            /^import /m,
            () =>
              `import { dataTransform, rawAggregate, rawUpdateMany } from '${module}';\nimport { MongoFieldFilter } from '${mongoQueryAstModule}';\nimport `,
          )
          .replace('return [', () => `return [\n${transform(invariantId, source)},\n`),
        'utf-8',
      );
      await ok(selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]));
      return {
        ops: readFileSync(join(dir, 'ops.json'), 'utf-8'),
        hash: JSON.parse(readFileSync(join(dir, 'migration.json'), 'utf-8')).migrationHash,
      };
    };
    const statusOf = async (dbName: string) => {
      const status = await runMigrationStatus(ctx, [
        '--to',
        'production',
        '--db',
        urlOf(dbName),
        '--json',
      ]);
      return migrationStatusAppSpace(parseMigrationStatusJson(status)).migrations.find(
        ({ dirName }) => dirName === values,
      )?.status;
    };
    return {
      appliedDb,
      otherDb,
      ctx,
      ok,
      emitContract,
      migrate,
      migratedBy,
      initial,
      values,
      write,
      statusOf,
    };
  }

  it.each([
    ['a lost value, with an invariantId', LOST_VALUE, true, false],
    ['a lost value, without an invariantId', LOST_VALUE, false, false],
    ['a lost value, in a migration that changes only data', LOST_VALUE, true, true],
    ['a check that stops db migrate, with an invariantId', STOPPING_CHECK, true, false],
    ['a check that stops db migrate, without an invariantId', STOPPING_CHECK, false, false],
  ] as const)('%s: runs nothing again', async (_name, correction, invariant, onlyData) => {
    const {
      appliedDb,
      otherDb,
      ctx,
      ok,
      emitContract,
      migrate,
      migratedBy,
      initial,
      values,
      write,
      statusOf,
    } = await projectWith(invariant ? INVARIANT : undefined, onlyData);
    const events = client.db(appliedDb).collection<Event>('events');
    const otherEvents = client.db(otherDb).collection<Event>('events');
    await events.insertMany([...correction.applied.before]);
    await otherEvents.insertMany([...correction.other.before]);

    const stored = await write(correction.asStored);
    expect(stored.ops, 'nothing 8.0.1 could not have written').not.toContain('valueFormat');
    expect(await migratedBy(appliedDb)).toEqual([initial, values]);
    expect(await eventsIn(events)).toEqual(correction.applied.after);
    expect(await statusOf(appliedDb)).toBe('applied');
    if (correction.stopsWith !== undefined) {
      const stopped = await migrate(otherDb);
      expect(stopped.exitCode).not.toBe(0);
      expect(`${stopped.stdout}\n${stopped.stderr}`).toContain(correction.stopsWith);
      expect(await eventsIn(otherEvents)).toEqual(correction.other.before);
    }

    await events.insertOne(correction.late);
    const corrected = await write(correction.corrected);
    expect(corrected.hash).not.toBe(stored.hash);
    expect(await migratedBy(appliedDb), 'before there is a later migration').toEqual([]);
    expect(await statusOf(appliedDb), 'what correcting it costs').toBeUndefined();

    await emitContract('  age Int?\n  email String?');
    await ok(runMigrationPlan(ctx, ['--name', 'later', '--from', latestMigrationToHash(ctx)]));
    const later = latestMigrationDirName(ctx);
    expect(await migratedBy(appliedDb)).toEqual([later]);
    await ok(runDbVerify(ctx));
    expect(await eventsIn(events)).toEqual([...correction.applied.after, correction.late]);
    expect(await migratedBy(appliedDb), 'a second run').toEqual([]);

    expect((await migratedBy(otherDb)).slice(-2)).toEqual([values, later]);
    await ok(runDbVerify(ctx, ['--db', urlOf(otherDb)]));
    expect(await eventsIn(otherEvents)).toEqual(correction.other.after);
  });

  it.each([
    ['runs a migration that changes only data again', true],
    ['refuses a migration that also changes the contract', false],
  ] as const)('with another invariantId, db migrate %s', async (_name, onlyData) => {
    const { appliedDb, migrate, migratedBy, initial, values, write } = await projectWith(
      INVARIANT,
      onlyData,
    );
    const { asStored, corrected, applied, late } = STOPPING_CHECK;
    const events = client.db(appliedDb).collection<Event>('events');
    await events.insertMany([...applied.before]);
    await write(asStored);
    expect(await migratedBy(appliedDb)).toEqual([initial, values]);
    await events.insertOne(late);

    await write(corrected, `${INVARIANT}-corrected`);
    if (onlyData) {
      expect(await migratedBy(appliedDb)).toEqual([values]);
      expect(await eventsIn(events)).toEqual([...applied.after, { ...late, done: true }]);
    } else {
      const refused = await migrate(appliedDb);
      expect(refused.exitCode).not.toBe(0);
      expect(`${refused.stdout}\n${refused.stderr}`).toContain('MIGRATION.NO_INVARIANT_PATH');
      expect(await eventsIn(events)).toEqual([...applied.after, late]);
    }
  });
});
