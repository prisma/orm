/**
 * `db init` on a MongoDB database that conflicts with the contract, or whose run stops for another reason. Each test follows the printed steps to the end, and what the database had is as it was.
 */

import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  commandsOf,
  expectAnotherContractAdvice,
  expectNoAdviceToChangeTheDatabase,
  expectReadAndRunAgain,
  labelsOf,
  runStep,
} from '../utils/db-init-advice';
import { engineError, runDbInit, runDbSign, runDbUpdate } from '../utils/journey-test-helpers';
import { writeMongoExtensionConfig } from '../utils/journey-workspace-helpers';
import { writeExtension } from '../utils/mongo-extension-project';
import {
  collections,
  type MongoJourney,
  planAndMigrate,
  useFixture,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';
import { expectPassed } from '../utils/undeclared-storage-advice';

const user = (...lines: readonly string[]) => `// use prisma-8

model User {
  id    ObjectId @id @map("_id")
  email String
${lines.map((line) => `  ${line}\n`).join('')}  @@map("users")
}
`;
const EVENT = `// use prisma-8

model Event {
  id   ObjectId @id @map("_id")
  name String
  @@map("events")
}
`;
const note = (name: string) => `
model ${name} {
  id ObjectId @id @map("_id")
  @@map("${name.toLowerCase()}")
}
`;
const UNIQUE_EMAIL = '@@unique([email], map: "users_email")';
const TO_MATCH = ['edit-file', 'contract emit', 'db sign', 'db init'];

/** Everything a collection has: its documents, indexes and options. */
const stateOf = async ({ db }: MongoJourney, name: string) => ({
  documents: await db.collection(name).find().toArray(),
  indexes: await db.collection(name).indexes(),
  options: await db.collection(name).options(),
});

describe('MongoDB: db init when the contract and the database do not fit', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const setup = useMongoJourneys('mongo-init-conflict');

  it.each([
    { last: 'db sign', fixture: 'contract-events-tolerated.ts', after: ['audit_log', 'events'] },
    {
      last: 'db init',
      fixture: 'contract-events-tolerated-and-users.ts',
      after: ['audit_log', 'events', 'users'],
    },
  ])(
    'adopts a collection without a validator beside one of another program, ending with $last',
    async ({ last, fixture, after }) => {
      const journey = setup(`init_adopts_${last.replace(' ', '_')}`);
      await journey.db.collection('events').insertOne({ name: 'launch' });
      await journey.db.collection('events').createIndex({ name: 1 }, { name: 'by_hand' });
      await journey.db.createCollection('audit_log', { validator: { what: { $type: 'string' } } });
      await journey.db.collection('audit_log').insertOne({ what: 'login' });
      const before = [await stateOf(journey, 'events'), await stateOf(journey, 'audit_log')];
      await useSchema(journey, EVENT, 'contract in PSL');

      const refused = await runDbInit(journey.ctx, ['--json']);

      expect(engineError(refused)).toMatchObject({
        code: 'MIGRATION.PLANNING_FAILED',
        why: expect.stringContaining("set `controlPolicy: 'tolerated'` on the model stored in it"),
      });
      expect(commandsOf(refused)).toEqual(TO_MATCH);
      expect(refused.stdout).not.toContain('audit_log');
      expectNoAdviceToChangeTheDatabase(refused);

      await useFixture(journey, fixture, 'contract in TypeScript');
      const step = commandsOf(refused).find((command) => command === last) ?? '';
      expectPassed(await runStep(journey.ctx, step), last);
      expect(await collections(journey.db)).toEqual(after);
      expect([await stateOf(journey, 'events'), await stateOf(journey, 'audit_log')]).toEqual(
        before,
      );
    },
  );

  it.each([
    { set: 'a level', options: { validationLevel: 'moderate' } },
    { set: 'an action', options: { validationAction: 'warn' } },
    { set: 'a rule in the schema', rule: { minLength: 3 } },
    {
      set: 'a rule beside the schema and a level',
      options: { validationLevel: 'moderate' },
      beside: { $expr: { $ne: ['$name', 'x'] } },
    },
    { set: 'a rule without a schema', withoutSchema: { name: { $ne: 'x' } } },
  ])(
    'keeps $set that somebody set in a validator by hand',
    async ({ set, options = {}, rule = {}, beside = {}, withoutSchema }) => {
      const journey = setup(`init_keeps_${set.replaceAll(' ', '_')}`);
      const { db } = journey;
      await useSchema(journey, EVENT, 'contract in PSL');
      expectPassed(await runDbInit(journey.ctx, []), 'db init');
      await db.collection('prisma_signatures').deleteMany({});
      const { validator } = (await stateOf(journey, 'events')).options;
      const written = validator?.['$jsonSchema'];
      await db.command({
        collMod: 'events',
        validator: withoutSchema ?? {
          $jsonSchema: {
            ...written,
            properties: { ...written.properties, name: { ...written.properties.name, ...rule } },
          },
          ...beside,
        },
        ...options,
      });
      await db.collection('events').insertOne({ name: 'launch' });
      const before = await stateOf(journey, 'events');

      const refused = await runDbInit(journey.ctx, ['--json']);

      expect(engineError(refused), refused.stdout).toMatchObject({
        code: 'MIGRATION.PLANNING_FAILED',
        why: expect.stringContaining("set `controlPolicy: 'tolerated'` on the model stored in it"),
      });
      expect(commandsOf(refused)).toEqual(TO_MATCH);
      expectNoAdviceToChangeTheDatabase(refused);

      await useFixture(journey, 'contract-events-tolerated.ts', 'contract in TypeScript');
      for (const step of commandsOf(refused).slice(-2)) {
        expectPassed(await runStep(journey.ctx, step), step);
      }
      expectPassed(await runDbUpdate(journey.ctx, ['--no-interactive']), 'db update');
      expect(await stateOf(journey, 'events')).toEqual(before);
    },
  );

  it('at an index name that is taken, creates the index under another name', async () => {
    const journey = setup('init_index_name_taken');
    await useSchema(journey, user(), 'contract that made the collection');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    await journey.db.collection('prisma_signatures').deleteMany({});
    await journey.db.collection('users').insertOne({ email: 'a' });
    await journey.db.collection('users').createIndex({ email: -1 }, { name: 'users_email' });
    await useSchema(journey, user('@@index([email], map: "users_email")'), 'contract');

    const refused = await runDbInit(journey.ctx, ['--json']);

    expect(commandsOf(refused), refused.stdout).toEqual(TO_MATCH);
    expectNoAdviceToChangeTheDatabase(refused);
    await useSchema(journey, user('@@index([email], map: "users_email_1")'), 'another name');
    expect((await runDbSign(journey.ctx)).exitCode, 'db sign, although an index is new').toBe(2);
    expectPassed(await runStep(journey.ctx, commandsOf(refused).at(-1) ?? ''), 'db init');
    const { documents, indexes } = await stateOf(journey, 'users');
    expect(documents).toMatchObject([{ email: 'a' }]);
    expect(indexes.map(({ name }) => name)).toEqual(['_id_', 'users_email', 'users_email_1']);
  });

  it('at equal values under a unique index, succeeds without the index and keeps the documents', async () => {
    const journey = setup('init_duplicates');
    await useSchema(journey, user(), 'contract that made the collection');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    await journey.db.collection('prisma_signatures').deleteMany({});
    await journey.db.collection('users').insertMany([{ email: 'a' }, { email: 'a' }]);
    const before = await stateOf(journey, 'users');
    await useSchema(journey, user(UNIQUE_EMAIL), 'contract with a unique index');

    const failed = await runDbInit(journey.ctx, ['--json']);

    expectReadAndRunAgain(failed, true);
    await useSchema(journey, user(), 'contract without it');
    expectPassed(await runStep(journey.ctx, commandsOf(failed)[1] ?? ''), 'db init');
    expect(await stateOf(journey, 'users')).toEqual(before);
  });

  it('on a signed database, says what differs with this contract, and names db update or a migration for another one', async () => {
    const journey = setup('init_signed');
    const unique = user(UNIQUE_EMAIL);
    await useSchema(journey, unique, 'contract');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    await journey.db.collection('users').dropIndex('users_email');
    await journey.db.collection('users').insertMany([{ email: 'a' }, { email: 'a' }]);

    expectReadAndRunAgain(await runDbInit(journey.ctx, ['--json']), false);

    await useSchema(journey, `${unique}${note('Note')}`, 'another contract');
    expectAnotherContractAdvice(await runDbInit(journey.ctx, ['--json']));

    await journey.db.command({ collMod: 'users', validator: {} });
    const anotherRefused = await runDbInit(journey.ctx, ['--json']);
    expect(engineError(anotherRefused)?.code).toBe('MIGRATION.PLANNING_FAILED');
    expect(labelsOf(anotherRefused)).toEqual([
      expect.stringMatching(/^This database is signed with another contract/),
    ]);

    await useSchema(journey, unique, 'the signed contract');
    expect(commandsOf(await runDbInit(journey.ctx, ['--json']))).toEqual(['db verify']);
  });

  it('on a database signed with this contract, signs the one that matches a validator changed by hand', async () => {
    const journey = setup('init_signed_changed_validator');
    await useSchema(journey, EVENT, 'contract in PSL');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    await journey.db.command({ collMod: 'events', validationLevel: 'moderate' });
    const before = await stateOf(journey, 'events');

    const refused = await runDbInit(journey.ctx, ['--json']);

    expect(commandsOf(refused), refused.stdout).toEqual(['db verify']);
    expect(labelsOf(refused)[0]).toContain('emit the contract and run `db sign`');
    await useFixture(journey, 'contract-events-tolerated.ts', 'contract in TypeScript');
    expectPassed(await runDbSign(journey.ctx), 'db sign');
    expectPassed(await runDbInit(journey.ctx, []), 'db init');
    expect(await stateOf(journey, 'events')).toEqual(before);
  });

  it("at a failure in an extension's contract, asks for another version, or for db migrate if a migration does more than add", async () => {
    const author = setup('init_conflict_author');
    const app = setup('init_conflict_app');
    const url = app.db.client.options.hosts[0]?.toString();
    writeMongoExtensionConfig(
      app.ctx.testDir,
      `mongodb://${url}/init_conflict_app?replicaSet=${app.db.client.options.replicaSet}`,
      'audit',
    );
    await useSchema(author, `// use prisma-8\n${note('Log')}${note('Trace')}`, 'extension');
    await planAndMigrate(author, [], 'first');
    writeExtension(app, author);
    await useSchema(app, user(), 'application');
    await app.db.createCollection('log', { capped: true, size: 4096 });

    const failed = await runDbInit(app.ctx, ['--json']);

    expect(commandsOf(failed), failed.stdout).toEqual([
      'user-choice',
      'db init',
      'contract emit',
      'db init',
    ]);
    expect(labelsOf(failed)[0]).toContain('install another version of the extension');

    await app.db.dropCollection('log');
    expectPassed(await runStep(app.ctx, commandsOf(failed)[1] ?? ''), 'db init without the cause');
    await useSchema(author, `// use prisma-8\n${note('Log')}`, 'extension without Trace');
    await planAndMigrate(author, ['--delete', 'Trace'], 'second');
    writeExtension(app, author);
    await useSchema(app, user(), 'application with the new version');

    const doesMore = await runDbInit(app.ctx, ['--json']);

    expect(commandsOf(doesMore), doesMore.stdout).toEqual(['db migrate']);
    expect(labelsOf(doesMore)[0]).toContain('Otherwise stop here');
    expect(await collections(app.db)).toEqual(['log', 'trace', 'users']);
  });
});
