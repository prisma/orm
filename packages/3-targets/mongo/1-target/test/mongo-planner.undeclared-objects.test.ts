import type { MongoIndexKey } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  type MongoSchemaIndexOptions,
} from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { contract, plan, planned, refusal, schemaCollection } from './mongo-statement-fixtures';

const ADDITIVE = { allowedOperationClasses: ['additive'] } as const;
const FIELDS = ['_id', 'name'];
const users = (unique: readonly string[]) =>
  contract(
    'users',
    { User: { collection: 'users', fields: FIELDS } },
    { users: { unique, required: ['name'] } },
  );
const by = (field: string): MongoIndexKey => ({ field, direction: 1 });
/** The same key with its properties the other way round: a database and an emitted contract write them in different orders. */
const otherWayRoundBy = (field: string): MongoIndexKey => ({ direction: 1, field });

/** The live collection `users`, with the validator the contract gives it and these indexes. */
function liveUsers(...indexes: readonly MongoSchemaIndexOptions[]): MongoSchemaCollection {
  const { validator } = schemaCollection('users', { required: ['name'] });
  if (validator === undefined) throw new Error('Expected a validator');
  return new MongoSchemaCollection({
    name: 'users',
    validator,
    indexes: indexes.map((index) => new MongoSchemaIndex(index)),
  });
}

describe('MongoMigrationPlanner under a policy that only adds, as db init plans', () => {
  it('leaves an undeclared collection and creates the declared one', () => {
    expect(
      planned(
        plan({
          from: null,
          to: users(['name']),
          schema: [schemaCollection('reports', { unique: ['title'], required: ['title'] })],
          policy: ADDITIVE,
        }),
      ).labels,
    ).toEqual(['Create collection users', 'Create index name_1 on users (name:1)']);
  });

  it('gives no warning about it under a default control policy that is not managed', () => {
    const result = plan({
      from: null,
      to: { ...users([]), defaultControlPolicy: 'external' },
      schema: [liveUsers(), schemaCollection('reports')],
      policy: ADDITIVE,
    });

    expect(result).toMatchObject({ kind: 'success' });
    expect(result).not.toHaveProperty('warnings');
  });

  it('leaves an undeclared validator on a declared collection', () => {
    const to = contract('plain', { User: { collection: 'users', fields: FIELDS } }, { users: {} });

    expect(
      planned(plan({ from: null, to, schema: [liveUsers()], policy: ADDITIVE })).labels,
    ).toEqual([]);
  });

  it.each([
    { what: 'on other keys', extra: { name: 'by_hand', keys: [by('email')] } },
    {
      what: 'on the keys of a declared index that exists',
      extra: { name: 'by_hand', keys: [by('name')], sparse: true },
    },
  ])('leaves an undeclared index $what', ({ extra }) => {
    const live = liveUsers({ name: 'name_1', keys: [by('name')], unique: true }, extra);

    expect(
      planned(plan({ from: null, to: users(['name']), schema: [live], policy: ADDITIVE })).labels,
    ).toEqual([]);
  });

  it.each([
    { what: 'other keys', extra: { keys: [by('email')], unique: true } },
    { what: 'no unique', extra: { keys: [by('name')] } },
    { what: 'sparse', extra: { keys: [by('name')], unique: true, sparse: true } },
    {
      what: 'a partial filter',
      extra: { keys: [by('name')], unique: true, partialFilterExpression: { name: { $gt: '' } } },
    },
    {
      what: 'a collation',
      extra: { keys: [by('name')], unique: true, collation: { locale: 'en' } },
    },
  ])('creates a missing unique index beside an undeclared one with $what', ({ extra }) => {
    const live = liveUsers({ name: 'by_hand', ...extra });

    expect(
      planned(plan({ from: null, to: users(['name']), schema: [live], policy: ADDITIVE })).labels,
    ).toEqual(['Create index name_1 on users (name:1)']);
  });

  it('leaves change stream images nobody declares', () => {
    const live = new MongoSchemaCollection({
      name: 'users',
      options: new MongoSchemaCollectionOptions({
        changeStreamPreAndPostImages: { enabled: true },
      }),
    });
    const to = contract('plain', { User: { collection: 'users', fields: FIELDS } }, { users: {} });

    expect(planned(plan({ from: null, to, schema: [live], policy: ADDITIVE })).labels).toEqual([]);
  });

  it.each([
    { what: 'name', live: { name: 'name_1', keys: [by('email')] } },
    {
      what: 'keys and options',
      live: { name: 'by_hand', keys: [otherWayRoundBy('name')], unique: true },
    },
    {
      what: 'keys and options, but for expireAfterSeconds,',
      live: { name: 'by_hand', keys: [by('name')], unique: true, expireAfterSeconds: 60 },
    },
  ])('refuses to replace an index that has the $what of a declared one', ({ live }) => {
    expect(
      refusal(
        plan({ from: null, to: users(['name']), schema: [liveUsers(live)], policy: ADDITIVE }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.POLICY_VIOLATION',
        summary: expect.stringMatching(/^widening operation disallowed: Drop index /),
        why: "Policy does not allow 'widening' operations",
      },
    ]);
  });

  it.each([
    {
      from: 'a database',
      fromDatabase: true,
      why: 'MongoDB cannot remove "capped" from a collection that exists. To keep the option, declare it in the `collectionOptions` of a model stored in "users", which only a TypeScript contract has; then run `prisma contract emit` and this command again. To remove it, follow "Removing an option from a MongoDB collection" in the error reference for MIGRATION.PLANNING_FAILED. Copying the documents alone loses the indexes and the validator.',
    },
    {
      from: 'a contract, as migration plan does',
      fromDatabase: false,
      why: 'MongoDB cannot remove "capped" from a collection that exists, and `migration plan` cannot plan to replace the collection. Keep the option: declare it in the `collectionOptions` of a model stored in "users", which only a TypeScript contract has; then run `prisma contract emit` and this command again.',
    },
  ])(
    'refuses an undeclared option MongoDB cannot remove, planning from $from',
    ({ fromDatabase, why }) => {
      const live = new MongoSchemaCollection({
        name: 'users',
        options: new MongoSchemaCollectionOptions({ capped: { size: 4096 } }),
      });
      const to = contract(
        'plain',
        { User: { collection: 'users', fields: FIELDS } },
        { users: {} },
      );

      expect(refusal(plan({ from: null, to, schema: [live], fromDatabase }))).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Collection "users" has the option "capped", which the contract does not declare',
          why,
        },
      ]);
    },
  );

  it('still drops all of them under a policy that allows it, as db update plans', () => {
    const live = liveUsers({ name: 'by_hand', keys: [by('email')] });

    expect(
      planned(plan({ from: null, to: users([]), schema: [live, schemaCollection('reports')] }))
        .labels,
    ).toEqual(['Drop index by_hand on users (email:1)', 'Drop collection reports']);
  });
});
