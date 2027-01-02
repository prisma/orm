/**
 * `db update` on a MongoDB database with a collection no contract declares: it says what the
 * collection can hold and how to keep it before it says how to delete it, and each way works.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  engineDiagnosticCodes,
  latestMigrationDirName,
  runDbInit,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrationPlan,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import {
  documents,
  type MongoJourney,
  operationLabels,
  planAndMigrate,
  useFixture,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';
import { expectPassed, refusedDropAdvice, runPrinted } from '../utils/undeclared-storage-advice';

const model = (name: string, collection: string) => `
model ${name} {
  id   ObjectId @id @map("_id")
  name String?
  @@map("${collection}")
}
`;
const schema = (...models: readonly string[]) => `// use prisma-8\n${models.join('')}`;
const USER = model('User', 'user');
const POST = model('Post', 'post');
const tasks = (bug: string) => `
model Task {
  id   ObjectId @id @map("_id")
  type String
  @@discriminator(type)
  @@map("tasks")
}

model Bug {
  id ObjectId @id @map("_id")
  @@base(Task, "${bug}")
}
`;

const NAMES_LOWER = `dataTransform('names-lower', {
  invariantId: 'names-lower',
  check: { source: () => rawAggregate('user', [{ $match: { name: 'Ada' } }]) },
  run: () => rawUpdateMany('user', { name: 'Ada' }, { $set: { name: 'ada' } }),
})`;

async function addAuditLog({ db }: MongoJourney): Promise<void> {
  await db.createCollection('audit_log', { validator: { what: { $type: 'string' } } });
  await db.collection('audit_log').createIndex({ what: 1 }, { unique: true });
  await db.collection('audit_log').insertOne({ what: 'login' });
}

const auditLog = async ({ db }: MongoJourney) => ({
  documents: await db.collection('audit_log').find().toArray(),
  indexes: await db.collection('audit_log').indexes(),
  options: await db.collection('audit_log').options(),
});

const collectionNames = async ({ db }: MongoJourney) =>
  (await db.listCollections().toArray())
    .map(({ name }) => name)
    .filter((name) => !name.startsWith('prisma_'))
    .sort();

describe('MongoDB: db update beside a collection no contract declares', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const setup = useMongoJourneys('mongo-update-undeclared');

  it('prints the migration that keeps the collection of another program', async () => {
    const journey = setup('update_undeclared_migration');
    await addAuditLog(journey);
    const before = await auditLog(journey);
    await useSchema(journey, schema(USER), 'first contract');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    await useSchema(journey, schema(USER, POST), 'second contract');

    const { keep } = await refusedDropAdvice(journey.ctx, ['audit_log']);
    expect(await runPrinted(journey.ctx, keep)).toEqual(['migration plan', 'db migrate']);

    expect(await collectionNames(journey)).toEqual(['audit_log', 'post', 'user']);
    expect(await auditLog(journey)).toEqual(before);
    expectPassed(await runDbVerify(journey.ctx, []), 'db verify');
    const settled = await refusedDropAdvice(journey.ctx, ['audit_log']);
    expect(settled.keep).toContain("don't run db update");
  });

  it('prints the migration with the conversion that the command was given', async () => {
    const journey = setup('update_undeclared_convert');
    await addAuditLog(journey);
    const before = await auditLog(journey);
    await useSchema(journey, schema(tasks('bug')), 'first contract');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    await journey.db.collection('tasks').insertOne({ type: 'bug' });
    await useSchema(journey, schema(tasks('defect')), 'second contract');

    const { keep } = await refusedDropAdvice(journey.ctx, ['audit_log'], ['--convert', 'Bug']);
    expect(await runPrinted(journey.ctx, keep)).toEqual(['migration plan', 'db migrate']);

    expect(await documents(journey.db, 'tasks')).toEqual([{ type: 'defect' }]);
    expect(await auditLog(journey)).toEqual(before);
    expectPassed(await runDbVerify(journey.ctx, []), 'db verify');
  });

  it('prints the migration with the data change that the ref requires', async () => {
    const journey = setup('update_undeclared_invariant');
    const { ctx, db } = journey;
    const migrations = join(ctx.testDir, 'migrations/app');
    await addAuditLog(journey);
    const before = await auditLog(journey);
    await useSchema(journey, schema(USER), 'first contract');
    expectPassed(await runDbInit(ctx, []), 'db init');
    await db.collection('user').insertOne({ name: 'Ada' });
    await useSchema(journey, schema(USER, POST), 'second contract');
    expectPassed(await runMigrationPlan(ctx, ['--name', 'lacks-it']), 'migration plan');
    const lacksIt = join(migrations, latestMigrationDirName(ctx), 'migration.json');
    const { to } = JSON.parse(readFileSync(lacksIt, 'utf-8'));
    mkdirSync(join(migrations, 'refs'), { recursive: true });
    writeFileSync(
      join(migrations, 'refs/production.json'),
      JSON.stringify({ formatVersion: 1, hash: to, invariants: ['names-lower'] }),
    );

    const { keep } = await refusedDropAdvice(ctx, ['audit_log'], ['--to', 'production']);
    const ran = await runPrinted(ctx, keep, async () => {
      const dir = join(migrations, latestMigrationDirName(ctx));
      const path = join(dir, 'migration.ts');
      const scaffold = readFileSync(path, 'utf-8');
      const module = scaffold.match(/from ['"]([^'"]*\/migration)['"]/)?.[1];
      writeFileSync(
        path,
        scaffold
          .replace(
            /^import /m,
            () =>
              `import { dataTransform, rawAggregate, rawUpdateMany } from '${module}';\nimport `,
          )
          .replace('return [', () => `return [\n${NAMES_LOWER},\n`),
      );
      expect((await selfEmitMigration(ctx, ['--dir', dir])).exitCode).toBe(0);
    });
    expect(ran).toEqual(['migration plan', 'db migrate']);

    expect(await documents(db, 'user')).toEqual([{ name: 'ada' }]);
    expect(await auditLog(journey)).toEqual(before);
    expect(await collectionNames(journey)).toEqual(['audit_log', 'post', 'user']);
  });

  it('keeps the collection when the contract declares it as external', async () => {
    const journey = setup('update_undeclared_external');
    await addAuditLog(journey);
    const before = await auditLog(journey);
    await useFixture(journey, 'contract-additive.ts', 'first contract');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    await useFixture(journey, 'contract-external-audit-log.ts', 'second contract');

    const update = await runDbUpdate(journey.ctx, [
      '--no-interactive',
      '--delete',
      'User.email',
      '--delete',
      'User.name',
    ]);

    expectPassed(update, 'db update');
    expect(await auditLog(journey)).toEqual(before);
    expectPassed(await runDbVerify(journey.ctx, []), 'db verify');
  });

  it('keeps an external collection on a database that db init and db sign refuse, as a declared one lacks its validator', async () => {
    const journey = setup('update_undeclared_external_unsigned');
    await addAuditLog(journey);
    await journey.db.collection('users').insertOne({});
    const before = await auditLog(journey);
    await useFixture(journey, 'contract-external-audit-log.ts', 'contract');
    expect((await runDbInit(journey.ctx, [])).exitCode).toBe(2);
    expect((await runDbSign(journey.ctx)).exitCode).toBe(2);

    const update = await runDbUpdate(journey.ctx, ['--no-interactive']);

    expectPassed(update, 'db update');
    expect(await auditLog(journey)).toEqual(before);
    expect(await documents(journey.db, 'users')).toEqual([{}]);
    expectPassed(await runDbVerify(journey.ctx, []), 'db verify');
  });

  it('says that the collection can hold the data of a model that db init created anew', async () => {
    const journey = setup('update_undeclared_renamed');
    await useSchema(journey, schema(USER), 'first contract');
    expectPassed(await runDbInit(journey.ctx, []), 'first db init');
    await journey.db.collection('user').insertOne({ name: 'Ada' });
    await useSchema(journey, schema(model('User', 'people')), 'second contract');
    for (const args of [['--dry-run', '--json'], ['--json']]) {
      const init = expectPassed(await runDbInit(journey.ctx, args), 'second db init');
      expect(operationLabels(init)).toEqual(['Create collection people']);
      expect(engineDiagnosticCodes(init)).toEqual(['CONTRACT.SIGNATURE_MISMATCH']);
    }

    await refusedDropAdvice(journey.ctx, ['user']);
    const users = await journey.db.collection('user').find().toArray();
    expect(users).toMatchObject([{ name: 'Ada' }]);

    await journey.db.collection('people').insertMany(users);
    const update = await runDbUpdate(journey.ctx, ['--no-interactive', '--delete', 'user']);
    expectPassed(update, 'db update --delete');
    expect(await collectionNames(journey)).toEqual(['people']);
    expect(await journey.db.collection('people').find().toArray()).toEqual(users);
  });

  it('gives the advice once for two collections, and not for the collection of a removed model', async () => {
    const journey = setup('update_undeclared_several');
    await journey.db.collection('first_log').insertOne({ what: 'login' });
    await journey.db.collection('second_log').insertOne({ what: 'login' });
    await useSchema(journey, schema(USER, POST), 'first contract');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');

    await refusedDropAdvice(journey.ctx, ['first_log', 'second_log']);

    await journey.db.collection('first_log').drop();
    await journey.db.collection('second_log').drop();
    await useSchema(journey, schema(USER), 'second contract');
    const removed = await runDbUpdate(journey.ctx, ['--no-interactive']);
    expect(removed.stderr).toContain('--delete Post');
    expect(removed.stderr).not.toContain('another program');
  });

  it.each(['the db ref', 'the emitted contract'])(
    'says why no migration can start, and a migration that ends at %s makes one start',
    async (end) => {
      const journey = setup(`update_undeclared_history_${end.replaceAll(' ', '_')}`);
      await addAuditLog(journey);
      const before = await auditLog(journey);
      await useSchema(journey, schema(USER), 'first contract');
      expectPassed(await runDbInit(journey.ctx, []), 'first db init');
      await useSchema(journey, schema(USER, POST), 'second contract');
      await planAndMigrate(journey, [], 'post');
      await useSchema(journey, schema(USER, POST, model('Tag', 'tag')), 'third contract');
      expectPassed(await runDbInit(journey.ctx, []), 'second db init');
      await useSchema(
        journey,
        schema(USER, POST, model('Tag', 'tag'), model('Note', 'note')),
        'fourth contract',
      );

      const stuck = await refusedDropAdvice(journey.ctx, ['audit_log']);
      expect(stuck.keep).toContain('None can start from this database yet');
      const from = `migration plan --name tag --from ${journey.origin}`;
      if (end === 'the db ref') {
        await runPrinted(journey.ctx, `\`prisma ${from} --to db\``);
      } else {
        const latest = readFileSync(join(journey.ctx.testDir, 'contract.prisma'), 'utf-8');
        await useSchema(journey, schema(USER, POST, model('Tag', 'tag')), 'third contract again');
        await runPrinted(journey.ctx, `\`prisma ${from}\``);
        await useSchema(journey, latest, 'fourth contract again');
      }

      const { keep } = await refusedDropAdvice(journey.ctx, ['audit_log']);
      expect(await runPrinted(journey.ctx, keep)).toEqual(['migration plan', 'db migrate']);
      expect(await collectionNames(journey)).toEqual(['audit_log', 'note', 'post', 'tag', 'user']);
      expect(await auditLog(journey)).toEqual(before);
    },
  );
});
