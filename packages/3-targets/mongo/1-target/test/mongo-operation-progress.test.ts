import type { FinishedOperation } from '@internal/family-mongo/control-adapter';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  MongoMergeStage,
  MongoOutStage,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import {
  createCollection,
  createIndex,
  dataTransform,
  dropCollection,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  setValidation,
} from '../src/core/migrations/migration-factories';
import {
  collectionsLeftBy,
  collectionsReplacedSince,
  finishedOperationOf,
  lengthCoveredBy,
  operationMissingFrom,
  operationsKnownByRecord,
} from '../src/core/migrations/mongo-operation-progress';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';

/** The operations as `ops.json` holds them and a record keeps them. */
const recorded = (...operations: readonly AnyMongoMigrationOperation[]) =>
  (JSON.parse(serializeMongoOps(operations)) as readonly unknown[]).map(finishedOperationOf);

const FILL = dataTransform('fill', {
  check: { source: () => rawAggregate('users', [{ $match: { n: null } }]) },
  run: () => rawUpdateMany('users', { n: null }, { $set: { n: 1 } }),
});
const INCREMENT = dataTransform('increment', {
  run: () => rawUpdateMany('users', {}, { $inc: { n: 1 } }),
});
const copy = (stage: Record<string, unknown>) =>
  dataTransform('copy', {
    check: { source: () => rawAggregate('accounts', [{ $limit: 1 }]) },
    run: () => rawAggregate('accounts', [stage]),
  });
const INDEX = createIndex('users', [{ field: 'n', direction: 1 }]);
const VALIDATE = setValidation('users', { bsonType: 'object' });

const ids = (operations: readonly FinishedOperation[]) => operations.map(({ id }) => id);

const typedCopy = (stage: MongoOutStage | MongoMergeStage) =>
  dataTransform('typed copy', {
    check: { source: () => rawAggregate('accounts', [{ $limit: 1 }]) },
    run: () => ({
      ...rawAggregate('accounts', []),
      command: new AggregateCommand('accounts', [stage]),
    }),
  });

const DATABASE = 'shop';

describe('operationsKnownByRecord', () => {
  it.each([
    ['a drop', dropCollection('users')],
    ['a rename', renameCollection('users', 'people')],
    ['a create', createCollection('users')],
    ['a transform without a check', INCREMENT],
  ])('has %s', (_name, operation) => {
    expect(operationsKnownByRecord(recorded(operation), DATABASE)).toEqual(recorded(operation));
  });

  it('leaves out what a check can tell', () => {
    expect(operationsKnownByRecord(recorded(FILL, INDEX, VALIDATE), DATABASE)).toEqual([]);
  });

  it.each([
    ['dropped', dropCollection('users')],
    ['renamed', renameCollection('users', 'people')],
    ['taken by a rename', renameCollection('people', 'users')],
    ['replaced by $out', copy({ $out: 'users' })],
    ['replaced by $out with its database', copy({ $out: { db: DATABASE, coll: 'users' } })],
    ['replaced by a typed $out', typedCopy(new MongoOutStage('users'))],
    ['replaced by a typed $out with its database', typedCopy(new MongoOutStage('users', DATABASE))],
  ])('has the operations on a name that is %s later', (_name, later) => {
    expect(ids(operationsKnownByRecord(recorded(FILL, INDEX, later), DATABASE))).toEqual(
      expect.arrayContaining(ids(recorded(FILL, INDEX))),
    );
  });

  it.each([
    ['only got more documents later', copy({ $merge: 'users' })],
    [
      'only got more documents from a typed copy later',
      typedCopy(new MongoMergeStage({ into: 'users' })),
    ],
    ['a later $out replaces in another database', copy({ $out: { db: 'archive', coll: 'users' } })],
    [
      'a later typed $out replaces in another database',
      typedCopy(new MongoOutStage('users', 'archive')),
    ],
  ])('leaves out an operation on a name that %s', (_name, later) => {
    expect(operationsKnownByRecord(recorded(INDEX, later), DATABASE)).toEqual([]);
  });
});

describe('operationMissingFrom', () => {
  const DROP = dropCollection('old');
  const RENAME = renameCollection('people', 'old');

  it('finds nothing when only operations a check can tell were changed, moved or removed', () => {
    expect(
      operationMissingFrom(
        recorded(INDEX, FILL, DROP, RENAME),
        recorded(DROP, VALIDATE, RENAME),
        DATABASE,
      ),
    ).toBeUndefined();
  });

  it.each([
    ['is gone', [RENAME]],
    ['comes in another order', [RENAME, DROP]],
    ['has other commands', [dropCollection('older'), RENAME]],
  ])('gives one when an operation only the record can tell %s', (_name, migration) => {
    expect(
      operationMissingFrom(recorded(DROP, RENAME), recorded(...migration), DATABASE),
    ).toBeDefined();
  });

  it('compares commands and not texts', () => {
    const relabelled = { ...DROP, id: 'other', label: 'Other' };

    expect(operationMissingFrom(recorded(DROP), recorded(relabelled), DATABASE)).toBeUndefined();
  });
});

describe('lengthCoveredBy', () => {
  it('counts up to the last operation the record holds', () => {
    expect(lengthCoveredBy(recorded(FILL, INDEX), recorded(FILL, VALIDATE, INDEX, INCREMENT))).toBe(
      3,
    );
    expect(lengthCoveredBy(recorded(FILL), recorded(INDEX))).toBe(0);
  });
});

describe('the collections of a record', () => {
  const live = [
    { name: 'accounts', uuid: 'a1' },
    { name: 'copies', uuid: 'c1' },
    { name: 'other', uuid: 'o1' },
  ];

  it.each([
    ['raw', copy({ $out: 'copies' }), copy({ $out: { db: 'archive', coll: 'other' } })],
    [
      'typed',
      typedCopy(new MongoMergeStage({ into: 'copies' })),
      typedCopy(new MongoMergeStage({ into: { db: 'archive', coll: 'other' } })),
    ],
  ])(
    'are those the finished operations worked on and left, with %s copies',
    (_name, here, away) => {
      expect(
        collectionsLeftBy(recorded(here, away, dropCollection('gone')), live, DATABASE),
      ).toEqual([
        { name: 'accounts', uuid: 'a1' },
        { name: 'copies', uuid: 'c1' },
      ]);
    },
  );

  it.each([
    ['is gone', live.slice(1)],
    ['is another one', [{ name: 'accounts', uuid: 'a2' }, ...live.slice(1)]],
  ])('show that one %s', (_name, now) => {
    expect(collectionsReplacedSince(live, now, undefined, DATABASE)).toEqual([live[0]]);
  });

  it('leave out what the interrupted operation works on', () => {
    const [interrupted] = recorded(renameCollection('accounts', 'people'));

    expect(collectionsReplacedSince(live, live.slice(1), interrupted, DATABASE)).toEqual([]);
  });
});
