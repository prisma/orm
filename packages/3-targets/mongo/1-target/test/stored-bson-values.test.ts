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
  type AnyMongoCommand,
  DeleteManyCommand,
  FindOneAndDeleteCommand,
  InsertOneCommand,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAndExpr,
  MongoBucketStage,
  MongoExprFilter,
  type MongoFilterExpr,
  MongoGeoNearStage,
  MongoLimitStage,
  MongoLookupStage,
  MongoMatchStage,
  MongoNotExpr,
  type MongoPipelineStage,
  MongoProjectStage,
  RawFindOneAndUpdateCommand,
  RawInsertManyCommand,
  RawInsertOneCommand,
  RawUpdateManyCommand,
  UpdateManyCommand,
} from '@internal/mongo-query-ast/execution';
import { type Document, MongoParamRef, MongoPreparedParamRef } from '@internal/mongo-value';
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
import { callInSentence, RemoveStoredValueCall } from '../src/core/migrations/op-factory-call';
import { renderOps } from '../src/core/migrations/render-ops';

const at = new Date('2020-01-01T00:00:00Z');
const ref = new ObjectId('64b000000000000000000001');
const filter = { at, ref, n: { $gt: new Long(5) } };
const storedFilter = {
  at: { $date: '2020-01-01T00:00:00Z' },
  ref: { $oid: '64b000000000000000000001' },
  n: { $gt: { $numberLong: '5' } },
};
const collection = 'events';
const all = MongoFieldFilter.neq('a', null);
const rawMeta = { target: 'mongo', storageHash: '', lane: 'mongo-raw' };

function written(operation: AnyMongoMigrationOperation): Document {
  return JSON.parse(serializeMongoOps([operation]))[0];
}

function readBack(operation: AnyMongoMigrationOperation): AnyMongoMigrationOperation {
  return deserializeMongoOp(written(operation));
}

/** What `build` returns, or a rejection for what it throws: `dataTransform` returns a promise, and the other factories throw. */
async function built<T>(build: () => T | Promise<T>): Promise<T> {
  return build();
}

const operations: ReadonlyArray<
  readonly [
    factory: string,
    build: (filter: Document) => AnyMongoMigrationOperation | Promise<AnyMongoMigrationOperation>,
  ]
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
  it.each(operations)('%s stores them as Extended JSON, and says so', async (_factory, build) => {
    const operation = written(await build(filter));
    expect(operation['valueFormat']).toBe('extendedJson');
    expect(Object.keys(operation).slice(0, 4)).toEqual([
      'id',
      'label',
      'operationClass',
      'valueFormat',
    ]);
    expect(JSON.stringify(operation)).toContain(JSON.stringify(storedFilter).slice(1, -1));
  });

  it.each(operations)('%s has the hash of what ops.json holds', async (_factory, build) => {
    const operation = await build(filter);
    const meta = { from: null, to: 'to', providedInvariants: [], createdAt: '' };
    expect(computeMigrationHash(meta, [operation])).toBe(
      computeMigrationHash(meta, JSON.parse(serializeMongoOps([operation]))),
    );
  });

  it.each(operations)(
    '%s reads back with their BSON values and no marker',
    async (_factory, build) => {
      const read = readBack(await build(filter));
      expect(read).not.toHaveProperty('valueFormat');
      expect(await encodeBsonValues(read)).toEqual(await build(filter));
      // An id is text made from the stored form.
      expect(JSON.stringify({ ...read, id: '', name: '' })).not.toContain('$oid');
    },
  );

  it.each(operations)('%s without such a value has no marker', async (_factory, build) => {
    expect(await build({ type: 'bug' })).not.toHaveProperty('valueFormat');
  });

  it.each(operations)(
    '%s refuses undefined, naming the call and the path',
    async (factory, build) => {
      await expect(built(() => build({ a: { _id: undefined } }))).rejects.toThrow(
        expect.objectContaining({
          code: 'MIGRATION.INVALID_OPERATION_ENTRY',
          message: expect.stringMatching(
            factory === 'dataTransform'
              ? /^At precheck\[0\]\.source\.command\.pipeline\.0\.\$match\.a\._id, operation "data_transform\.t" holds undefined\.$/
              : new RegExp(`^At .*\\ba\\._id, ${factory} of collection events holds undefined\\.$`),
          ),
          fix: 'In migration.ts, write the value that is missing, since without it the operation would mean something else. Then run the file again.',
        }),
      );
    },
  );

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
  ])('refuses undefined in place of %s', async (_name, build) => {
    await expect(built(build)).rejects.toThrow(/ holds undefined\.$/);
  });

  it.each<readonly [name: string, build: (filter: never) => unknown]>([
    ['deleteDocuments', (given) => deleteDocuments({ collection, filter: given })],
    ['unsetField', (given) => unsetField(collection, 'a', { filter: given })],
    [
      'a raw command',
      (given) => dataTransform('t', { run: () => rawUpdateMany(collection, given, {}) }),
    ],
  ])('refuses a filter that is not a document, given to %s', async (_name, build) => {
    for (const given of [null, [], at]) {
      await expect(built(() => build(given as never))).rejects.toThrow(
        /filter, .* holds .* is not a document\.$/,
      );
    }
    await expect(built(() => build(undefined as never))).rejects.toThrow(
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

  it('refuses a field named like a key of Extended JSON, and points at the contract', () => {
    expect(() => setValidation(collection, { properties: { $date: {} } })).toThrow(
      expect.objectContaining({
        message:
          'At validator.$jsonSchema.properties, setValidation of collection events holds a field with the name "$date", which Prisma cannot store.',
        fix: 'In the contract, give the field another stored name (@map in a Prisma schema), emit the contract, and run the command again. If you wrote the validator in migration.ts, change the name there.',
      }),
    );
  });

  it.each(operations)('%s refuses Extended JSON written by hand', async (_factory, build) => {
    await expect(built(() => build({ ref: { $oid: '64b000000000000000000001' } }))).rejects.toThrow(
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

  it('stores the documents of every raw command, and a typed aggregate as a raw one', async () => {
    const operation = await encodeBsonValues({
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
            source: {
              command: { kind: 'rawAggregate', pipeline: [{ $match: { at: { $eq: date } } }] },
            },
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
    expect(await encodeBsonValues(readBack(operation))).toEqual(await encodeBsonValues(operation));
  });

  it('stores a value added to a stored operation, and leaves the stored ones', async () => {
    const made = deleteDocuments({ collection, filter: { at } });
    const changed = await encodeBsonValues({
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

  it('refuses stored documents copied without the marker, and says to copy it', async () => {
    const { valueFormat: _valueFormat, ...copied } = deleteDocuments({
      collection,
      filter: { at },
    });
    await expect(encodeBsonValues(copied)).rejects.toThrow(
      expect.objectContaining({
        message: expect.stringContaining('holds a document with the key "$date"'),
        fix: expect.stringContaining('copy that operation\'s "valueFormat" field too'),
      }),
    );
  });

  it('stores a BSON value anywhere in a typed query', async () => {
    const stages: readonly MongoPipelineStage[] = [
      new MongoGeoNearStage({
        near: { type: 'Point', coordinates: [new Double(1), 2] },
        distanceField: 'distance',
      }),
      new MongoProjectStage(
        Object.fromEntries([['__proto__', MongoAggLiteral.of(new Long(5) as never)]]),
      ),
      new MongoBucketStage({ groupBy: MongoAggFieldRef.of('at'), boundaries: [new Date(0), at] }),
    ];
    const operation = await dataTransform('t', {
      check: {
        source: () => ({
          collection,
          command: new AggregateCommand(collection, stages),
          meta: rawMeta,
        }),
      },
      run: () => ({
        collection,
        command: new UpdateManyCommand(collection, MongoFieldFilter.of('at', '$lt', at as never), {
          $set: { ref: ref as never },
        }),
        meta: rawMeta,
      }),
    });
    const [stored] = JSON.parse(serializeMongoOps([operation]));
    expect(stored.valueFormat).toBe('extendedJson');
    expect(JSON.stringify(stored.precheck[0].source.command)).toBe(
      '{"kind":"rawAggregate","collection":"events","pipeline":[' +
        '{"$geoNear":{"near":{"type":"Point","coordinates":[{"$numberDouble":"1.0"},2]},"distanceField":"distance"}},' +
        '{"$project":{"__proto__":{"$numberLong":"5"}}},' +
        '{"$bucket":{"groupBy":"$at","boundaries":[{"$date":"1970-01-01T00:00:00Z"},{"$date":"2020-01-01T00:00:00Z"}]}}]}',
    );
    expect(stored.run[0].command).toEqual({
      kind: 'rawUpdateMany',
      collection,
      filter: { at: { $lt: { $date: '2020-01-01T00:00:00Z' } } },
      update: { $set: { ref: { $oid: '64b000000000000000000001' } } },
    });
  });

  it.each<readonly [name: string, command: AnyMongoCommand, at: string, holds: string]>([
    [
      'in a filter',
      new UpdateManyCommand(collection, MongoFieldFilter.eq('ref', new MongoParamRef('x')), {}),
      'run[0].command.filter.ref.$eq',
      'a value that waits for the codec of its field (a MongoParamRef)',
    ],
    [
      'in a stage',
      new AggregateCommand(collection, [
        new MongoLimitStage(new MongoPreparedParamRef('take', 'mongo/int32@1', false)),
      ]),
      'run[0].command.pipeline.0.$limit',
      'a placeholder of a prepared statement',
    ],
    [
      'outside a document',
      new FindOneAndDeleteCommand(collection, MongoFieldFilter.eq('a', 1), {
        a: new MongoParamRef(1) as never,
      }),
      'run[0].command.sort.a',
      'a value JSON cannot hold, or Extended JSON, outside the documents of the operation',
    ],
  ])('refuses a value %s that has no stored form yet', async (_name, command, place, holds) => {
    const run = () => ({ collection, command, meta: rawMeta });
    await expect(dataTransform('t', { run })).rejects.toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message: `At ${place}, operation "data_transform.t" holds ${holds}.`,
      }),
    );
  });

  it.each<readonly [name: string, filter: MongoFilterExpr, found: string, instead: string]>([
    [
      'eq',
      MongoFieldFilter.eq('state', /^op/i as never),
      'f.state.eq(/^op/i)',
      'f.state.in([/^op/i])',
    ],
    [
      'ne',
      MongoFieldFilter.neq('state', /^op/ as never),
      'f.state.ne(/^op/)',
      'f.state.nin([/^op/])',
    ],
    [
      'a nested condition',
      MongoAndExpr.of([all, new MongoNotExpr(MongoFieldFilter.eq('a.b', /x/ as never))]),
      'f.rawPath("a.b").eq(/x/)',
      'f.rawPath("a.b").in([/x/])',
    ],
    [
      'a BSONRegExp',
      MongoFieldFilter.eq('a', new BSONRegExp('x') as never),
      'f.a.eq(new BSONRegExp(…))',
      'f.a.in([new BSONRegExp(…)])',
    ],
  ])('refuses a regular expression in %s of a query', async (_name, given, found, instead) => {
    const plan = (command: AnyMongoCommand) => () => ({ collection, command, meta: rawMeta });
    const nested = new MongoLookupStage({
      from: 'b',
      as: 'b',
      pipeline: [new MongoMatchStage(given)],
    });
    for (const command of [
      new DeleteManyCommand(collection, given),
      new AggregateCommand(collection, [nested]),
    ]) {
      await expect(dataTransform('t', { run: plan(command) })).rejects.toThrow(
        expect.objectContaining({
          code: 'MIGRATION.INVALID_OPERATION_ENTRY',
          message: expect.stringContaining(
            `holds ${found}, which compares with the regular expression itself`,
          ),
          fix: `In migration.ts, write ${instead}. Then run the file again.`,
        }),
      );
    }
  });

  it('refuses a document of an insert that contains itself, with its path', async () => {
    const document: Record<string, unknown> = { a: 1 };
    document['self'] = document;
    const command = new InsertOneCommand(collection, document as never);
    await expect(
      dataTransform('t', { run: () => ({ collection, command, meta: rawMeta }) }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message: expect.stringMatching(
          /^At run\[0\]\.command\.document\.self, .* a circular reference/,
        ),
      }),
    );
  });

  it('takes a regular expression where MongoDB matches text with it, and where it is stored', async () => {
    const filter = MongoFieldFilter.in('state', [/^op/i as never]);
    const command = new UpdateManyCommand(collection, filter, { $set: { pattern: /x/ as never } });
    const operation = await dataTransform('t', {
      run: () => ({ collection, command, meta: rawMeta }),
    });
    expect(JSON.stringify(operation.run)).toContain('{"state":{"$in":[{"$regularExpression":');
  });

  it.each<readonly [name: string, filter: unknown, at: string]>([
    ['an object of fields and values', { state: 'open' }, 'precheck[0].filter'],
    [
      'an aggregation expression',
      MongoAndExpr.of([
        MongoFieldFilter.eq('a', 1),
        new MongoNotExpr(MongoExprFilter.of(MongoAggFieldRef.of('a'))),
      ]),
      'precheck[0].filter.exprs[1].expr',
    ],
  ])(
    'refuses %s as the filter of a check, which db migrate could not read',
    async (_name, given, place) => {
      const source = () => rawAggregate(collection, []);
      await expect(
        dataTransform('t', { check: { source, filter: given as never }, run: source }),
      ).rejects.toThrow(
        expect.objectContaining({
          message: `At ${place}, operation "data_transform.t" holds a filter that a check cannot evaluate.`,
          fix: expect.stringContaining("the $match of the check's query"),
        }),
      );
    },
  );

  it.each<readonly [name: string, command: unknown]>([
    [
      'a spread copy of an update',
      { ...new UpdateManyCommand(collection, all, { $set: { a: 1 } }) },
    ],
    ['a pipeline read from JSON', JSON.parse(JSON.stringify(new AggregateCommand(collection, [])))],
    ['no command', undefined],
  ])('refuses %s, which db migrate could not read', async (_name, command) => {
    const run = () => ({ collection, command, meta: rawMeta }) as never;
    await expect(dataTransform('t', { run })).rejects.toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message: expect.stringMatching(
          /^At run\[0\]\.command, operation "data_transform\.t" holds something other than a command/,
        ),
        fix: expect.stringContaining('pass the query as the query builder made it'),
      }),
    );
  });

  it('says which filter to write for a check made by hand that has none', async () => {
    const made = deleteDocuments({ collection, filter: { a: 1 } });
    const { filter: _filter, ...check } = made.postcheck[0] ?? {};
    await expect(encodeBsonValues({ ...made, postcheck: [check] } as never)).rejects.toThrow(
      expect.objectContaining({
        message: expect.stringContaining('holds a check without a filter'),
        fix: expect.stringContaining('write MongoExistsExpr.exists("_id") as the filter'),
      }),
    );
  });

  it('does not send the filter of an index check to a $match it has not', async () => {
    const made = createIndex(collection, [{ field: 'a', direction: 1 }]);
    const precheck = made.precheck.map((check) => ({ ...check, filter: { name: 'a_1' } }));
    await expect(encodeBsonValues({ ...made, precheck } as never)).rejects.toThrow(
      expect.objectContaining({ fix: expect.stringContaining('MongoFieldFilter.eq("name"') }),
    );
  });

  it('takes an operation or a query plan that is an instance of a class, whose members JSON keeps', async () => {
    class Made {
      constructor(members: object) {
        Object.assign(this, members);
      }
    }
    const made = deleteDocuments({ collection, filter: { a: 1 } });
    const instance = new Made({ ...made, run: made.run.map((plan) => new Made(plan)) });
    expect(JSON.stringify(await encodeBsonValues(instance as never))).toBe(JSON.stringify(made));
  });

  it('names an operation that JSON would replace as a whole without a place', async () => {
    const made = deleteDocuments({ collection, filter: { a: 1 } });
    await expect(encodeBsonValues({ ...made, toJSON: () => 'x' } as never)).rejects.toThrow(
      /^Operation ".*" holds /,
    );
  });

  it.each(['other', null])('refuses the field valueFormat with %j', async (valueFormat) => {
    const operation = { ...deleteDocuments({ collection, filter: { a: 1 } }), valueFormat };
    await expect(encodeBsonValues(operation as never)).rejects.toThrow(
      /^The field valueFormat of /,
    );
  });

  it('sets the field valueFormat where an operation has it as undefined', async () => {
    const { valueFormat: _valueFormat, ...live } = readBack(
      deleteDocuments({ collection, filter }),
    );
    expect(await encodeBsonValues({ ...live, valueFormat: undefined } as never)).toEqual(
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
    async (_name, note) => {
      const made = deleteDocuments({ collection, filter });
      const [run] = made.run;
      const operation = {
        ...made,
        run: [{ ...run, meta: { ...rawMeta, annotations: { user: { note } } } }],
      };
      await expect(encodeBsonValues(operation as never)).rejects.toThrow(
        expect.objectContaining({
          code: 'MIGRATION.INVALID_OPERATION_ENTRY',
          message: expect.stringMatching(
            /^At run\[0\]\.meta\.annotations\.user\.note(?:\[0\])?, operation ".*" holds a value JSON cannot hold, or Extended JSON, outside the documents of the operation\.$/,
          ),
        }),
      );
    },
  );

  it("is applied to the operation of another package's call", async () => {
    const { valueFormat: _valueFormat, ...live } = readBack(
      deleteDocuments({ collection, filter }),
    );
    const call = { factoryName: 'theirs', toOp: () => live } as unknown as OpFactoryCall;
    expect(await Promise.all(renderOps([call]))).toEqual([deleteDocuments({ collection, filter })]);
  });
});

describe('the result shape of a query', async () => {
  const shaped = {
    ...rawAggregate(collection, [{ $match: { a: 1 } }]),
    resultShape: { kind: 'unknown' as const },
  };
  const made = await dataTransform('t', { check: { source: () => shaped }, run: () => shaped });

  it('is not stored by dataTransform', () => {
    expect(serializeMongoOps([made])).not.toContain('resultShape');
    expect(made.run).toEqual([rawAggregate(collection, [{ $match: { a: 1 } }])]);
  });

  it("is not stored for the operation of another package's call", async () => {
    const operation = { ...made, run: [shaped] };
    const call = { factoryName: 'theirs', toOp: () => operation } as unknown as OpFactoryCall;
    expect(await Promise.all(renderOps([call]))).toEqual([made]);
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

it('a check on an index source is not a document', async () => {
  const operation = createIndex(collection, [{ field: 'a', direction: 1 }]);
  expect(operation.precheck[0]?.source).toBeInstanceOf(ListIndexesCommand);
  expect(await encodeBsonValues(operation)).toBe(operation);
});
