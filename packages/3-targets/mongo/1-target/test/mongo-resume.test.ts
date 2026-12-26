import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  type AnyMongoCommand,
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
  deleteDocuments,
  dropCollection,
  dropIndex,
  fillField,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  renameField,
  setValidation,
  unsetField,
} from '../src/core/migrations/migration-factories';
import {
  collectionsLeftBy,
  finishedOperationOf,
  type LiveCollection,
} from '../src/core/migrations/mongo-finished-operations';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { resumeOf } from '../src/core/migrations/mongo-resume';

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

interface Run {
  /** The operations of the migrations after the one that stopped. */
  readonly later?: Operations;
  /** Whether the database finds a document that a read asks for. */
  readonly finds?: (command: AnyMongoCommand) => boolean;
  readonly checkHolds?: boolean;
  /** The collections as the record has them, when they are others now. */
  readonly before?: readonly LiveCollection[];
}

/** Where a run goes on in `migration` after one that finished `finished`, on a database with the collections `now`. */
function resume(
  finished: Operations,
  migration: Operations,
  now: readonly LiveCollection[],
  { later = [], finds = () => true, checkHolds = true, before = now }: Run = {},
) {
  const operations = stored(finished).map(finishedOperationOf);
  return resumeOf(
    {
      run: 'r',
      migration: { name: '001', from: 'a', to: 'b' },
      operations,
      collections: collectionsLeftBy(operations, before, DATABASE),
    },
    {
      operations: [...migration, ...later],
      stored: stored(migration),
      length: migration.length,
    },
    {
      live: now,
      database: DATABASE,
      finds: async (command) =>
        now.some(({ name }) => name === command.collection) && finds(command),
      checkHolds: async (index) => {
        const operation = [...migration, ...later][index];
        return (
          checkHolds &&
          operation !== undefined &&
          'postcheck' in operation &&
          operation.postcheck.length > 0
        );
      },
    },
  );
}

const goesOn = (
  finished: readonly number[],
  skipped: readonly number[],
  repeated: readonly number[] = [],
) => ({
  kind: 'resume',
  finished: new Set(finished),
  skipped: new Set(skipped),
  repeated: new Set(repeated),
  ...(repeated.length === 0 ? { copies: [] } : {}),
});

describe('resumeOf', () => {
  const STOP = index('stop');

  it.each([
    ['a drop', dropCollection('a')],
    ['a rename', renameCollection('a', 'b')],
    ['a create', createCollection('b')],
    ['a transform without a check', increment('b')],
  ])('skips %s that has finished', async (_name, operation) => {
    expect(await resume([operation], [operation, STOP], live('b'))).toEqual(goesOn([0], [0]));
  });

  it('leaves it to the checks whether anything else runs again', async () => {
    const done = [
      fill('b'),
      index('b'),
      dropIndex('b', [{ field: 'x', direction: 1 }]),
      validate('b'),
    ];

    expect(await resume(done, [...done, STOP], live('b'))).toEqual(goesOn([0, 1, 2, 3], []));
  });

  it.each([
    ['dropped', dropCollection('b'), live()],
    ['renamed', renameCollection('b', 'c'), live('c')],
    ['taken by a rename', renameCollection('c', 'b'), live('b')],
    ['replaced by $out', copy('c', { $out: 'b' }), live('b', 'c')],
    ['replaced by a typed $out', typedCopy('c', new MongoOutStage('b')), live('b', 'c')],
  ])('skips every operation on a collection that is %s later', async (_name, later, now) => {
    const done = [fill('b'), index('b'), later];

    expect(await resume(done, [...done, STOP], now)).toEqual(goesOn([0, 1, 2], [0, 1, 2]));
  });

  it('leaves operations to their checks when a later copy only added documents, or went into another database', async () => {
    for (const later of [
      copy('c', { $merge: 'b' }),
      copy('c', { $out: { db: 'archive', coll: 'b' } }),
      typedCopy('c', new MongoOutStage('b', 'archive')),
    ]) {
      expect(await resume([index('b'), later], [index('b'), later, STOP], live('b', 'c'))).toEqual(
        goesOn([0, 1], [1]),
      );
    }
  });

  describe('when the migration was changed since', () => {
    const DROP = dropCollection('old');
    const RENAME = renameCollection('people', 'old');
    const now = live('old', 'b');

    it('goes on when only operations a check decides about were changed, moved or removed', async () => {
      expect(
        await resume(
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
    ])('stops when one that only the record can tell %s', async (_name, migration, gone) => {
      expect(await resume([DROP, RENAME], migration, now)).toMatchObject({
        kind: 'operationGone',
        operation: { id: gone.id },
      });
    });

    it('takes an operation for the same when only its texts changed or it got a check', async () => {
      const checked = dataTransform('increment b', {
        ...CHECK,
        run: () => rawUpdateMany('b', {}, { $inc: { n: 1 } }),
      });

      expect(await resume([DROP], [{ ...DROP, id: 'x', label: 'X' }, STOP], now)).toEqual(
        goesOn([0], [0]),
      );
      expect(await resume([increment('b')], [checked, STOP], now)).toEqual(goesOn([0], []));
    });

    it.each([
      ['dropped', [dropCollection('a')], live()],
      ['renamed', [renameCollection('a', 'c')], live('c')],
      ['gave the name to another', [renameCollection('c', 'a')], live('a')],
    ])(
      'stops when a new operation comes before a finished one that %s its collection',
      async (_name, done, collections) => {
        expect(await resume(done, [increment('a'), ...done, STOP], collections)).toMatchObject({
          kind: 'operationInserted',
          operation: { id: increment('a').id },
          before: { id: done[0]?.id },
        });
      },
    );

    it('goes on when a new operation comes before finished ones on other collections', async () => {
      expect(await resume([DROP], [increment('b'), DROP, STOP], live('b'))).toEqual(
        goesOn([1], [1]),
      );
    });
  });

  describe('when a collection was replaced since', () => {
    const REBUILD = [copy('a', { $out: 'b' }), dropCollection('a'), renameCollection('b', 'a')];
    const before = live('a');

    it.each([
      ['is missing', live('b')],
      ['is another one', [{ name: 'a', uuid: 'other' }]],
    ])('stops when it %s, also when the run stopped at an index on it', async (_name, now) => {
      expect(await resume(REBUILD, [...REBUILD, index('a')], now, { before })).toMatchObject({
        kind: 'collectionsReplaced',
        collections: [{ name: 'a' }],
      });
    });

    it('goes on when the operation that was interrupted may have done it', async () => {
      expect(
        await resume(REBUILD, [...REBUILD, renameCollection('a', 'c')], live('c'), { before }),
      ).toMatchObject({ kind: 'resume' });
    });

    it('goes on when the user has dropped one that the run only drops, and stops when it renames it first', async () => {
      const done = [increment('a')];
      const gone = live('b');

      expect(await resume(done, [...done, STOP, dropCollection('a')], gone, { before })).toEqual(
        goesOn([0], [0]),
      );
      expect(
        await resume(done, [...done, STOP, renameCollection('a', 'c'), dropCollection('c')], gone, {
          before,
        }),
      ).toMatchObject({ kind: 'collectionsReplaced' });
    });

    it('knows a copy that somebody dropped and that can be made again, and one that cannot', async () => {
      const COPY = copy('a', { $out: 'b' });
      const gone = live('a');
      const from = { before: live('a', 'b') };

      expect(
        await resume([COPY, index('b')], [COPY, index('b'), STOP, dropCollection('a')], gone, from),
      ).toMatchObject({
        kind: 'collectionsReplaced',
        droppedCopies: [{ name: 'b', source: 'a', copy: { id: COPY.id } }],
        mayBeRestored: false,
      });
      for (const [done, now] of [
        [[COPY, unsetField('a', 'n')], gone],
        [[COPY, increment('b')], gone],
        [[COPY], [{ name: 'a', uuid: 'other' }]],
      ] as const) {
        expect(await resume(done, [...done, STOP], now, from)).toMatchObject({
          kind: 'collectionsReplaced',
          droppedCopies: [],
        });
      }
    });

    it('may take the database for a restored one only when none of the recorded collections is left', async () => {
      const done = [increment('a'), increment('b')];
      const others = (...names: readonly string[]) =>
        names.map((name) => ({ name, uuid: `other-${name}` }));
      const from = { before: live('a', 'b') };

      expect(await resume(done, [...done, STOP], others('a', 'b'), from)).toMatchObject({
        mayBeRestored: true,
      });
      expect(
        await resume(done, [...done, STOP], [...others('a'), ...live('b')], from),
      ).toMatchObject({ mayBeRestored: false });
      expect(await resume(done, [...done, STOP], [], from)).toMatchObject({ mayBeRestored: false });
    });

    it('tells a replaced collection from a missing one', async () => {
      const done = [increment('a'), increment('b')];

      expect(
        await resume(done, [...done, STOP], [{ name: 'a', uuid: 'other' }], {
          before: live('a', 'b'),
        }),
      ).toMatchObject({
        kind: 'collectionsReplaced',
        collections: [{ name: 'a' }, { name: 'b' }],
        present: ['a'],
      });
    });
  });

  describe('when an operation of the run removes documents of a source', () => {
    const OUT = copy('a', { $out: 'b' });
    const MERGE = copy('a', { $match: { kind: 'b' } }, { $merge: { into: 'b' } });
    const now = live('a', 'b', 'c');
    const drop = dropCollection('a');
    const CHECKED_DELETE = deleteDocuments({ collection: 'a', filter: { kind: 'b' } });

    const REMOVALS: readonly (readonly [string, Operations, Operations])[] = [
      ['a drop', [STOP, drop], []],
      ['a delete', [STOP, remove('a')], []],
      ['a $out into it', [STOP, copy('b', { $out: 'a' })], []],
      ['an update that removes a value', [STOP, unsetField('a', 'items')], []],
      [
        'an update that overwrites a value',
        [
          STOP,
          dataTransform('set', { run: () => rawUpdateMany('a', { n: 1 }, { $set: { n: 2 } }) }),
        ],
        [],
      ],
      ['a drop under a new name', [STOP, renameCollection('a', 'old'), dropCollection('old')], []],
      ['a drop in a later migration', [STOP], [drop]],
      ['a finished delete that its check runs again', [CHECKED_DELETE, STOP], []],
    ];

    describe.each(REMOVALS)('with %s', (name, rest, later) => {
      const finishedToo = rest[0] === CHECKED_DELETE ? [CHECKED_DELETE] : [];
      const after = (done: Operations) =>
        resume([...done, ...finishedToo], [...done, ...rest], now, { later, checkHolds: false });

      it('makes a $merge that keeps the _id again, unless the run may have begun an update', async () => {
        const resumed = await after([MERGE]);

        expect(resumed).toMatchObject(
          name.startsWith('an update')
            ? { kind: 'copyBehind', mayBeHalfMade: [{ id: rest.at(-1)?.id }] }
            : { kind: 'resume', repeated: new Set([0]) },
        );
      });

      it('stops at a $out, with a check or without', async () => {
        const checked = dataTransform('copy a', {
          ...CHECK,
          run: () => rawAggregate('a', [{ $out: 'b' }]),
        });

        for (const out of [OUT, checked]) {
          expect(await after([out])).toMatchObject({
            kind: 'copyBehind',
            copy: { id: out.id },
            source: 'a',
            heldBy: 'b',
          });
        }
      });
    });

    it.each([
      ['has nothing left to remove', [STOP, remove('a')], { finds: () => false }],
      [
        'only fills a field that is missing',
        [STOP, fillField({ collection: 'a', field: 'n', value: 1 })],
        {},
      ],
      [
        'removes from a source that a finished operation has dropped',
        [drop, renameCollection('c', 'a'), STOP, remove('a')],
        {},
      ],
    ])('leaves the copy alone when the run %s', async (_name, rest, options) => {
      const done = [OUT, ...rest.slice(0, rest.indexOf(STOP))];

      expect(await resume(done, [OUT, ...rest], now, options)).toMatchObject({
        kind: 'resume',
        repeated: new Set(),
      });
    });

    it.each([
      ['gives new _ids', copy('a', { $project: { _id: 0 } }, { $merge: 'b' })],
      ['matches by another field', copy('a', { $merge: { into: 'b', on: 'code' } })],
      [
        'keeps what the target has',
        copy('a', { $merge: { into: 'b', whenMatched: 'keepExisting' } }),
      ],
      ['goes into another database', copy('a', { $merge: { into: { db: 'archive', coll: 'b' } } })],
      ['is typed', typedCopy('a', new MongoMergeStage({ into: 'b' }))],
    ])('stops at a $merge that %s', async (_name, merge) => {
      expect(await resume([merge], [merge, STOP, drop], now)).toMatchObject({ kind: 'copyBehind' });
    });

    it.each([
      ['an unchecked change of its target', [increment('b')], 'b', 1],
      ['a checked change of its target', [fill('b')], 'b', 1],
      ['a rename of its target', [renameCollection('b', 'd')], 'd', 0],
      [
        'a rename of its target and a change since',
        [renameCollection('b', 'd'), increment('d')],
        'd',
        1,
      ],
      ['a copy of its target into another collection', [copy('b', { $merge: 'c' })], 'b', 0],
      [
        'a copy of its target into another collection, and a drop of it',
        [copy('b', { $merge: 'c' }), dropCollection('b')],
        undefined,
        0,
      ],
    ])(
      'stops at a $merge after %s, and names where the copy is now',
      async (_name, since, heldBy, changes) => {
        const done = [MERGE, ...since];
        const names = since.some(({ id }) => id.includes('rename')) ? live('a', 'c', 'd') : now;

        const resumed = await resume(done, [...done, STOP, drop], names);

        expect(resumed).toMatchObject({ kind: 'copyBehind', copy: { id: MERGE.id } });
        expect('heldBy' in resumed && resumed.heldBy).toBe(heldBy);
        expect('changedBy' in resumed && resumed.changedBy).toHaveLength(changes);
      },
    );

    it('makes two $merge copies into one collection again', async () => {
      const other = copy('a', { $match: { kind: 'c' } }, { $merge: { into: 'b' } });
      const done = [MERGE, other, index('b')];

      expect(await resume(done, [...done, STOP, drop], now)).toMatchObject({
        repeated: new Set([0, 1]),
      });
    });

    it('stops at a $merge whose target is another collection now', async () => {
      const replaced = [{ name: 'b', uuid: 'other' }, ...live('a')];
      const checked = dataTransform('copy a', {
        ...CHECK,
        run: () => rawAggregate('a', [{ $merge: 'b' }]),
      });

      expect(
        await resume([checked], [checked, STOP, drop], replaced, { before: now }),
      ).toMatchObject({ kind: 'copyBehind' });
    });

    it('stops at a $merge whose check finds documents, when it must not run again', async () => {
      const checked = dataTransform('copy a', {
        ...CHECK,
        run: () => rawAggregate('a', [{ $merge: 'b' }]),
      });
      const done = [checked, increment('b')];

      expect(await resume(done, [...done, STOP], now, { checkHolds: false })).toMatchObject({
        kind: 'copyLeftUndone',
        copy: { id: checked.id },
        changedBy: [{ id: increment('b').id }],
      });
      expect(await resume(done, [...done, STOP], now)).toEqual(goesOn([0, 1], [1]));
    });

    it('stops at an operation with several commands of which one is a copy', async () => {
      const several = { ...MERGE, run: [...MERGE.run, ...increment('c').run] };

      expect(await resume([several], [several, STOP, drop], now)).toMatchObject({
        kind: 'copyBehind',
      });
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
    ])('counts a collection read by %s as a source', async (_name, reads) => {
      expect(await resume([reads], [reads, STOP, drop], now)).toMatchObject({
        kind: 'copyBehind',
        source: 'a',
      });
    });

    it('stops at a $merge when a later one into the same collection is not made again', async () => {
      const other = copy('c', { $merge: 'b' });
      const done = [MERGE, other];

      expect(await resume(done, [...done, STOP, drop], now)).toMatchObject({
        kind: 'copyBehind',
        copy: { id: MERGE.id },
        changedBy: [],
      });
      expect(await resume(done, [...done, STOP, drop, dropCollection('c')], now)).toMatchObject({
        repeated: new Set([0, 1]),
      });
    });

    it.each([
      [
        'a drop by the filter of the copy',
        copy('a', { $match: { kind: 'x' } }, { $out: 'b' }),
        drop,
        [{ $match: { kind: 'x' } }, { $limit: 1 }],
      ],
      [
        'a delete by both filters',
        copy('a', { $match: { kind: 'x' } }, { $out: 'b' }),
        remove('a'),
        [{ $match: { $and: [{ kind: 'x' }, { n: 1 }] } }, { $limit: 1 }],
      ],
      [
        'the filters of a $unionWith',
        copy(
          'c',
          { $unionWith: { coll: 'a', pipeline: [{ $match: { kind: 'x' } }] } },
          { $unionWith: { coll: 'a', pipeline: [{ $match: { kind: 'y' } }] } },
          { $merge: 'b' },
        ),
        drop,
        [{ $match: { $or: [{ kind: 'x' }, { kind: 'y' }] } }, { $limit: 1 }],
      ],
      ['every document without a filter', OUT, drop, [{ $limit: 1 }]],
      [
        'every document when the copy reads the source in another way too',
        copy('a', { $match: { kind: 'x' } }, { $lookup: { from: 'a', as: 'x' } }, { $out: 'b' }),
        drop,
        [{ $limit: 1 }],
      ],
    ])('asks the database about %s', async (_name, copied, removal, pipeline) => {
      const asked: unknown[] = [];
      await resume([copied], [copied, STOP, removal], now, {
        finds: (command) => {
          asked.push('pipeline' in command && command.pipeline);
          return false;
        },
      });

      expect(asked).toEqual([pipeline]);
    });

    it('does not count a finished operation before the copy, but one that has not run', async () => {
      expect(
        await resume([CHECKED_DELETE, OUT], [CHECKED_DELETE, OUT, STOP], now, {
          checkHolds: false,
        }),
      ).toMatchObject({ kind: 'resume' });
      expect(
        await resume([OUT], [CHECKED_DELETE, OUT, STOP], now, { checkHolds: false }),
      ).toMatchObject({ kind: 'copyBehind' });
    });

    it('does not count a finished update whose check holds', async () => {
      const update = dataTransform('set', {
        ...CHECK,
        run: () => rawUpdateMany('a', {}, { $set: { n: 2 } }),
      });
      const done = [OUT, update];

      expect(await resume(done, [...done, STOP], now)).toMatchObject({ kind: 'resume' });
      expect(await resume(done, [...done, STOP], now, { checkHolds: false })).toMatchObject({
        kind: 'copyBehind',
      });
    });

    it('does not count a pending update that was made by hand, once its check holds or the record has it', async () => {
      const unchecked = dataTransform('set', {
        run: () => rawUpdateMany('a', {}, { $set: { n: 2 } }),
      });
      const checked = dataTransform('set', {
        ...CHECK,
        run: () => rawUpdateMany('a', {}, { $set: { n: 2 } }),
      });

      expect(await resume([OUT], [OUT, STOP, checked], now)).toMatchObject({ kind: 'resume' });
      expect(await resume([OUT], [OUT, STOP, checked], now, { checkHolds: false })).toMatchObject({
        kind: 'copyBehind',
        toRecord: [],
      });
      expect(await resume([OUT], [OUT, STOP, unchecked], now)).toMatchObject({
        kind: 'copyBehind',
        toRecord: [{ operation: { id: unchecked.id }, place: 1 }],
      });
      expect(await resume([OUT, unchecked], [OUT, STOP, unchecked], now)).toMatchObject({
        kind: 'resume',
        finished: new Set([0, 2]),
        skipped: new Set([0, 2]),
      });
    });

    it('puts one made by hand before the later operations whose order counts, also when a checked one has moved', async () => {
      const made = dataTransform('set', { run: () => rawUpdateMany('a', {}, { $set: { n: 2 } }) });
      const moved = createIndex('c', [{ field: 'n', direction: 1 }]);
      const dropped = dropCollection('d');

      expect(
        await resume([OUT, dropped, moved], [OUT, moved, STOP, made, dropped], now, {
          before: [...now, ...live('c')],
        }),
      ).toMatchObject({
        kind: 'copyBehind',
        toRecord: [{ operation: { id: made.id }, place: 1 }],
      });
    });

    it('makes a $merge again before a fill, but not when a pipeline has filled a nested field', async () => {
      const MERGE_A = copy('a', { $merge: 'b' });
      const pipeline = nested([{ $set: { 'x.y': 1 } }]);
      const plain = nested({ $set: { 'x.y': 1 } });

      expect(await resume([MERGE_A, plain], [MERGE_A, plain, STOP, drop], now)).toMatchObject({
        kind: 'resume',
        repeated: new Set([0]),
      });
      expect(await resume([MERGE_A, pipeline], [MERGE_A, pipeline, STOP, drop], now)).toMatchObject(
        {
          kind: 'copyBehind',
        },
      );
    });

    it('may take the database for a restored one also when only the source of the copy is there again, but not when a collection has another name', async () => {
      const done = [OUT];
      const from = { before: live('a', 'b') };

      expect(
        await resume(done, [...done, STOP], [{ name: 'a', uuid: 'other' }], from),
      ).toMatchObject({ kind: 'collectionsReplaced', mayBeRestored: true });
      const renamed = [
        { name: 'a', uuid: 'other' },
        ...live('b').map((each) => ({ ...each, name: 'c' })),
      ];
      expect(await resume(done, [...done, STOP], renamed, from)).toMatchObject({
        kind: 'collectionsReplaced',
        mayBeRestored: false,
      });
    });

    const nested = (update: Parameters<typeof rawUpdateMany>[2]) =>
      dataTransform('nested', {
        run: () => rawUpdateMany('a', { 'x.y': { $exists: false } }, update),
      });
    const rename = (filter: Record<string, unknown>) =>
      dataTransform('rename', { run: () => rawUpdateMany('a', filter, { $rename: { x: 'y' } }) });
    it.each([
      ['counts a $rename that can overwrite a value', rename({}), 'copyBehind'],
      [
        'leaves out one that selects no document with the new name',
        rename({ y: { $exists: false } }),
        'resume',
      ],
      [
        'leaves out renameField, whose precheck refuses such documents',
        renameField('a', 'x', 'y'),
        'resume',
      ],
      [
        'leaves out a plain $set of a missing nested field, which fails where it would replace a value',
        nested({ $set: { 'x.y': 1 } }),
        'resume',
      ],
      [
        'counts a plain $set through every element of a list',
        dataTransform('every y', {
          run: () =>
            rawUpdateMany('a', { 'x.$[].y': { $exists: false } }, { $set: { 'x.$[].y': 1 } }),
        }),
        'copyBehind',
      ],
      [
        'counts a pipeline that sets a missing nested field',
        nested([{ $set: { 'x.y': 1 } }]),
        'copyBehind',
      ],
    ])('%s', async (_name, operation, kind) => {
      expect(await resume([OUT], [OUT, STOP, operation], now)).toMatchObject({ kind });
    });

    it.each([
      ['may be dropped by hand', [drop], false],
      ['has to stay for a rename', [renameCollection('a', 'old'), dropCollection('old')], true],
      ['has to stay for a validator', [validate('a'), drop], true],
      ['has to stay for an update', [unsetField('a', 'items'), drop], true],
    ])('says whether the source %s', async (_name, rest, keepsCollection) => {
      expect(await resume([OUT], [OUT, STOP, ...rest], now)).toMatchObject({
        removal: { keepsCollection },
      });
    });
  });
});
