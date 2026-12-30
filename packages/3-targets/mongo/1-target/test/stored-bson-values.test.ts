import { encodeBsonValues } from '@internal/family-mongo/migration';
import type { OpFactoryCall } from '@internal/framework-components/control';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import {
  type AnyMongoMigrationOperation,
  ListIndexesCommand,
  MongoFieldFilter,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  MongoAddFieldsStage,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoBucketStage,
  MongoGeoNearStage,
  MongoMatchStage,
  type MongoPipelineStage,
  MongoProjectStage,
  RawFindOneAndUpdateCommand,
  RawInsertManyCommand,
  RawInsertOneCommand,
  RawUpdateManyCommand,
  UpdateManyCommand,
} from '@internal/mongo-query-ast/execution';
import type { Document } from '@internal/mongo-value';
import { isStructuredError } from '@internal/utils/structured-error';
import { BSONRegExp, Decimal128, Double, Long, ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';
import {
  castField,
  collMod,
  createCollection,
  createIndex,
  dataTransform,
  deleteDocuments,
  dropIndex,
  fillField,
  fillStoredKey,
  rawAggregate,
  rawUpdateMany,
  removeStoredKey,
  removeStoredValue,
  renameField,
  renameStoredKey,
  replaceStoredValue,
  setValidation,
  unsetField,
  validatedCollection,
} from '../src/core/migrations/migration-factories';
import {
  deserializeMongoOp,
  deserializeMongoOps,
  serializeMongoOps,
} from '../src/core/migrations/mongo-ops-serializer';
import {
  CreateCollectionCall,
  CreateIndexCall,
  callInSentence,
  DropIndexCall,
  RemoveStoredValueCall,
} from '../src/core/migrations/op-factory-call';
import { renderOps } from '../src/core/migrations/render-ops';
import {
  ASK_EXTENSION_AUTHOR,
  emitContract,
  isEmitContractStep,
} from '../src/core/mongo-target-errors';

const at = new Date('2020-01-01T00:00:00Z');
const ref = new ObjectId('64b000000000000000000001');
const filter = { at, ref, n: { $gt: new Long(5) } };
const storedFilter = {
  at: { $date: '2020-01-01T00:00:00Z' },
  ref: { $oid: '64b000000000000000000001' },
  n: { $gt: { $numberLong: '5' } },
};
const collection = 'events';
const rawMeta = { target: 'mongo', storageHash: '', lane: 'mongo-raw' };

function written(operation: AnyMongoMigrationOperation): Document {
  return JSON.parse(serializeMongoOps([operation]))[0];
}

function readBack(operation: AnyMongoMigrationOperation): AnyMongoMigrationOperation {
  return deserializeMongoOp(written(operation));
}

const operations: ReadonlyArray<
  readonly [factory: string, build: (filter: Document) => AnyMongoMigrationOperation]
> = [
  ['renameField', (where) => renameField(collection, 'a', 'b', { filter: where })],
  ['unsetField', (where) => unsetField(collection, 'a', { filter: where })],
  [
    'castField',
    (where) => castField({ collection, field: 'a', from: [], to: 'int', filter: where }),
  ],
  ['fillField', (where) => fillField({ collection, field: 'a', value: 0, filter: where })],
  [
    'renameStoredKey',
    (where) => renameStoredKey({ collection, field: 'a', path: '$.b', to: 'c', filter: where }),
  ],
  [
    'removeStoredKey',
    (where) => removeStoredKey({ collection, field: 'a', path: '$.b', filter: where }),
  ],
  [
    'fillStoredKey',
    (where) => fillStoredKey({ collection, field: 'a', path: '$.b', value: 0, filter: where }),
  ],
  [
    'replaceStoredValue',
    (where) => replaceStoredValue({ collection, field: 'a', from: 'x', to: 'y', filter: where }),
  ],
  [
    'removeStoredValue',
    (where) =>
      removeStoredValue({ collection, field: 'a', value: 'x', required: true, filter: where }),
  ],
  ['deleteDocuments', (where) => deleteDocuments({ collection, filter: where })],
  [
    'dataTransform',
    (where) =>
      dataTransform('t', {
        check: { source: () => rawAggregate(collection, [{ $match: where }, { $limit: 1 }]) },
        run: () => rawUpdateMany(collection, where, { $set: { done: true } }),
      }),
  ],
  [
    'createIndex',
    (where) =>
      createIndex(collection, [{ field: 'a', direction: 1 }], { partialFilterExpression: where }),
  ],
  [
    'dropIndex',
    (where) =>
      dropIndex(collection, [{ field: 'a', direction: 1 }], { partialFilterExpression: where }),
  ],
  ['createCollection', (where) => createCollection(collection, { validator: where })],
  ['collMod', (where) => collMod(collection, { validator: where }, { checkDocuments: true })],
  [
    'setValidation',
    (where) => setValidation(collection, { enum: [where] }, { checkDocuments: true }),
  ],
];

describe('the documents an operation factory is given', () => {
  it.each(operations)('%s stores them as Extended JSON, and says so', (_factory, build) => {
    const operation = written(build(filter));
    expect(operation['valueFormat']).toBe('extendedJson');
    expect(Object.keys(operation).slice(0, 4)).toEqual([
      'id',
      'label',
      'operationClass',
      'valueFormat',
    ]);
    expect(JSON.stringify(operation)).toContain(JSON.stringify(storedFilter).slice(1, -1));
  });

  it.each(operations)('%s has the hash of what ops.json holds', (_factory, build) => {
    const operation = build(filter);
    const meta = { from: null, to: 'to', providedInvariants: [], createdAt: '' };
    expect(computeMigrationHash(meta, [operation])).toBe(
      computeMigrationHash(meta, JSON.parse(serializeMongoOps([operation]))),
    );
  });

  it.each(operations)('%s reads back with their BSON values and no marker', (_factory, build) => {
    const read = readBack(build(filter));
    expect(read).not.toHaveProperty('valueFormat');
    expect(encodeBsonValues(read)).toEqual(build(filter));
    // An id is text made from the stored form.
    expect(JSON.stringify({ ...read, id: '', name: '' })).not.toContain('$oid');
  });

  it.each(operations)('%s without such a value has no marker', (_factory, build) => {
    expect(build({ type: 'bug' })).not.toHaveProperty('valueFormat');
  });

  it.each(operations)('%s refuses undefined, naming the call and the path', (factory, build) => {
    expect(() => build({ a: { _id: undefined } })).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message: expect.stringMatching(
          factory === 'dataTransform'
            ? /^At precheck\[0\]\.source\.command\.pipeline\.0\.\$match\.a\._id, operation "data_transform\.t" holds undefined\.$/
            : new RegExp(`^At .*\\ba\\._id, ${factory} of collection events holds undefined\\.$`),
        ),
        fix: 'If no database has finished this migration, correct it: in migration.ts, write the value that is missing, since without it the operation would mean something else. Then run the file again. If a database has finished the migration, leave its files as they are, and write a new migration that goes around it.',
        nextActions: [
          {
            kind: 'edit-file',
            label:
              'If no database has finished this migration, correct it: in migration.ts, write the value that is missing, since without it the operation would mean something else',
          },
          {
            kind: 'run-command',
            label:
              'After you corrected the migration.ts of a migration that no database has finished, run the file, which writes ops.json again',
            command: 'node <migration folder>/migration.ts',
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^If a database has finished the migration, leave its files as they are/,
            ),
          },
          {
            kind: 'open-url',
            label: 'If a database has finished the migration, follow the steps for going around it',
            url: 'https://www.prisma.io/docs/orm/reference/error-reference#going-around-a-mongodb-migration-that-a-database-has-applied',
          },
        ],
      }),
    );
  });

  it.each<readonly [name: string, build: () => unknown]>([
    [
      'the filter of deleteDocuments',
      () => deleteDocuments({ collection, filter: undefined as never }),
    ],
    [
      'the filter of a raw command',
      () => dataTransform('t', { run: () => rawUpdateMany(collection, undefined as never, {}) }),
    ],
    [
      'the value a check compares with',
      () =>
        dataTransform('t', {
          check: {
            source: () => rawAggregate(collection, []),
            filter: MongoFieldFilter.of('_id', '$eq', undefined as never),
          },
          run: () => rawUpdateMany(collection, {}, {}),
        }),
    ],
    ['an optional filter', () => unsetField(collection, 'a', { filter: undefined } as never)],
    [
      'an optional filter among options',
      () => fillField({ collection, field: 'a', value: 0, filter: undefined } as never),
    ],
    ['the value of a fill', () => fillField({ collection, field: 'a', value: undefined as never })],
  ])('refuses undefined in place of %s', (_name, build) => {
    expect(build).toThrow(/ holds undefined\.$/);
  });

  it.each<readonly [name: string, build: (filter: never) => unknown]>([
    ['deleteDocuments', (given) => deleteDocuments({ collection, filter: given })],
    ['unsetField', (given) => unsetField(collection, 'a', { filter: given })],
    [
      'a raw command',
      (given) => dataTransform('t', { run: () => rawUpdateMany(collection, given, {}) }),
    ],
  ])('refuses a filter that is not a document, given to %s', (_name, build) => {
    for (const given of [null, [], at]) {
      expect(() => build(given as never)).toThrow(/filter, .* holds .* is not a document\.$/);
    }
    expect(() => build(undefined as never)).toThrow(
      expect.objectContaining({
        fix: expect.stringContaining('If you mean every document, leave the filter'),
      }),
    );
  });

  it('keeps a filter that the options inherit from a class', () => {
    class Tenant {
      readonly #filter = { at };
      constructor(readonly members: Readonly<Record<string, unknown>>) {}
      get filter() {
        return this.#filter;
      }
      get collection() {
        return collection;
      }
      get field() {
        return 'a';
      }
      get path() {
        return this.members['path'];
      }
      get value() {
        return 'x';
      }
      get from() {
        return this.members['from'];
      }
      get to() {
        return this.members['to'];
      }
    }
    const given = { filter: { at }, collection, field: 'a', value: 'x' };
    for (const [build, members] of [
      [(options: never) => unsetField(collection, 'a', options), {}],
      [castField, { from: [], to: 'int' }],
      [fillField, {}],
      [renameStoredKey, { path: '$.b', to: 'c' }],
      [removeStoredKey, { path: '$.b' }],
      [fillStoredKey, { path: '$.b' }],
      [replaceStoredValue, { from: 'x', to: 'y' }],
      [removeStoredValue, {}],
      [deleteDocuments, {}],
    ] as const) {
      expect(build(new Tenant(members) as never)).toEqual(build({ ...given, ...members } as never));
    }
  });

  it.each([
    {
      of: 'a field name of the contract',
      call: new CreateCollectionCall('events', {
        validator: { $jsonSchema: { properties: { $date: {} } } },
      }),
      change:
        'In the contract, give the field another stored name (@map in a Prisma schema); Prisma does not move the values stored under the old name',
      after: 'After you gave the field another stored name in the contract',
    },
    {
      of: 'the filter of an index in the contract',
      call: new CreateIndexCall('events', [{ field: 'a', direction: 1 }], {
        name: 'a_1',
        partialFilterExpression: { a: { $oid: '64b000000000000000000001' } },
      }),
      change: expect.stringMatching(/^If this is the filter of an index in your contract/),
      after: 'After you changed the filter in the contract',
    },
  ])(
    'names only the steps for the contract when the planner builds the operation: $of',
    ({ call, change, after }) => {
      const steps = [
        change,
        `${after}, run contract emit, with the --config of this command if it had one`,
        'Once the contract is emitted, run the command again',
      ];

      expect(() => renderOps([call])).toThrow(
        expect.objectContaining({
          code: 'MIGRATION.INVALID_OPERATION_ENTRY',
          fix: expect.not.stringContaining('migration.ts'),
          nextActions: steps.map((label) => expect.objectContaining({ label })),
        }),
      );
    },
  );

  it('ends before the steps for a dropIndex that the user wrote when the planner builds the drop', () => {
    const filter = { a: { $oid: '64b000000000000000000001' } };
    const drop = new DropIndexCall('events', [{ field: 'a', direction: 1 }], {
      name: 'a_1',
      partialFilterExpression: filter,
    });
    const labelsOf = (build: () => unknown): readonly string[] => {
      try {
        build();
      } catch (error) {
        if (isStructuredError(error)) return (error.nextActions ?? []).map(({ label }) => label);
      }
      return [];
    };
    const written = labelsOf(() => drop.toOp());
    const own = written.findIndex((label) => label.startsWith('If you wrote this dropIndex'));

    expect(own).toBeGreaterThan(0);
    expect(labelsOf(() => renderOps([drop]))).toEqual(written.slice(0, own));
    expect(written[own - 1]).toBe(
      'Once ops.json is written, run the migration with db migrate, with the same --db and --config as this command',
    );
  });

  it('finds the step that emits the contract, also in the advice of the family', () => {
    let refusal: unknown;
    try {
      setValidation(collection, { properties: { $date: {} } });
    } catch (error) {
      refusal = error;
    }
    const familySteps = isStructuredError(refusal) ? (refusal.nextActions ?? []) : [];

    expect(familySteps.map(isEmitContractStep)).toEqual(
      familySteps.map(({ label }) => label.includes('contract emit')),
    );
    for (const steps of [familySteps, ASK_EXTENSION_AUTHOR.nextActions, [emitContract('After')]]) {
      expect(steps.filter(isEmitContractStep)).toHaveLength(1);
    }
  });

  it('refuses a field named like a key of Extended JSON, and points at the contract', () => {
    expect(() => setValidation(collection, { properties: { $date: {} } })).toThrow(
      expect.objectContaining({
        message:
          'At validator.$jsonSchema.properties, setValidation of collection events holds a field with the name "$date", which Prisma cannot store.',
        fix: 'In the contract, give the field another stored name (@map in a Prisma schema), emit the contract, and run the command again. Prisma does not move the values stored under the old name. Or, if you wrote the validator in migration.ts, and no database has finished that migration, change the name there, and run the file again. If a database has finished the migration, leave its files as they are, and write a new migration that goes around it.',
        nextActions: [
          {
            kind: 'edit-file',
            label:
              'In the contract, give the field another stored name (@map in a Prisma schema); Prisma does not move the values stored under the old name',
          },
          {
            kind: 'user-choice',
            label:
              'After you gave the field another stored name in the contract, run contract emit, with the --config of this command if it had one',
          },
          { kind: 'user-choice', label: 'Once the contract is emitted, run the command again' },
          {
            kind: 'edit-file',
            label:
              'Or, if you wrote the validator in migration.ts, and no database has finished that migration, change the name there',
          },
          {
            kind: 'run-command',
            label:
              'After you corrected the migration.ts of a migration that no database has finished, run the file, which writes ops.json again',
            command: 'node <migration folder>/migration.ts',
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^If a database has finished the migration, leave its files as they are/,
            ),
          },
          {
            kind: 'open-url',
            label: 'If a database has finished the migration, follow the steps for going around it',
            url: 'https://www.prisma.io/docs/orm/reference/error-reference#going-around-a-mongodb-migration-that-a-database-has-applied',
          },
        ],
      }),
    );
  });

  it.each(operations)('%s refuses Extended JSON written by hand', (_factory, build) => {
    expect(() => build({ ref: { $oid: '64b000000000000000000001' } })).toThrow(
      expect.objectContaining({
        message: expect.stringContaining('holds a document with the key "$oid"'),
        fix: expect.stringContaining('write new ObjectId("…") instead'),
      }),
    );
  });

  it('covers validatedCollection, which creates the collection', () => {
    const [create] = validatedCollection(collection, { enum: [ref] }, []);
    expect(create).toMatchObject({ valueFormat: 'extendedJson' });
  });

  it('stores the value a fill or a replacement writes', () => {
    const value = new Decimal128('1.50');
    expect(fillField({ collection, field: 'a', value }).run[0]?.command).toMatchObject({
      update: [{ $set: { a: { $numberDecimal: '1.50' } } }],
    });
    const replace = replaceStoredValue({ collection, field: 'a', from: 'x', to: value });
    expect(replace).toMatchObject({
      label: 'Replace value "x" with Decimal128("1.50") in field a of collection events',
      valueFormat: 'extendedJson',
    });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -0])(
    'removeStoredValue refuses %s, which JSON cannot hold',
    (value) => {
      expect(() => removeStoredValue({ collection, field: 'a', value })).toThrow(
        /compares only strings, booleans, and numbers other than/,
      );
    },
  );
});

describe('ids and labels', () => {
  it('differ for two deletes that differ only in a regular expression', () => {
    const [a, b] = [/^a/, /^b/].map((name) => deleteDocuments({ collection, filter: { name } }));
    expect(a?.id).toBe(
      'documents.events.delete.where({"name":{"$regularExpression":{"pattern":"^a","options":""}}})',
    );
    expect(b?.id).not.toBe(a?.id);
    expect(a?.label).toBe(
      'Delete the documents of collection events matching {"name":BSONRegExp("^a", "")}',
    );
    expect(a?.postcheck[0]?.description).toBe(
      'no document in events matches {"name":BSONRegExp("^a", "")}',
    );
  });

  it('name one value in words', () => {
    expect(deleteDocuments({ collection, filter: { at } }).label).toBe(
      'Delete the documents of collection events whose at is ISODate("2020-01-01T00:00:00.000Z")',
    );
    expect(unsetField(collection, 'a', { filter: { ref: { $nin: [ref] } } }).label).toBe(
      'Remove field a from collection events in documents whose ref is not ObjectId("64b000000000000000000001")',
    );
  });
});

describe('encodeBsonValues', () => {
  const plan = (command: RawInsertOneCommand | RawInsertManyCommand | RawUpdateManyCommand) => ({
    collection,
    command,
    meta: rawMeta,
  });

  it('stores the documents of every raw command and of a typed aggregate', () => {
    const operation = encodeBsonValues({
      id: 'x',
      label: 'x',
      operationClass: 'data',
      name: 'x',
      precheck: [
        {
          description: 'typed',
          source: {
            collection,
            command: new AggregateCommand(collection, [
              new MongoMatchStage(MongoFieldFilter.eq('at', at)),
            ]),
            meta: rawMeta,
          },
          filter: MongoFieldFilter.eq('at', at),
          expect: 'exists',
        },
      ],
      run: [
        plan(new RawInsertOneCommand(collection, { at })),
        plan(new RawInsertManyCommand(collection, [{ at }, { ref }])),
        plan(new RawUpdateManyCommand(collection, { ref }, [{ $set: { at } }])),
        {
          collection,
          command: new RawFindOneAndUpdateCommand(collection, { ref }, { $set: { at } }),
          meta: rawMeta,
        },
      ],
      postcheck: [],
    });
    const date = { $date: '2020-01-01T00:00:00Z' };
    const oid = { $oid: '64b000000000000000000001' };
    expect(JSON.parse(serializeMongoOps([operation]))).toMatchObject([
      {
        valueFormat: 'extendedJson',
        precheck: [
          {
            source: { command: { pipeline: [{ filter: { value: date } }] } },
            filter: { value: date },
          },
        ],
        run: [
          { command: { document: { at: date } } },
          { command: { documents: [{ at: date }, { ref: oid }] } },
          { command: { filter: { ref: oid }, update: [{ $set: { at: date } }] } },
          { command: { filter: { ref: oid }, update: { $set: { at: date } } } },
        ],
      },
    ]);
    expect(encodeBsonValues(readBack(operation))).toEqual(encodeBsonValues(operation));
  });

  it('stores a value added to a stored operation, and leaves the stored ones', () => {
    const made = deleteDocuments({ collection, filter: { at } });
    const changed = encodeBsonValues({
      ...made,
      postcheck: [
        ...made.postcheck,
        {
          description: 'mine',
          source: rawAggregate(collection, [{ $match: { ref } }]),
          filter: MongoFieldFilter.of('ref', '$eq', ref as never),
          expect: 'notExists',
        },
      ],
    });
    expect(changed.run).toBe(made.run);
    expect(changed.postcheck[1]).toMatchObject({
      source: { command: { pipeline: [{ $match: { ref: { $oid: expect.any(String) } } }] } },
      filter: { value: { $oid: expect.any(String) } },
    });
  });

  it('refuses stored documents copied without the marker, and says to copy it', () => {
    const { valueFormat: _valueFormat, ...copied } = deleteDocuments({
      collection,
      filter: { at },
    });
    expect(() => encodeBsonValues(copied)).toThrow(
      expect.objectContaining({
        message: expect.stringContaining('holds a document with the key "$date"'),
        fix: expect.stringContaining('copy that operation\'s "valueFormat" field too'),
      }),
    );
  });

  it.each<readonly [stage: string, stages: readonly MongoPipelineStage[], path: string]>([
    [
      'the boundaries of a bucket',
      [
        new MongoBucketStage({
          groupBy: MongoAggFieldRef.of('at'),
          boundaries: [new Date(0), new Date(1)],
        }),
      ],
      'pipeline[0].boundaries[0]',
    ],
    [
      'the boundaries of a bucket, written as Extended JSON by hand,',
      [
        new MongoBucketStage({
          groupBy: MongoAggFieldRef.of('at'),
          boundaries: [{ $date: '2020-01-01T00:00:00Z' }, 1],
        }),
      ],
      'pipeline[0].boundaries[0]',
    ],
    [
      'the point of a geoNear',
      [
        new MongoGeoNearStage({
          near: { type: 'Point', coordinates: [new Double(1), 2] },
          distanceField: 'distance',
        }),
      ],
      'pipeline[0].near.coordinates[0]',
    ],
    [
      'a field added without an expression',
      [new MongoAddFieldsStage({ a: new Date(0) } as never)],
      'pipeline[0].fields.a',
    ],
  ])(
    'refuses a BSON value in %s of a typed query, where it is not stored',
    (_name, stages, path) => {
      const source = () => ({
        collection,
        command: new AggregateCommand(collection, stages),
        meta: rawMeta,
      });
      expect(() =>
        dataTransform('t', { check: { source }, run: () => rawUpdateMany(collection, {}, {}) }),
      ).toThrow(
        expect.objectContaining({
          code: 'MIGRATION.INVALID_OPERATION_ENTRY',
          message: expect.stringContaining(`At precheck[0].source.command.${path}, `),
          fix: expect.stringContaining('rawAggregate'),
        }),
      );
    },
  );

  it('keeps a key named __proto__ of a stage it converts a literal in', () => {
    const projection = Object.fromEntries([
      ['__proto__', MongoAggLiteral.of(new Long(5) as never)],
    ]);
    const source = () => ({
      collection,
      command: new AggregateCommand(collection, [new MongoProjectStage(projection)]),
      meta: rawMeta,
    });
    const operation = dataTransform('t', {
      check: { source },
      run: () => rawUpdateMany(collection, {}, {}),
    });
    expect(JSON.stringify(operation.precheck)).toContain(
      '"projection":{"__proto__":{"kind":"literal","value":{"$numberLong":"5"}}}',
    );
  });

  it('refuses a BSON value in a typed update, and names the raw command to use', () => {
    const command = new UpdateManyCommand(
      collection,
      MongoFieldFilter.of('at', '$lt', at as never),
      {
        $set: { done: true },
      } as never,
    );
    const run = () => ({ collection, command, meta: rawMeta });
    expect(() => dataTransform('t', { run })).toThrow(
      expect.objectContaining({
        message: expect.stringMatching(/^At run\[0\]\.command\.filter\.value, /),
        fix: expect.stringMatching(
          /rawUpdateMany\(…\) or rawAggregate\(…\), or delete with deleteDocuments\(/,
        ),
      }),
    );
  });

  it('takes an operation or a query plan that is an instance of a class, whose members JSON keeps', () => {
    class Made {
      constructor(members: object) {
        Object.assign(this, members);
      }
    }
    const made = deleteDocuments({ collection, filter: { a: 1 } });
    const instance = new Made({ ...made, run: made.run.map((plan) => new Made(plan)) });
    expect(JSON.stringify(encodeBsonValues(instance as never))).toBe(JSON.stringify(made));
  });

  it('names an operation that JSON would replace as a whole without a place', () => {
    const made = deleteDocuments({ collection, filter: { a: 1 } });
    expect(() => encodeBsonValues({ ...made, toJSON: () => 'x' } as never)).toThrow(
      /^Operation ".*" holds /,
    );
  });

  it.each(['other', null])('refuses the field valueFormat with %j', (valueFormat) => {
    const operation = { ...deleteDocuments({ collection, filter: { a: 1 } }), valueFormat };
    expect(() => encodeBsonValues(operation as never)).toThrow(/^The field valueFormat of /);
  });

  it('sets the field valueFormat where an operation has it as undefined', () => {
    const { valueFormat: _valueFormat, ...live } = readBack(
      deleteDocuments({ collection, filter }),
    );
    expect(encodeBsonValues({ ...live, valueFormat: undefined } as never)).toEqual(
      deleteDocuments({ collection, filter }),
    );
  });

  it.each([
    ['a date', at],
    ['a function', () => 1],
    ['NaN', Number.NaN],
    ['undefined in an array', [undefined]],
    ['Extended JSON written by hand', { $date: '2020-01-01T00:00:00Z' }],
    ['an array with a toJSON method', Object.assign([1], { toJSON: () => 'x' })],
  ])(
    'refuses %s outside the documents of an operation, where ops.json would lose it',
    (_name, note) => {
      const made = deleteDocuments({ collection, filter });
      const [run] = made.run;
      const operation = {
        ...made,
        run: [{ ...run, meta: { ...rawMeta, annotations: { user: { note } } } }],
      };
      expect(() => encodeBsonValues(operation as never)).toThrow(
        expect.objectContaining({
          code: 'MIGRATION.INVALID_OPERATION_ENTRY',
          message: expect.stringMatching(
            /^At run\[0\]\.meta\.annotations\.user\.note(?:\[0\])?, operation ".*" holds a value JSON cannot hold, or Extended JSON, outside the documents of the operation\.$/,
          ),
        }),
      );
    },
  );

  it("is applied to the operation of another package's call", () => {
    const { valueFormat: _valueFormat, ...live } = readBack(
      deleteDocuments({ collection, filter }),
    );
    const call = { factoryName: 'theirs', toOp: () => live } as unknown as OpFactoryCall;
    expect(renderOps([call])).toEqual([deleteDocuments({ collection, filter })]);
  });
});

describe('the result shape of a query', () => {
  const shaped = {
    ...rawAggregate(collection, [{ $match: { a: 1 } }]),
    resultShape: { kind: 'unknown' as const },
  };
  const made = dataTransform('t', { check: { source: () => shaped }, run: () => shaped });

  it('is not stored by dataTransform', () => {
    expect(serializeMongoOps([made])).not.toContain('resultShape');
    expect(made.run).toEqual([rawAggregate(collection, [{ $match: { a: 1 } }])]);
  });

  it("is not stored for the operation of another package's call", () => {
    const operation = { ...made, run: [shaped] };
    const call = { factoryName: 'theirs', toOp: () => operation } as unknown as OpFactoryCall;
    expect(renderOps([call])).toEqual([made]);
  });
});

describe('reading ops.json', () => {
  const stored = (valueFormat: unknown, document: unknown) => ({
    ...written(deleteDocuments({ collection, filter: { a: 1 } })),
    ...(valueFormat === undefined ? {} : { valueFormat }),
    run: [
      {
        collection,
        command: { kind: 'rawDeleteMany', collection, filter: document },
        meta: rawMeta,
      },
    ],
  });

  it('leaves the documents of an operation without the marker as they are', () => {
    const document = { a: { $date: '2020-01-01T00:00:00Z' }, b: { $oid: 'any' } };
    expect(deserializeMongoOp(stored(undefined, document))).toMatchObject({
      run: [{ command: { filter: document } }],
    });
  });

  it.each([
    ['a marker it does not know', 'extendedJson2', {}, /valueFormat must be "extendedJson"/],
    ['a value not in stored form', 'extendedJson', { a: { $oid: 'any' } }, /not Extended JSON/],
  ])('refuses %s', (_name, valueFormat, document, reason) => {
    expect(() => deserializeMongoOps([stored(valueFormat, document)])).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message: expect.stringMatching(reason),
      }),
    );
  });

  it('keeps a key named __proto__ in a document it rebuilds without undefined members', () => {
    const document = Object.fromEntries([['__proto__', { a: undefined, b: 1 }]]);
    const read = deserializeMongoOp(stored(undefined, document));
    expect(JSON.stringify(read)).toContain('"filter":{"__proto__":{"b":1}}');
  });

  it('names the place of a refused value', () => {
    expect(() => deserializeMongoOps([stored('extendedJson', { a: [{ $oid: 'any' }] })])).toThrow(
      expect.objectContaining({
        meta: expect.objectContaining({ path: 'run[0].command.filter.a.0' }),
      }),
    );
  });

  it('reads NaN and a regular expression with s as the driver writes them', () => {
    const read = readBack(deleteDocuments({ collection, filter: { a: Number.NaN, b: /a.b/s } }));
    expect(read).toMatchObject({
      run: [{ command: { filter: { a: Number.NaN, b: new BSONRegExp('a.b', 's') } } }],
    });
  });
});

describe('the edit that keeps the documents a removal found', () => {
  it('builds the BSON values of its filter', () => {
    const call = new RemoveStoredValueCall({ collection, field: 'a', value: 'x', filter: { ref } });
    expect(callInSentence(call)).toBe(
      'removeStoredValue({ collection: "events", field: "a", value: "x", filter: { ref: new ObjectId("64b000000000000000000001") } })',
    );
  });
});

it('a check on an index source is not a document', () => {
  const operation = createIndex(collection, [{ field: 'a', direction: 1 }]);
  expect(operation.precheck[0]?.source).toBeInstanceOf(ListIndexesCommand);
  expect(encodeBsonValues(operation)).toBe(operation);
});
