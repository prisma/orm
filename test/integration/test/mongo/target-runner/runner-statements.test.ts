import { introspectSchema } from '@internal/adapter-mongo/control';
import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import { MongoCollection, type MongoCollectionOptionsInput } from '@internal/mongo-contract';
import { MongoMigrationPlanner } from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  closedCollection,
  contract,
  NS,
  useStatementsDatabase,
} from './runner-statements-fixtures';

const live = useStatementsDatabase('runner_statements_test');

const policy: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

describe('MongoMigrationPlanner and runner - statements', () => {
  it(
    'renames a model and a uniquely indexed field behind a closed validator, keeping every document',
    async () => {
      await live.createClosed('profiles', ['name'], ['name'], [{ name: 'Ada' }, { name: 'Bo' }]);
      const from = contract(
        'from',
        { Profile: { collection: 'profiles', fields: ['_id', 'name'] } },
        { profiles: closedCollection(['name'], ['name']) },
      );
      const to = contract(
        'to',
        { User: { collection: 'users', fields: ['_id', 'fullName'] } },
        { users: closedCollection(['fullName'], ['fullName']) },
      );

      const { planned, result } = await live.planAndRun(from, to, [
        {
          kind: 'rename',
          entity: 'model',
          from: { namespaceId: NS, model: 'Profile' },
          to: { namespaceId: NS, model: 'User' },
        },
        {
          kind: 'rename',
          entity: 'field',
          from: { namespaceId: NS, model: 'Profile', field: 'name' },
          to: { namespaceId: NS, model: 'User', field: 'fullName' },
        },
      ]);

      expect(result.ok ? result.value.operationsExecuted : result.failure).toBe(5);
      expect(planned.kind === 'success' ? planned.dataLoss : undefined).toEqual([]);
      expect({
        collections: (
          await live
            .db()
            .listCollections({ name: { $in: ['profiles', 'users'] } })
            .toArray()
        ).map((c) => c.name),
        users: await live.documents('users'),
        further: await live.furtherPlanLabels(to),
      }).toEqual({
        collections: ['users'],
        users: [{ fullName: 'Ada' }, { fullName: 'Bo' }],
        further: [],
      });
      await expect(
        live
          .db()
          .collection('users')
          .updateOne({ fullName: 'Ada' }, { $set: { fullName: 'Ada L.' } }),
      ).resolves.toMatchObject({ modifiedCount: 1 });
      await expect(live.db().collection('users').insertOne({ fullName: 'Bo' })).rejects.toThrow(
        /duplicate key/,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'removes a field the destination no longer has from every document',
    async () => {
      await live.createClosed(
        'users',
        ['email', 'nickname'],
        [],
        [
          { email: 'a@x', nickname: 'a' },
          { email: 'b@x', nickname: 'b' },
        ],
      );
      const from = contract(
        'from',
        { User: { collection: 'users', fields: ['_id', 'email', 'nickname'] } },
        { users: closedCollection(['email', 'nickname']) },
      );
      const to = contract(
        'to',
        { User: { collection: 'users', fields: ['_id', 'email'] } },
        { users: closedCollection(['email']) },
      );

      const { planned, result } = await live.planAndRun(from, to);

      expect(result.ok ? result.value.operationsExecuted : result.failure).toBe(2);
      expect(planned.kind === 'success' ? planned.dataLoss : undefined).toEqual([
        {
          operationIndex: 0,
          subject: { kind: 'field', namespaceId: NS, model: 'User', field: 'nickname' },
          label: 'Remove field nickname from collection users',
          loss: 'drop',
        },
      ]);
      expect({
        users: await live.documents('users'),
        further: await live.furtherPlanLabels(to),
      }).toEqual({
        users: [{ email: 'a@x' }, { email: 'b@x' }],
        further: [],
      });
      await expect(
        live
          .db()
          .collection('users')
          .updateOne({ email: 'a@x' }, { $set: { email: 'a@y' } }),
      ).resolves.toMatchObject({ modifiedCount: 1 });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  function readings(storageHash: string, model: string, collection: string) {
    return contract(
      storageHash,
      { [model]: { collection, fields: ['_id', 'at'] } },
      { [collection]: new MongoCollection({ options: { timeseries: { timeField: 'at' } } }) },
    );
  }

  it(
    'plans nothing for a time-series collection that has not changed',
    async () => {
      const to = readings('to', 'Reading', 'readings');

      const { result } = await live.planAndRun(contract('from', {}, {}), to);

      expect(result.ok ? result.value.operationsExecuted : result.failure).toBe(1);
      expect(await live.furtherPlanLabels(to)).toEqual([]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it.each<[string, MongoCollectionOptionsInput]>([
    ['a collation with a stated strength', { collation: { locale: 'en', strength: 2 } }],
    ['a collation whose locale has its own defaults', { collation: { locale: 'fr_CA' } }],
    ['the collation simple', { collation: { locale: 'simple' } }],
    ['a capped size and no document limit', { capped: { size: 4096.5, max: 0 } }],
    ['change stream images turned off', { changeStreamPreAndPostImages: { enabled: false } }],
  ])(
    'plans nothing for an unchanged collection with %s',
    async (_name, options) => {
      const to = contract(
        'to',
        { User: { collection: 'users', fields: ['_id', 'name'] } },
        { users: new MongoCollection({ options }) },
      );

      const { result } = await live.planAndRun(contract('from', {}, {}), to);

      expect(result.ok ? result.value.operationsExecuted : result.failure).toBe(1);
      expect(await live.furtherPlanLabels(to)).toEqual([]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'keeps the documents of a time-series collection when its refusal is followed as printed',
    async () => {
      const from = readings('from', 'Reading', 'readings');
      const to = readings('to', 'Measurement', 'measurements');
      await live.db().createCollection('readings', { timeseries: { timeField: 'at' } });
      await live
        .db()
        .collection('readings')
        .insertOne({ at: new Date('2026-01-01T00:00:00Z') });
      const refused = new MongoMigrationPlanner().plan({
        spaceId: 'app',
        contract: to,
        schema: await introspectSchema(live.db()),
        policy,
        fromContract: from,
        origin: { storageHash: 'from' },
        statements: [
          {
            kind: 'rename',
            entity: 'model',
            from: { namespaceId: NS, model: 'Reading' },
            to: { namespaceId: NS, model: 'Measurement' },
          },
        ],
        frameworkComponents: [],
        snapshotsImportPath: '../../snapshots',
      });
      expect(refused.kind === 'failure' ? refused.conflicts[0]?.why : refused.kind).toBe(
        'MongoDB can rename a time-series collection only from version 9.0 on, so Prisma plans no such rename. Leave out this statement. With db update, first create collection "measurements" yourself with the time-series options of collection "readings", which db.getCollectionInfos({ name: "readings" }) shows in mongosh; then stop writes to collections "readings" and "measurements"; then copy the documents into it; then run db update with --delete naming the model, which drops "readings". Allow writes again only once it has run, re-runs included: a document written to "readings" after the copy is dropped with it, and an $out stage replaces collection "measurements" with what it read, so a document written there while the copy runs is lost. With migration plan, plan with --delete naming the model; the migration.ts it writes creates collection "measurements". In it, add a dataTransform right after that creation and before the drop of collection "readings". Collection "measurements" is a time-series collection, which a $merge stage cannot write into, and an $out stage replaces everything it holds. So its run reads the documents collection "measurements" holds, adds those of collection "readings" with a $unionWith stage, and writes them all back with an $out stage, which rewrites the whole collection:\n\n  rawAggregate("measurements", [\n    { $unionWith: "readings" },\n    { $out: "measurements" },\n  ])\n\nThe copy has no check, so it runs again on every run of the migration; once collection "readings" is dropped, it adds nothing. If the apply stops after the copy has started and before the drop has finished, follow the steps under MIGRATION.COPY_OUTCOME_UNKNOWN in the error reference before you run db migrate again. Otherwise it can copy the documents of collection "readings" into collection "measurements" a second time. Until then, delete nothing by hand: the copy may not have finished, so collection "readings" may hold the only copy.\n\nThen run that migration.ts to emit its ops.json; then stop writes to collections "readings" and "measurements"; then apply it with db migrate. Allow writes again only once it has applied, re-runs included: a document written to "readings" after the copy is dropped with it, and an $out stage replaces collection "measurements" with what it read, so a document written there while the copy runs is lost.',
      );

      await live.db().createCollection('measurements', { timeseries: { timeField: 'at' } });
      const copied = await live
        .db()
        .collection('readings')
        .find({}, { projection: { _id: 0 } })
        .toArray();
      await live.db().collection('measurements').insertMany(copied);
      const { planned, result } = await live.planAndRun(from, to);

      expect(result.ok ? result.value.operationsExecuted : result.failure).toBe(1);
      expect(
        planned.kind === 'success' ? planned.dataLoss.map(({ subject }) => subject) : [],
      ).toEqual([{ kind: 'model', namespaceId: NS, model: 'Reading' }]);
      expect({
        measurements: await live
          .db()
          .collection('measurements')
          .find({}, { projection: { _id: 0 } })
          .toArray(),
        readings: await live.db().listCollections({ name: 'readings' }).toArray(),
        further: await live.furtherPlanLabels(to),
      }).toEqual({
        measurements: [{ at: new Date('2026-01-01T00:00:00Z') }],
        readings: [],
        further: [],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'refuses at plan time to rename or remove a field of a live time-series collection, and plans nothing once it is kept',
    async () => {
      const withFields = (storageHash: string, fields: readonly string[]) =>
        contract(
          storageHash,
          { Reading: { collection: 'readings', fields: ['_id', 'at', ...fields] } },
          {
            readings: new MongoCollection({ options: { timeseries: { timeField: 'at' } } }),
          },
        );
      await live.db().createCollection('readings', { timeseries: { timeField: 'at' } });
      await live
        .db()
        .collection('readings')
        .insertOne({ at: new Date('2026-01-01'), value: 1 });
      const planFor = async (
        to: ReturnType<typeof withFields>,
        statements: Parameters<MongoMigrationPlanner['plan']>[0]['statements'] = [],
      ) =>
        new MongoMigrationPlanner().plan({
          spaceId: 'app',
          contract: to,
          schema: await introspectSchema(live.db()),
          policy,
          fromContract: withFields('from', ['value']),
          origin: { storageHash: 'from' },
          statements,
          frameworkComponents: [],
          snapshotsImportPath: '../../snapshots',
        });

      const renamed = await planFor(withFields('to', ['reading']), [
        {
          kind: 'rename',
          entity: 'field',
          from: { namespaceId: NS, model: 'Reading', field: 'value' },
          to: { namespaceId: NS, model: 'Reading', field: 'reading' },
        },
      ]);
      const removed = await planFor(withFields('to', []));
      const kept = await planFor(withFields('to', ['value']));

      expect({
        renamed: renamed.kind === 'failure' ? renamed.conflicts.map(({ summary }) => summary) : [],
        removed: removed.kind === 'failure' ? removed.conflicts.map(({ summary }) => summary) : [],
        kept: kept.kind === 'success' ? kept.plan.operations.length : kept.conflicts,
      }).toEqual({
        renamed: [
          'Cannot rename field "Reading.value" to "Reading.reading": collection "readings" is a time-series collection',
        ],
        removed: [
          'Cannot remove field "value" from collection "readings": it is a time-series collection',
        ],
        kept: 0,
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationPlanner and runner - a field removed from an embedded model', () => {
  it(
    "leaves the owner's documents as they are, top-level fields of the same name included",
    async () => {
      await live.db().createCollection('users');
      await live
        .db()
        .collection('users')
        .insertMany([{ street: 'Main', addresses: [{ street: 'Elm', city: 'Oslo' }] }]);
      const withAddress = (hash: string, address: readonly string[]) =>
        contract(
          hash,
          {
            User: { collection: 'users', fields: ['_id', 'street'] },
            Address: { owner: 'User', fields: address },
          },
          { users: new MongoCollection({}) },
        );

      const { planned, result } = await live.planAndRun(
        withAddress('from', ['street', 'city']),
        withAddress('to', ['city']),
      );

      expect({
        executed: result.ok ? result.value.operationsExecuted : result.failure,
        dataLoss: planned.kind === 'success' ? planned.dataLoss : undefined,
        users: await live.documents('users'),
      }).toEqual({
        executed: 0,
        dataLoss: [],
        users: [{ street: 'Main', addresses: [{ street: 'Elm', city: 'Oslo' }] }],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
