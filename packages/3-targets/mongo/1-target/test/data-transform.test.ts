import { CliStructuredError } from '@internal/errors/control';
import { placeholder } from '@internal/errors/migration';
import type {
  AnyMongoMigrationOperation,
  MongoDmlOperation,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  InsertManyCommand,
  MongoAddFieldsStage,
  MongoAggAccumulator,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggOperator,
  type MongoExistsExpr,
  MongoFieldFilter,
  type MongoFilterExpr,
  MongoGroupStage,
  MongoLimitStage,
  MongoMatchStage,
  MongoOutStage,
  type MongoPipelineStage,
  MongoProjectStage,
  type MongoQueryPlan,
  MongoSkipStage,
  RawAggregateCommand,
  RawUpdateManyCommand,
  UpdateOneCommand,
} from '@internal/mongo-query-ast/execution';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';
import { dataTransform } from '../src/core/migrations/migration-factories';
import {
  deserializeMongoOps,
  serializeMongoOps,
} from '../src/core/migrations/mongo-ops-serializer';

function asDataTransformOp(op: AnyMongoMigrationOperation): MongoDmlOperation {
  if (op.operationClass !== 'data') {
    throw new Error('Expected data transform operation');
  }
  return op as MongoDmlOperation;
}

function makePlanMeta() {
  return {
    target: 'mongo' as const,
    storageHash: 'test',
    lane: 'mongo-raw',
  };
}

function makeCheckPlan(): MongoQueryPlan {
  return {
    collection: 'users',
    command: new AggregateCommand('users', [
      new MongoMatchStage(MongoFieldFilter.eq('status', null)),
      new MongoLimitStage(1),
    ]),
    meta: { ...makePlanMeta(), lane: 'mongo-pipeline' },
  };
}

function makeRunPlan(): MongoQueryPlan {
  return {
    collection: 'users',
    command: new RawUpdateManyCommand(
      'users',
      { status: { $exists: false } },
      { $set: { status: 'active' } },
    ),
    meta: makePlanMeta(),
  };
}

describe('dataTransform', () => {
  it('produces correct operation structure with check', () => {
    const op = dataTransform('backfill-status', {
      check: {
        source: () => makeCheckPlan(),
      },
      run: () => makeRunPlan(),
    });

    expect(op.id).toBe('data_transform.backfill-status');
    expect(op.label).toBe('Data transform: backfill-status');
    expect(op.operationClass).toBe('data');
    expect(op.name).toBe('backfill-status');
    expect(op.precheck).toHaveLength(1);
    expect(op.postcheck).toHaveLength(1);
  });

  it('populates precheck and postcheck from check config', () => {
    const op = dataTransform('test', {
      check: {
        source: () => makeCheckPlan(),
        expect: 'exists',
        description: 'custom description',
      },
      run: () => makeRunPlan(),
    });

    expect(op.precheck).toHaveLength(1);
    expect(op.precheck[0]!.description).toBe('custom description');
    expect(op.precheck[0]!.expect).toBe('exists');
    expect(op.precheck[0]!.source.command.kind).toBe('rawAggregate');

    expect(op.postcheck).toHaveLength(1);
    expect(op.postcheck[0]!.description).toBe('custom description');
    expect(op.postcheck[0]!.expect).toBe('notExists');
  });

  it('defaults precheck expect to exists and inverts for postcheck', () => {
    const op = dataTransform('test', {
      check: { source: () => makeCheckPlan() },
      run: () => makeRunPlan(),
    });

    expect(op.precheck[0]!.expect).toBe('exists');
    expect(op.postcheck[0]!.expect).toBe('notExists');
  });

  it('defaults filter to match-all (MongoExistsExpr _id)', () => {
    const op = dataTransform('test', {
      check: { source: () => makeCheckPlan() },
      run: () => makeRunPlan(),
    });

    const filter = op.precheck[0]!.filter;
    expect(filter.kind).toBe('exists');
    const existsFilter = filter as MongoExistsExpr;
    expect(existsFilter.field).toBe('_id');
    expect(existsFilter.exists).toBe(true);
  });

  it('accepts custom filter', () => {
    const customFilter = MongoFieldFilter.eq('status', 'active');
    const op = dataTransform('test', {
      check: {
        source: () => makeCheckPlan(),
        filter: customFilter,
      },
      run: () => makeRunPlan(),
    });

    expect(op.precheck[0]!.filter.kind).toBe('field');
  });

  it('auto-generates description when omitted', () => {
    const op = dataTransform('backfill-status', {
      check: { source: () => makeCheckPlan() },
      run: () => makeRunPlan(),
    });

    expect(op.precheck[0]!.description).toBe('Check for data transform: backfill-status');
  });

  it('produces empty precheck/postcheck when check is omitted', () => {
    const op = dataTransform('seed-defaults', {
      run: () => makeRunPlan(),
    });

    expect(op.precheck).toHaveLength(0);
    expect(op.postcheck).toHaveLength(0);
  });

  it('forwards invariantId onto the op when supplied', () => {
    const op = dataTransform('backfill-status', {
      invariantId: 'backfill-user-status',
      run: () => makeRunPlan(),
    });

    expect(op.invariantId).toBe('backfill-user-status');
  });

  it('omits invariantId when not supplied', () => {
    const op = dataTransform('seed-defaults', {
      run: () => makeRunPlan(),
    });

    expect(op).not.toHaveProperty('invariantId');
  });

  it('resolves check source closure and calls .build() on Buildable', () => {
    const buildable = { build: () => makeCheckPlan() };
    const op = dataTransform('test', {
      check: { source: () => buildable },
      run: () => makeRunPlan(),
    });

    expect(op.precheck[0]!.source.command.kind).toBe('rawAggregate');
  });

  it('resolves run closure and calls .build() on Buildable', () => {
    const buildable = { build: () => makeRunPlan() };
    const op = dataTransform('test', {
      run: () => buildable,
    });

    expect(op.run).toHaveLength(1);
    expect(op.run[0]!.command.kind).toBe('rawUpdateMany');
  });

  it('propagates placeholder() errors from check.source as structured CliStructuredError (MIGRATION.UNFILLED_PLACEHOLDER)', () => {
    let thrown: unknown;
    try {
      dataTransform('backfill-product-status', {
        check: {
          source: () => placeholder('backfill-product-status:check.source'),
        },
        run: () => makeRunPlan(),
      });
    } catch (error) {
      thrown = error;
    }

    expect(CliStructuredError.is(thrown)).toBe(true);
    expect(thrown).toMatchObject({
      code: 'MIGRATION.UNFILLED_PLACEHOLDER',
      meta: { slot: 'backfill-product-status:check.source' },
    });
  });

  it('propagates placeholder() errors from run as structured CliStructuredError (MIGRATION.UNFILLED_PLACEHOLDER)', () => {
    let thrown: unknown;
    try {
      dataTransform('backfill-product-status', {
        run: () => placeholder('backfill-product-status:run'),
      });
    } catch (error) {
      thrown = error;
    }

    expect(CliStructuredError.is(thrown)).toBe(true);
    expect(thrown).toMatchObject({
      code: 'MIGRATION.UNFILLED_PLACEHOLDER',
      meta: { slot: 'backfill-product-status:run' },
    });
  });
});

it('stores a constant with $literal where MongoDB would read it as something else', () => {
  const operation = dataTransform('t', {
    run: () => ({
      collection: 'users',
      command: new AggregateCommand('users', [
        new MongoProjectStage({ n: MongoAggLiteral.of(5) }),
        new MongoAddFieldsStage({ a: MongoAggLiteral.of({ b: 1 }) }),
        new MongoOutStage('copies'),
      ]),
      meta: makePlanMeta(),
    }),
  });
  expect(operation.run[0]?.command).toMatchObject({
    kind: 'rawAggregate',
    pipeline: [
      { $project: { n: { $literal: 5 } } },
      { $addFields: { a: { $literal: { b: 1 } } } },
      { $out: 'copies' },
    ],
  });
});

describe('the check of a transform that inserts', () => {
  const insert = (collection: string): MongoQueryPlan => ({
    collection,
    command: new InsertManyCommand(collection, [{ _id: 'berlin' }]),
    meta: makePlanMeta(),
  });

  it('says for several documents to write one transform for each, since one check cannot tell which are missing', () => {
    expect(() =>
      dataTransform('add-depots', {
        check: { source: () => makeCheckPlan() },
        run: () => ({
          ...insert('users'),
          command: new InsertManyCommand('users', [{ _id: 'berlin' }, { _id: 'bonn' }]),
        }),
      }),
    ).toThrow(
      expect.objectContaining({
        fix: expect.stringContaining('write one data transform for each document'),
      }),
    );
  });

  it('is refused when it expects to find a document in the collection it inserts into', () => {
    expect(() =>
      dataTransform('add-depot', {
        check: { source: () => makeCheckPlan() },
        run: () => insert('users'),
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message: expect.stringContaining(
          '"data_transform.add-depot" runs only if its check finds a document',
        ),
        fix: expect.stringMatching(
          /If no database has applied this migration.*expect: 'notExists'.*If a database has applied it, leave its files as they are, and write a new migration/,
        ),
      }),
    );
  });

  it.each<readonly [name: string, options: Parameters<typeof dataTransform>[1]]>([
    [
      'expects to find none',
      { check: { source: () => makeCheckPlan(), expect: 'notExists' }, run: () => insert('users') },
    ],
    [
      'reads another collection',
      { check: { source: () => makeCheckPlan() }, run: () => insert('depots') },
    ],
    [
      'does more than match',
      {
        check: {
          source: () => ({
            ...makeCheckPlan(),
            command: new RawAggregateCommand('users', [
              { $match: { status: null } },
              { $group: { _id: null, n: { $sum: 1 } } },
              { $match: { n: { $lt: 2 } } },
            ]),
          }),
        },
        run: () => insert('users'),
      },
    ],
  ])('is taken when it %s', (_name, options) => {
    expect(dataTransform('add-depot', options).precheck).toHaveLength(1);
  });
});

describe('the check of a transform that upserts', () => {
  const berlin = MongoFieldFilter.eq('_id', 'berlin');
  const upsert = (filter: MongoFilterExpr, isUpsert = true): MongoQueryPlan => ({
    collection: 'users',
    command: new UpdateOneCommand('users', filter, { $set: { name: 'Berlin' } }, isUpsert),
    meta: makePlanMeta(),
  });
  const find =
    (filter: MongoFilterExpr, ...stages: MongoPipelineStage[]) =>
    () => ({
      collection: 'users',
      command: new AggregateCommand('users', [new MongoMatchStage(filter), ...stages]),
      meta: makePlanMeta(),
    });

  it('is refused for an ObjectId, too', () => {
    const byId = () =>
      MongoFieldFilter.eq('_id', new ObjectId('64b000000000000000000001') as never);
    expect(() =>
      dataTransform('t', {
        check: { source: find(byId(), new MongoLimitStage(1)) },
        run: () => upsert(byId()),
      }),
    ).toThrow(expect.objectContaining({ code: 'MIGRATION.INVALID_OPERATION_ENTRY' }));
  });

  it('is refused when it expects to find a document, with the filter of the upsert', () => {
    expect(() =>
      dataTransform('t', {
        check: { source: find(berlin, new MongoLimitStage(1)) },
        run: () => upsert(MongoFieldFilter.eq('_id', 'berlin')),
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message: expect.stringContaining('is an upsert with the filter of the check'),
        fix: expect.stringMatching(
          /add expect: 'notExists' to the check.*To insert or update it, leave the check out, if the update gives the same result when it runs twice/,
        ),
      }),
    );
  });

  const open = MongoFieldFilter.eq('state', 'open');

  it.each<readonly [name: string, options: Parameters<typeof dataTransform>[1]]>([
    [
      'expects to find none',
      { check: { source: find(berlin), expect: 'notExists' }, run: () => upsert(berlin) },
    ],
    ['has another filter', { check: { source: find(open) }, run: () => upsert(berlin) }],
    [
      'does more than match',
      { check: { source: find(berlin, new MongoSkipStage(1)) }, run: () => upsert(berlin) },
    ],
    ['is for an update', { check: { source: find(berlin) }, run: () => upsert(berlin, false) }],
  ])('is taken when it %s', (_name, options) => {
    expect(dataTransform('t', options).run).toHaveLength(1);
  });
});

describe('data transform serialization', () => {
  it('round-trips a data transform with check', () => {
    const op = dataTransform('backfill-status', {
      check: { source: () => makeCheckPlan() },
      run: () => makeRunPlan(),
    });

    const serialized = serializeMongoOps([op]);
    const deserialized = deserializeMongoOps(JSON.parse(serialized) as unknown[]);

    expect(deserialized).toHaveLength(1);
    const restored = asDataTransformOp(deserialized[0]!);
    expect(restored.id).toBe('data_transform.backfill-status');
    expect(restored.operationClass).toBe('data');
    expect(restored.name).toBe('backfill-status');
    expect(restored.precheck).toHaveLength(1);
    expect(restored.postcheck).toHaveLength(1);
    expect(restored.precheck[0]!.expect).toBe('exists');
    expect(restored.postcheck[0]!.expect).toBe('notExists');
    expect(restored.precheck[0]!.source.command.kind).toBe('rawAggregate');
  });

  it('round-trips empty precheck/postcheck (no check)', () => {
    const op = dataTransform('always-run', {
      run: () => makeRunPlan(),
    });

    const serialized = serializeMongoOps([op]);
    const deserialized = deserializeMongoOps(JSON.parse(serialized) as unknown[]);
    const restored = asDataTransformOp(deserialized[0]!);
    expect(restored.precheck).toHaveLength(0);
    expect(restored.postcheck).toHaveLength(0);
  });

  it('keeps a field named __proto__ in every stage that names fields', () => {
    const named = <T>(value: T): Record<string, T> => Object.fromEntries([['__proto__', value]]);
    const five = MongoAggOperator.add(MongoAggFieldRef.of('n'), MongoAggLiteral.of(5));
    const op = dataTransform('t', {
      run: () => ({
        ...makeCheckPlan(),
        command: new AggregateCommand('users', [
          new MongoAddFieldsStage(named(five)),
          new MongoProjectStage(named(five)),
          new MongoGroupStage(null, named(MongoAggAccumulator.sum(five))),
          new MongoOutStage('copies'),
        ]),
      }),
    });

    const stored = JSON.stringify(JSON.parse(serializeMongoOps([op])));
    expect(stored).toContain('{"$addFields":{"__proto__":{"$add":["$n",5]}}}');
    expect(stored).toContain('{"$project":{"__proto__":{"$add":["$n",5]}}}');
    expect(stored).toContain('{"$group":{"_id":null,"__proto__":{"$sum":{"$add":["$n",5]}}}}');
  });

  it('round-trips check filter', () => {
    const op = dataTransform('test', {
      check: {
        source: () => makeCheckPlan(),
        filter: MongoFieldFilter.eq('migrated', false),
        expect: 'notExists',
      },
      run: () => makeRunPlan(),
    });

    const serialized = serializeMongoOps([op]);
    const deserialized = deserializeMongoOps(JSON.parse(serialized) as unknown[]);
    const restored = asDataTransformOp(deserialized[0]!);
    expect(restored.precheck[0]!.filter.kind).toBe('field');
    expect(restored.precheck[0]!.expect).toBe('notExists');
  });

  it('round-trips run as MongoQueryPlan array', () => {
    const op = dataTransform('test', {
      run: () => makeRunPlan(),
    });

    const serialized = serializeMongoOps([op]);
    const deserialized = deserializeMongoOps(JSON.parse(serialized) as unknown[]);
    const restored = asDataTransformOp(deserialized[0]!);
    expect(restored.run).toHaveLength(1);
    expect(restored.run[0]!.command.kind).toBe('rawUpdateMany');
  });

  it('round-trips mixed DDL and data transform operations', () => {
    const ddlOp = {
      id: 'collection.users.create',
      label: 'Create collection users',
      operationClass: 'additive' as const,
      precheck: [],
      execute: [],
      postcheck: [],
    };
    const dtOp = dataTransform('backfill', {
      run: () => makeRunPlan(),
    });

    const serialized = serializeMongoOps([ddlOp, dtOp]);
    const deserialized = deserializeMongoOps(JSON.parse(serialized) as unknown[]);

    expect(deserialized).toHaveLength(2);
    expect(deserialized[0]!.operationClass).toBe('additive');
    expect(deserialized[1]!.operationClass).toBe('data');
  });
});
