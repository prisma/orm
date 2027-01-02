import type {
  MongoCollationOptionsInput,
  MongoContract,
  MongoIndexInput,
  MongoIndexKey,
} from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  type MongoSchemaIndexOptions,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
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

/** MongoDB also takes a nested projection, and gives it back as it was written. A contract can't hold one, so the type has none. */
const NESTED_PROJECTION = { a: { b: 1 } } as unknown as Record<string, 0 | 1>;

interface DifferentlyWrittenIndex {
  readonly what: string;
  readonly declared: Omit<MongoIndexInput, 'name'>;
  readonly live: Omit<MongoSchemaIndexOptions, 'name'>;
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
    ['lacks a required field of the contract', ['email']],
    ['has a field that the contract does not have', ['name', 'email']],
  ])('leaves an undeclared validator that %s', (_name, required) => {
    const to = contract('plain', { User: { collection: 'users', fields: FIELDS } }, { users: {} });
    const live = schemaCollection('users', { required });

    expect(planned(plan({ from: null, to, schema: [live], policy: ADDITIVE })).labels).toEqual([]);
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

  it.each<DifferentlyWrittenIndex>([
    {
      what: 'partial filter',
      declared: { keys: [by('email')], partialFilterExpression: { active: true } },
      live: { keys: [by('email')], partialFilterExpression: { active: { $eq: true } } },
    },
    {
      what: 'wildcard projection',
      declared: { keys: [by('$**')], wildcardProjection: { 'a.b': 1 } },
      live: { keys: [by('$**')], wildcardProjection: NESTED_PROJECTION },
    },
  ])(
    'refuses to replace an index that writes the $what of a declared one differently',
    ({ declared, live }) => {
      const to = contract(
        'email',
        { User: { collection: 'users', fields: FIELDS } },
        { users: { indexes: [{ name: 'declared', ...declared }], required: ['name'] } },
      );

      expect(
        refusal(
          plan({
            from: null,
            to,
            schema: [liveUsers({ name: 'by_hand', ...live })],
            policy: ADDITIVE,
          }),
        ).map(({ summary }) => summary),
      ).toEqual([
        expect.stringMatching(/^widening operation disallowed: Drop index by_hand on users/),
      ]);
    },
  );

  describe('still refuses what the contract needs changed', () => {
    const plainContract = (collation?: MongoCollationOptionsInput) =>
      contract(
        'plain',
        { User: { collection: 'users', fields: FIELDS } },
        { users: { ...ifDefined('collation', collation) } },
      );
    const liveWith = (options: ConstructorParameters<typeof MongoSchemaCollectionOptions>[0]) =>
      new MongoSchemaCollection({
        name: 'users',
        options: new MongoSchemaCollectionOptions(options),
      });
    const refusedSummaries = (to: MongoContract, live: MongoSchemaCollection) =>
      refusal(plan({ from: null, to, schema: [live], policy: ADDITIVE })).map(
        ({ summary }) => summary,
      );

    it.each([
      ['differs from the one in the database', schemaCollection('users', { required: ['email'] })],
      ['the collection does not have', new MongoSchemaCollection({ name: 'users' })],
    ])('a validator that %s', (_name, live) => {
      expect(refusedSummaries(users([]), live)).toContainEqual(
        expect.stringMatching(/^widening operation disallowed: (Add|Update) validator on users/),
      );
    });

    it.each([
      { set: 'level', differs: { validationLevel: 'moderate' } },
      { set: 'action', differs: { validationAction: 'warn' } },
    ] as const)('a validator with another $set, which no contract can state', ({ differs }) => {
      const { validator } = liveUsers();
      if (validator === undefined) throw new Error('Expected a validator');
      const live = new MongoSchemaCollection({
        name: 'users',
        validator: new MongoSchemaValidator({ ...validator, ...differs }),
      });

      expect(refusedSummaries(users([]), live)).toEqual([
        "widening operation disallowed: Update validator on users. This contract describes another validator than the database has. If only the fields differ, correct them in the contract source. A contract can't state a `validationLevel` other than `strict`, a `validationAction` other than `error`, or most rules written by hand. To leave collection \"users\" as it is, set `controlPolicy: 'tolerated'` on the model stored in it, and declare only the indexes that the collection has. Only a contract in TypeScript can set this, so one in PSL has to be rewritten as a whole",
      ]);
    });

    it('an option that the contract does not declare and MongoDB cannot remove', () => {
      expect(refusedSummaries(plainContract(), liveWith({ capped: { size: 4096 } }))).toEqual([
        'Cannot change collection option \'capped\' on users: from {"size":4096} to unset',
      ]);
    });

    it.each([
      ['differs', liveWith({ collation: { locale: 'de' } }), 'locale from "de" to "en"'],
      ['is missing', new MongoSchemaCollection({ name: 'users' }), 'from unset to {"locale":"en"}'],
    ])('a declared option that %s', (_name, live, change) => {
      expect(refusedSummaries(plainContract({ locale: 'en' }), live)).toEqual([
        `Cannot change collection option 'collation' on users: ${change}`,
      ]);
    });

    it('change stream images, when the contract declares another option', () => {
      expect(
        refusedSummaries(
          plainContract({ locale: 'en' }),
          liveWith({
            collation: { locale: 'en' },
            changeStreamPreAndPostImages: { enabled: true },
          }),
        ),
      ).toEqual(['widening operation disallowed: Update mutable options on users']);
    });
  });

  it.each([
    ['db init', ADDITIVE],
    ['db update', undefined],
  ])(
    '%s plans nothing for an index that inherits the declared collation of its collection',
    (_name, policy) => {
      const to = contract(
        'collation',
        { User: { collection: 'users', fields: FIELDS } },
        { users: { unique: ['name'], collation: { locale: 'en' } } },
      );
      const live = new MongoSchemaCollection({
        name: 'users',
        options: new MongoSchemaCollectionOptions({ collation: { locale: 'en' } }),
        indexes: [
          new MongoSchemaIndex({
            name: 'name_1',
            keys: [by('name')],
            unique: true,
            collation: { locale: 'en' },
          }),
        ],
      });

      expect(
        planned(
          plan({
            from: null,
            to,
            schema: [live],
            fromDatabase: true,
            ...ifDefined('policy', policy),
          }),
        ).labels,
      ).toEqual([]);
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
