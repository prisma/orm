/**
 * Journey (MongoDB): while MongoDB is still creating an index of the contract, `db verify` fails and `db sign` refuses, and both advise only to wait. Once the index is finished, `db sign` signs. If the index is gone after `db migrate` has waited for it at its end, no advice speaks of the contract or the migration, and the run signs once the user has created the index.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import type { Db } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import {
  engineError,
  latestMigrationDirName,
  runDbSign,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
} from '../utils/journey-test-helpers';
import { begin, useMongoJourneys, useSchema } from '../utils/mongo-stored-name-journeys';

const postPsl = (index: string) => `// use prisma-8

model Post {
  id   ObjectId @id @map("_id")
  slug String${index}

  @@map("posts")
}
`;

/** What the command advises for the schema of a contract space that does not match. */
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

const holdIndexes = (db: Db, mode: 'alwaysOn' | 'off') =>
  db.admin().command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode });

/** Calls `check` while MongoDB is still creating the index `slug_1`, and returns once the index is finished. */
async function whileIndexIsUnfinished(db: Db, check: () => Promise<void>): Promise<void> {
  const posts = db.collection('posts');
  await holdIndexes(db, 'alwaysOn');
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
    await holdIndexes(db, 'off');
  }
  await created;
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
    const admin = journey.db.admin();
    const indexLists = async (): Promise<number> =>
      Number((await admin.serverStatus())['metrics'].commands.listIndexes.total);
    const signatures = () => journey.db.collection('prisma_signatures').find().toArray();
    const before = await signatures();

    await holdIndexes(journey.db, 'alwaysOn');
    const created = posts.createIndex({ slug: 1 }, { name: 'slug_1', unique: true }).then(
      () => 'finished',
      () => 'removed',
    );
    const running = runMigrate(journey.ctx, ['--json']);
    try {
      await vi.waitFor(
        async () => {
          expect(await journey.db.listCollections({ name: 'notes' }).toArray()).toHaveLength(1);
        },
        { timeout: timeouts.databaseOperation },
      );
      // Each comparison of the schema lists the indexes of both collections, so after two of them the run is waiting.
      const listsAtTheEnd = await indexLists();
      await vi.waitFor(
        async () => {
          expect((await indexLists()) - listsAtTheEnd).toBeGreaterThanOrEqual(4);
        },
        { timeout: timeouts.databaseOperation, interval: 100 },
      );
    } finally {
      await holdIndexes(journey.db, 'off');
    }
    expect(await created).toBe('removed');
    const stopped = await running;

    const error = engineError(stopped);
    expect(error).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      summary:
        'Index slug_1 on collection posts is missing: MongoDB was still creating it when this run waited for it, and it is gone now',
      meta: { index: 'slug_1', collection: 'posts' },
    });
    expect(error?.meta).not.toHaveProperty('schemaIssues');
    expect(error?.nextActions?.length).toBeGreaterThan(0);
    expect(JSON.stringify(error?.nextActions)).not.toMatch(/contract|migration/);
    expect(await signatures()).toEqual(before);

    await posts.deleteOne({ slug: 'a' });
    await posts.createIndex({ slug: 1 }, { name: 'slug_1', unique: true });
    const signed = await runMigrate(journey.ctx);

    expect(signed.exitCode, signed.stderr).toBe(0);
    expect(await signatures()).not.toEqual(before);
  });
});
