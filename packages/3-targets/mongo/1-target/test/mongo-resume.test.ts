import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  MongoLookupStage,
  MongoMergeStage,
  MongoOutStage,
  type MongoPipelineStage,
  MongoUnionWithStage,
  RawDeleteManyCommand,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import {
  createCollection,
  createIndex,
  dataTransform,
  dropCollection,
  dropIndex,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  setValidation,
} from '../src/core/migrations/migration-factories';
import {
  collectionsLeftBy,
  finishedOperationOf,
  type LiveCollection,
} from '../src/core/migrations/mongo-finished-operations';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { afterRepeatedCopy, resumeOf } from '../src/core/migrations/mongo-resume';

type Operations = readonly AnyMongoMigrationOperation[];
const DATABASE = 'shop';
const stored = (operations: Operations): readonly unknown[] =>
  JSON.parse(serializeMongoOps(operations));
const live = (...names: readonly string[]): readonly LiveCollection[] =>
  names.map((name) => ({ name, uuid: `uuid-${name}` }));

const CHECK = { check: { source: () => rawAggregate('log', [{ $limit: 1 }]) } };
const increment = (collection: string) =>
  dataTransform(`increment ${collection}`, {
    run: () => rawUpdateMany(collection, {}, { $inc: { n: 1 } }),
  });
const fill = (collection: string) =>
  dataTransform(`fill ${collection}`, {
    ...CHECK,
    run: () => rawUpdateMany(collection, { n: null }, { $set: { n: 1 } }),
  });
const copy = (from: string, ...pipeline: readonly Record<string, unknown>[]) =>
  dataTransform(`copy ${from}`, { run: () => rawAggregate(from, [...pipeline]) });
const typedCopy = (from: string, ...pipeline: readonly MongoPipelineStage[]) =>
  dataTransform(`copy ${from}`, {
    run: () => ({ ...rawAggregate(from, []), command: new AggregateCommand(from, pipeline) }),
  });
const index = (collection: string) => createIndex(collection, [{ field: 'n', direction: 1 }]);
const remove = (collection: string) =>
  dataTransform(`delete ${collection}`, {
    run: () => ({
      ...rawAggregate(collection, []),
      command: new RawDeleteManyCommand(collection, { n: 1 }),
    }),
  });
const validate = (collection: string) => setValidation(collection, { bsonType: 'object' });

/** Where a run goes on in `migration` after one that finished `finished`, on a database with the collections `now`. */
function resume(
  finished: Operations,
  migration: Operations,
  now: readonly LiveCollection[],
  removed: ReadonlySet<string> = new Set(),
) {
  const operations = stored(finished).map(finishedOperationOf);
  return resumeOf(
    {
      run: 'r',
      migration: { name: '001', from: 'a', to: 'b' },
      operations,
      collections: collectionsLeftBy(operations, now, DATABASE),
    },
    stored(migration),
    now,
    DATABASE,
    removed,
  );
}

const goesOn = (finished: readonly number[], skipped: readonly number[]) => ({
  kind: 'resume',
  finished: new Set(finished),
  skipped: new Set(skipped),
});

describe('resumeOf', () => {
  const STOP = index('stop');

  it.each([
    ['a drop', dropCollection('a')],
    ['a rename', renameCollection('a', 'b')],
    ['a create', createCollection('b')],
    ['a transform without a check', increment('b')],
  ])('skips %s that has finished', (_name, operation) => {
    expect(resume([operation], [operation, STOP], live('b'))).toEqual(goesOn([0], [0]));
  });

  it('leaves it to the checks whether anything else runs again', () => {
    const done = [
      fill('b'),
      index('b'),
      dropIndex('b', [{ field: 'x', direction: 1 }]),
      validate('b'),
    ];

    expect(resume(done, [...done, STOP], live('b'))).toEqual(goesOn([0, 1, 2, 3], []));
  });

  it.each([
    ['dropped', dropCollection('b'), live()],
    ['renamed', renameCollection('b', 'c'), live('c')],
    ['taken by a rename', renameCollection('c', 'b'), live('b')],
    ['replaced by $out', copy('c', { $out: 'b' }), live('b', 'c')],
    ['replaced by a typed $out', typedCopy('c', new MongoOutStage('b')), live('b', 'c')],
  ])('skips every operation on a collection that is %s later', (_name, later, now) => {
    const done = [fill('b'), index('b'), later];

    expect(resume(done, [...done, STOP], now)).toEqual(goesOn([0, 1, 2], [0, 1, 2]));
  });

  it('leaves operations to their checks when a later copy only added documents, or went into another database', () => {
    for (const later of [
      copy('c', { $merge: 'b' }),
      copy('c', { $out: { db: 'archive', coll: 'b' } }),
      typedCopy('c', new MongoOutStage('b', 'archive')),
    ]) {
      expect(resume([index('b'), later], [index('b'), later, STOP], live('b', 'c'))).toEqual(
        goesOn([0, 1], [1]),
      );
    }
  });

  describe('when the migration was changed since', () => {
    const DROP = dropCollection('old');
    const RENAME = renameCollection('people', 'old');
    const now = live('old', 'b');

    it('goes on when only operations a check decides about were changed, moved or removed', () => {
      expect(
        resume(
          [index('b'), fill('b'), DROP, RENAME],
          [DROP, validate('b'), RENAME, index('b')],
          now,
        ),
      ).toEqual(goesOn([0, 2, 3], [0, 2]));
    });

    it.each([
      ['is gone', [RENAME], DROP],
      ['comes in another order', [RENAME, DROP], RENAME],
      ['has other commands', [dropCollection('older'), RENAME], DROP],
    ])('stops when one that only the record can tell %s', (_name, migration, gone) => {
      expect(resume([DROP, RENAME], migration, now)).toMatchObject({
        kind: 'operationGone',
        operation: { id: gone.id },
      });
    });

    it('takes an operation for the same when only its texts changed or it got a check', () => {
      const checked = dataTransform('increment b', {
        ...CHECK,
        run: () => rawUpdateMany('b', {}, { $inc: { n: 1 } }),
      });

      expect(resume([DROP], [{ ...DROP, id: 'x', label: 'X' }, STOP], now)).toEqual(
        goesOn([0], [0]),
      );
      expect(resume([increment('b')], [checked, STOP], now)).toEqual(goesOn([0], []));
    });

    it.each([
      ['dropped', [dropCollection('a')], live()],
      ['renamed', [renameCollection('a', 'c')], live('c')],
      ['gave the name to another', [renameCollection('c', 'a')], live('a')],
    ])(
      'stops when a new operation comes before a finished one that %s its collection',
      (_name, done, collections) => {
        expect(resume(done, [increment('a'), ...done, STOP], collections)).toMatchObject({
          kind: 'operationInserted',
          operation: { id: increment('a').id },
          before: { id: done[0]?.id },
        });
      },
    );

    it('goes on when a new operation comes before finished ones on other collections', () => {
      expect(resume([DROP], [increment('b'), DROP, STOP], live('b'))).toEqual(goesOn([1], [1]));
    });
  });

  describe('when a collection was replaced since', () => {
    const REBUILD = [copy('a', { $out: 'b' }), dropCollection('a'), renameCollection('b', 'a')];
    const recorded = stored(REBUILD).map(finishedOperationOf);
    const after = (migration: Operations, now: readonly LiveCollection[]) =>
      resumeOf(
        {
          run: 'r',
          migration: { name: '001', from: 'a', to: 'b' },
          operations: recorded,
          collections: collectionsLeftBy(recorded, live('a'), DATABASE),
        },
        stored(migration),
        now,
        DATABASE,
      );

    it.each([
      ['is missing', live('b')],
      ['is another one', [{ name: 'a', uuid: 'other' }]],
    ])('stops when it %s, also when the run stopped at an index on it', (_name, now) => {
      expect(after([...REBUILD, index('a')], now)).toMatchObject({
        kind: 'collectionsReplaced',
        collections: [{ name: 'a' }],
      });
    });

    it('goes on when the operation that was interrupted may have done it', () => {
      expect(after([...REBUILD, renameCollection('a', 'c')], live('c'))).toMatchObject({
        kind: 'resume',
      });
    });
  });

  describe('when a finished copy may lack documents written since', () => {
    const OUT = copy('a', { $out: 'b' });
    const now = live('a', 'b', 'c');

    it.each([
      ['drop', dropCollection('a')],
      ['delete', remove('a')],
      ['$out into', copy('b', { $out: 'a' })],
    ])(
      'goes back to a $out copy whose target alone was worked on, before a pending %s of its source',
      (_name, removal) => {
        const done = [increment('c'), OUT, index('b'), increment('b')];

        expect(resume(done, [...done, index('b'), removal], now)).toEqual(goesOn([0], [0]));
      },
    );

    it.each([
      ['delete', remove('a')],
      ['$out into', copy('b', { $out: 'a' })],
    ])('stops instead when the %s of the source may have been interrupted', (_name, removal) => {
      expect(resume([OUT], [OUT, removal], now)).toMatchObject({
        kind: 'copyBehind',
        copy: { id: OUT.id },
        source: 'a',
        target: { collection: 'b' },
        removal: { id: removal.id },
      });
    });

    it('goes back when a drop of the source may have been interrupted, since that removes all or nothing', () => {
      expect(resume([OUT], [OUT, dropCollection('a')], now)).toEqual(goesOn([], []));
    });

    it.each([
      ['a $merge that gives new _ids', [copy('a', { $project: { _id: 0 } }, { $merge: 'b' })]],
      ['a $merge on another field', [copy('a', { $merge: { into: 'b', on: 'code' } })]],
      [
        'a $merge, and an unchecked operation on its target since',
        [copy('a', { $merge: 'b' }), increment('b')],
      ],
      ['a typed $merge', [typedCopy('a', new MongoMergeStage({ into: 'b' }))]],
      ['a $out into its own source', [copy('b', { $unionWith: 'a' }, { $out: 'b' })]],
      ['a $out into another database', [copy('a', { $out: { db: 'archive', coll: 'b' } })]],
      ['a $out, and an operation on another collection since', [OUT, increment('c')]],
      ['a $out, and a rename of its target since', [OUT, renameCollection('b', 'c')]],
    ])('stops at %s', (_name, done) => {
      expect(resume(done, [...done, STOP, dropCollection('a')], now)).toMatchObject({
        kind: 'copyBehind',
        source: 'a',
        removal: { id: dropCollection('a').id },
      });
    });

    it('makes a $merge on _id again, also when a delete of its source may have been interrupted', () => {
      const move = copy(
        'a',
        { $match: { kind: 'b' } },
        { $set: { kind: 'c' } },
        { $merge: { into: 'b', whenMatched: 'replace' } },
      );

      expect(resume([move, index('b')], [move, index('b'), remove('a')], now)).toEqual(
        goesOn([0, 1], []),
      );
    });

    it('names the unchecked operation that changed the target of a $merge since, instead of writing the old values over it', () => {
      const move = copy('a', { $merge: 'b' });
      const done = [move, index('b'), increment('b')];

      expect(resume(done, [...done, dropCollection('a')], now)).toMatchObject({
        kind: 'copyBehind',
        copy: { id: move.id },
        leftOut: { id: increment('b').id },
      });
    });

    it('goes on after the copy, and does not go back to it, when nothing is left that the removal would remove', () => {
      const removed = new Set(['1 a']);

      for (const done of [OUT, copy('b', { $unionWith: 'a' }, { $out: 'b' })]) {
        expect(resume([done], [done, remove('a')], now, removed)).toEqual(goesOn([0], [0]));
      }
    });

    it.each([
      ['$unionWith', copy('c', { $unionWith: { coll: 'a', pipeline: [] } }, { $merge: 'b' })],
      ['$lookup', copy('c', { $lookup: { from: 'a', as: 'x' } }, { $merge: 'b' })],
      ['$graphLookup', copy('c', { $graphLookup: { from: 'a', as: 'x' } }, { $merge: 'b' })],
      [
        'a nested pipeline',
        copy(
          'c',
          { $lookup: { from: 'd', as: 'x', pipeline: [{ $unionWith: 'a' }] } },
          { $merge: 'b' },
        ),
      ],
      ['$facet', copy('c', { $facet: { x: [{ $unionWith: 'a' }] } }, { $merge: 'b' })],
      [
        'a typed $unionWith',
        typedCopy('c', new MongoUnionWithStage('a'), new MongoMergeStage({ into: 'b' })),
      ],
      [
        'a typed $lookup',
        typedCopy(
          'c',
          new MongoLookupStage({ from: 'a', as: 'x', localField: 'n', foreignField: 'n' }),
          new MongoMergeStage({ into: 'b' }),
        ),
      ],
    ])('counts a collection read by %s as a source', (_name, reads) => {
      expect(resume([reads], [reads, STOP, dropCollection('a')], now)).toMatchObject({
        kind: 'copyBehind',
        source: 'a',
      });
    });

    it('goes on when the source is gone, was replaced since, stays, or the copy has a check', () => {
      const checked = dataTransform('copy a', {
        ...CHECK,
        run: () => rawAggregate('a', [{ $merge: 'b' }]),
      });
      const merge = copy('a', { $merge: 'b' });
      const drop = dropCollection('a');
      const taken = [merge, drop, renameCollection('c', 'a')];

      expect(resume([merge], [merge, STOP, drop], live('b'))).toEqual(goesOn([0], [0]));
      expect(resume(taken, [...taken, STOP, remove('a')], live('a', 'b'))).toEqual(
        goesOn([0, 1, 2], [0, 1, 2]),
      );
      expect(resume([merge], [merge, STOP], now)).toEqual(goesOn([0], [0]));
      expect(resume([checked], [checked, STOP, drop], now)).toEqual(goesOn([0], []));
      expect(resume([merge], [checked, STOP, drop], now)).toEqual(goesOn([0], []));
    });
  });
});

describe('afterRepeatedCopy', () => {
  const checked = (stage: Record<string, unknown>) =>
    dataTransform('copy a', { ...CHECK, run: () => rawAggregate('a', [stage]) });
  const again = (migration: Operations, finished: readonly number[], skipped: readonly number[]) =>
    afterRepeatedCopy(
      stored(migration),
      { finished: new Set(finished), skipped: new Set(skipped) },
      0,
      DATABASE,
    );
  const OUT = checked({ $out: 'b' });
  const MERGE = checked({ $merge: 'b' });

  it('goes on when every finished operation on its target has a check, or works on another collection', () => {
    expect(again([MERGE, index('b'), fill('b'), increment('c')], [0, 1, 2, 3], [3])).toEqual(
      goesOn([0, 1, 2, 3], [3]),
    );
  });

  it('runs an unchecked operation on the target of a $out again too', () => {
    expect(again([OUT, index('b'), increment('b')], [0, 1, 2], [2])).toEqual(goesOn([], []));
  });

  it.each([
    ['a $merge', [MERGE, increment('b')], [0, 1], [1]],
    [
      'a $out after which another collection changed',
      [OUT, increment('b'), increment('c')],
      [0, 1, 2],
      [1, 2],
    ],
  ])(
    'stops at %s that an unchecked operation on its target followed',
    (_name, migration, finished, skipped) => {
      expect(again(migration, finished, skipped)).toMatchObject({
        kind: 'operationLeftOut',
        operation: { id: increment('b').id },
      });
    },
  );
});
