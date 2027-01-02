/**
 * Journey (MongoDB): while MongoDB is still creating an index of the contract, `db verify` fails and `db sign` refuses, and both advise only to wait. Once the index is finished, `db sign` signs. At the end of its run, `db migrate` waits for such an index. If the index is then gone, the run fails, and its advice speaks neither of the contract nor of the migration. Once the user has created the index, the next `db migrate` signs.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import type { Db } from 'mongodb';
import stripAnsi from 'strip-ansi';
import { describe, expect, it, vi } from 'vitest';
import {
  engineError,
  latestMigrationDirName,
  runDbSchema,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import {
  begin,
  useFixture,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

const postPsl = (index: string) => `// use prisma-8

model Post {
  id   ObjectId @id @map("_id")
  slug String${index}

  @@map("posts")
}
`;

const adviceOf = (run: { readonly stdout: string }) => {
  const envelope: {
    readonly diagnostics: readonly { readonly code: string; readonly nextActions: unknown }[];
  } = JSON.parse(run.stdout);
  return envelope.diagnostics
    .filter(({ code }) => code === 'CONTRACT.SCHEMA_VERIFICATION_FAILED')
    .map(({ nextActions }) => nextActions);
};

const wait = (verb: string) => ({
  kind: 'user-choice',
  label: `Wait until the database has finished what is still in progress, then ${verb} again`,
});

const holdBuilds = (db: Db, mode: 'alwaysOn' | 'off') =>
  db.admin().command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode });

/** Calls `check` while MongoDB is still creating the index `slug_1`, and returns once the index is finished. */
async function whileIndexIsUnfinished(db: Db, check: () => Promise<void>): Promise<void> {
  const posts = db.collection('posts');
  await holdBuilds(db, 'alwaysOn');
  const created = posts.createIndex({ slug: 1 }, { name: 'slug_1', unique: true });
  try {
    await vi.waitFor(
      async () => {
        const names = (await posts.listIndexes().toArray()).map(({ name }) => name);
        expect(names).toContain('slug_1');
      },
      { timeout: timeouts.databaseOperation },
    );
    await check();
  } finally {
    await holdBuilds(db, 'off');
  }
  await created;
}

/** Starts to build the unique index `slug_1` over documents with a repeated value, and holds the build. Calls `run`, and releases the build once the run has finished its operations and waits for the index. The build then fails, and MongoDB removes the index. `expectRunAtItsEnd` has to throw until the run has finished its operations. */
async function runUntilIndexIsGone<T>(
  db: Db,
  run: () => Promise<T>,
  expectRunAtItsEnd: () => Promise<void>,
): Promise<T> {
  const indexLists = async (): Promise<number> =>
    Number((await db.admin().serverStatus())['metrics'].commands.listIndexes.total);
  await holdBuilds(db, 'alwaysOn');
  const created = db
    .collection('posts')
    .createIndex({ slug: 1 }, { name: 'slug_1', unique: true })
    .then(
      () => 'finished',
      () => 'removed',
    );
  let running: Promise<T>;
  try {
    await vi.waitFor(
      async () => {
        const { inprog } = await db
          .admin()
          .command({ currentOp: 1, 'command.createIndexes': 'posts' });
        expect(inprog).not.toEqual([]);
      },
      { timeout: timeouts.databaseOperation },
    );
    running = run();
    await vi.waitFor(expectRunAtItsEnd, { timeout: timeouts.databaseOperation });
    const listsAtTheEnd = await indexLists();
    await vi.waitFor(
      async () => {
        // One comparison of the schema lists the indexes of at most two collections, so four more lists mean a second comparison, which the run makes only while it waits.
        expect((await indexLists()) - listsAtTheEnd).toBeGreaterThanOrEqual(4);
      },
      { timeout: timeouts.databaseOperation, interval: 100 },
    );
  } finally {
    await holdBuilds(db, 'off');
  }
  expect(await created).toBe('removed');
  return await running;
}

describe('Journey (MongoDB): an unfinished index', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const project = useMongoJourneys('mongo-unfinished-index', [
    '--setParameter',
    'enableTestCommands=1',
  ]);

  it('advises only to wait while MongoDB is still creating the index, and signs once it is finished', async () => {
    const journey = project('unfinished_index');
    await begin(journey, 'db update', postPsl(''), 'start');
    const posts = journey.db.collection('posts');
    await posts.insertMany([{ slug: 'a' }, { slug: 'b' }]);
    await useSchema(journey, postPsl(' @unique(map: "slug_1")'), 'with the index');
    const signatures = () => journey.db.collection('prisma_signatures').find().toArray();
    const before = await signatures();

    await whileIndexIsUnfinished(journey.db, async () => {
      const refused = await runDbSign(journey.ctx);

      expect(refused.exitCode, refused.stdout).not.toBe(0);
      expect(refused.stderr).toContain(
        'mismatch: posts/index:slug_1. MongoDB is still creating this index',
      );
      expect(await signatures()).toEqual(before);

      const signJson = await runDbSign(journey.ctx, ['--json']);
      const verifyJson = await runDbVerify(journey.ctx, ['--schema-only', '--json']);

      expect(verifyJson.exitCode).not.toBe(0);
      expect(adviceOf(signJson)).toEqual([[wait('sign')]]);
      expect(adviceOf(verifyJson)).toEqual([[wait('verify')]]);

      const shown = await runDbSchema(journey.ctx);
      expect(shown.exitCode, shown.stderr).toBe(0);
      expect(stripAnsi(`${shown.stdout}${shown.stderr}`)).toContain(
        'unique index (slug) (not finished)',
      );
    });

    const signed = await runDbSign(journey.ctx);

    expect(signed.exitCode, signed.stderr).toBe(0);
    expect(await signatures()).not.toEqual(before);
  });

  it('advises only to wait also when the database permits only migrations', async () => {
    const journey = project('unfinished_index_migrate_only');
    await begin(journey, 'migration plan', postPsl(''), 'start');
    const migrations = join(journey.ctx.testDir, 'migrations/app');
    const { to } = JSON.parse(
      readFileSync(
        join(migrations, latestMigrationDirName(journey.ctx), 'migration.json'),
        'utf-8',
      ),
    );
    mkdirSync(join(migrations, 'refs'), { recursive: true });
    writeFileSync(
      join(migrations, 'refs/production.json'),
      JSON.stringify({
        formatVersion: 1,
        hash: to,
        invariants: [],
        policies: { change: ['migrate'] },
      }),
    );
    const recorded = await runMigrate(journey.ctx, [
      '--to',
      'production',
      '--permit-policy-change',
    ]);
    expect(recorded.exitCode, recorded.stderr).toBe(0);
    await journey.db.collection('posts').insertMany([{ slug: 'a' }, { slug: 'b' }]);
    await useSchema(journey, postPsl(' @unique(map: "slug_1")'), 'with the index');

    await whileIndexIsUnfinished(journey.db, async () => {
      const forbidden = await runDbSign(journey.ctx, ['--json']);
      const refused = await runDbSign(journey.ctx, ['--force', '--json']);

      expect(engineError(forbidden)?.code).toBe('MIGRATION.CHANGE_POLICY_FORBIDS');
      expect(refused.exitCode).not.toBe(0);
      expect(adviceOf(refused)).toEqual([[wait('sign')]]);
    });

    const signed = await runDbSign(journey.ctx, ['--force']);
    expect(signed.exitCode, signed.stderr).toBe(0);
  });

  it('stops a run whose index is gone after the wait, and the run signs once the index is there', async () => {
    const journey = project('index_gone_after_wait');
    const indexed = postPsl(' @unique(map: "slug_1")');
    await begin(journey, 'migration plan', indexed, 'start');
    const posts = journey.db.collection('posts');
    await posts.dropIndex('slug_1');
    await posts.insertMany([{ slug: 'a' }, { slug: 'a' }]);
    await useSchema(
      journey,
      `${indexed}\nmodel Note {\n  id ObjectId @id @map("_id")\n\n  @@map("notes")\n}\n`,
      'with notes',
    );
    const planned = await runMigrationPlan(journey.ctx, ['--name', 'notes']);
    expect(planned.exitCode, planned.stderr).toBe(0);
    const signatures = () => journey.db.collection('prisma_signatures').find().toArray();
    const before = await signatures();

    const stopped = await runUntilIndexIsGone(
      journey.db,
      () => runMigrate(journey.ctx, ['--json']),
      async () => {
        expect(await journey.db.listCollections({ name: 'notes' }).toArray()).toHaveLength(1);
      },
    );

    const error = engineError(stopped);
    expect(error).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      summary:
        'Index slug_1 on collection posts is missing: MongoDB was still creating it when this run waited for it, and it is gone now',
      meta: { index: 'slug_1', collection: 'posts' },
    });
    expect(error?.meta).not.toHaveProperty('schemaIssues');
    expect(error?.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: 'Do what the message says, or fix what it names, then run `prisma-test db migrate`',
      },
      {
        kind: 'run-command',
        label: 'See which migrations are still pending',
        command: 'prisma-test migration status',
      },
    ]);
    expect(await signatures()).toEqual(before);

    await posts.deleteOne({ slug: 'a' });
    await posts.createIndex({ slug: 1 }, { name: 'slug_1', unique: true });
    const signed = await runMigrate(journey.ctx);

    expect(signed.exitCode, signed.stderr).toBe(0);
    expect(await signatures()).not.toEqual(before);
  });

  it('stops db update in the same way in a collection for which it plans nothing, and the run signs once the index is there', async () => {
    const journey = project('index_gone_tolerated');
    const posts = journey.db.collection('posts');
    await posts.insertMany([{ slug: 'a' }, { slug: 'a' }]);
    await useFixture(journey, 'contract-tolerated-posts-indexed.ts', 'with the index');
    const update = (...args: readonly string[]) =>
      runDbUpdate(journey.ctx, ['--no-interactive', ...args]);

    const stopped = await runUntilIndexIsGone(
      journey.db,
      () => update('--json'),
      async () => {
        expect(
          await journey.db.listCollections({ name: 'prisma_signatures' }).toArray(),
        ).toHaveLength(1);
      },
    );

    expect(engineError(stopped)).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      meta: { index: 'slug_1', collection: 'posts' },
    });

    await posts.deleteOne({ slug: 'a' });
    await posts.createIndex({ slug: 1 }, { name: 'slug_1', unique: true });
    const signed = await update();

    expect(signed.exitCode, signed.stderr).toBe(0);
  });
});
