import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  MongoMergeStage,
  type MongoOutStage,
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
} from '../src/core/migrations/mongo-finished-operations';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';

/** The operations as `ops.json` holds them and a record keeps them. */
const recorded = (...operations: readonly AnyMongoMigrationOperation[]) =>
  (JSON.parse(serializeMongoOps(operations)) as readonly unknown[]).map(finishedOperationOf);

const copy = (stage: Record<string, unknown>) =>
  dataTransform('copy', {
    check: { source: () => rawAggregate('accounts', [{ $limit: 1 }]) },
    run: () => rawAggregate('accounts', [stage]),
  });

const typedCopy = (stage: MongoOutStage | MongoMergeStage) =>
  dataTransform('typed copy', {
    check: { source: () => rawAggregate('accounts', [{ $limit: 1 }]) },
    run: () => ({
      ...rawAggregate('accounts', []),
      command: new AggregateCommand('accounts', [stage]),
    }),
  });

const DATABASE = 'shop';

describe('finishedOperationOf', () => {
  it('holds what the commands did and the names, and none of their values', () => {
    const [stored] = recorded(
      dataTransform('move', {
        run: () => rawAggregate('users', [{ $match: { ssn: '123-45' } }, { $out: 'people' }]),
      }),
    );

    expect(stored).toEqual({
      id: 'data_transform.move',
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      commands: [
        {
          kind: 'rawAggregate',
          collection: 'users',
          copiesInto: { stage: '$out', collection: 'people' },
        },
      ],
      unchecked: true,
    });
  });
});

describe('the collections of a record', () => {
  const live = [
    { name: 'accounts', uuid: 'a1' },
    { name: 'copies', uuid: 'c1' },
    { name: 'other', uuid: 'o1' },
  ];
  /** The record decides about it, and it has written into `accounts`. */
  const WRITTEN = recorded(
    dataTransform('increment', { run: () => rawUpdateMany('accounts', {}, { $inc: { n: 1 } }) }),
  );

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
    ['created', createCollection('gone')],
    ['was renamed to', renameCollection('people', 'gone')],
    ['was made by $out', copy({ $out: 'gone' })],
  ])('hold one as missing that an operation %s', (_name, operation) => {
    const left = collectionsLeftBy(recorded(operation), live, DATABASE);

    expect(left).toContainEqual({ name: 'gone', uuid: null });
    expect(collectionsReplacedSince(left, recorded(operation), live, undefined, DATABASE)).toEqual([
      { name: 'gone', uuid: null },
    ]);
  });

  it.each([
    ['were only read', copy({ $merge: 'copies' })],
    ['only checks decide about', createIndex('accounts', [{ field: 'n', direction: 1 }])],
  ])('are not compared when they %s', (_name, operation) => {
    const finished = recorded(operation);

    expect(collectionsReplacedSince(live, finished, live.slice(1), undefined, DATABASE)).toEqual(
      [],
    );
  });

  it('leave out one that never had to exist, and one without a uuid', () => {
    const operations = recorded(copy({ $merge: 'maybe' }), createCollection('series'));
    const now = [...live, { name: 'series', uuid: undefined }];

    expect(collectionsLeftBy(operations, now, DATABASE)).toEqual([
      { name: 'accounts', uuid: 'a1' },
    ]);
  });

  it.each([
    ['is gone', live.slice(1)],
    ['is another one', [{ name: 'accounts', uuid: 'a2' }, ...live.slice(1)]],
  ])('show that one %s', (_name, now) => {
    expect(collectionsReplacedSince(live, WRITTEN, now, undefined, DATABASE)).toEqual([live[0]]);
  });

  it.each([
    ['an index', createIndex('accounts', [{ field: 'n', direction: 1 }])],
    ['a validator', setValidation('accounts', { bsonType: 'object' })],
  ])('show that one is gone when the run stopped at %s on it', (_name, stopped) => {
    const [interrupted] = recorded(stopped);

    expect(collectionsReplacedSince(live, WRITTEN, live.slice(1), interrupted, DATABASE)).toEqual([
      live[0],
    ]);
  });

  it('leave out what the interrupted operation renames', () => {
    const [interrupted] = recorded(renameCollection('accounts', 'people'));

    expect(collectionsReplacedSince(live, WRITTEN, live.slice(1), interrupted, DATABASE)).toEqual(
      [],
    );
  });
});
