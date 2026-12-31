import { ListCollectionsCommand } from '@internal/mongo-query-ast/control';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { InvariantError } from '@internal/utils/invariant-error';
import { MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createIndex,
  dataTransform,
  deleteDocuments,
  dropCollection,
  rawAggregate,
} from '../src/core/migrations/migration-factories';
import {
  executeFromMigrationDirectory,
  execute as executeInSpace,
  failureFields,
  makeHarness,
  makeRunPlan,
  NOOP_SIGNATURE_OPS,
  type Row,
} from './mongo-runner-harness';

/** Runs `ops` as an application migration on disk, as every dataTransform comes from a migration.ts. */
const execute = (
  harness: Parameters<typeof executeInSpace>[0],
  ops: Parameters<typeof executeInSpace>[1],
  executionChecks?: Parameters<typeof executeInSpace>[2],
  callbacks?: Parameters<typeof executeInSpace>[3],
) => executeInSpace(harness, ops, executionChecks, callbacks, { dirName: '20261201T0000_change' });

const FILTER = { at: { $exists: true } };
const unionCopy = dataTransform('move Measurement to measurements', {
  run: () =>
    rawAggregate('measurements', [
      { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
      { $out: 'measurements' },
    ]),
});
const renameCopy = dataTransform('copy readings to measurements', {
  run: () => rawAggregate('measurements', [{ $unionWith: 'readings' }, { $out: 'measurements' }]),
});
const loneCopy = dataTransform('move Measurement to measurements', {
  run: () => rawAggregate('events', [{ $match: FILTER }, { $out: 'measurements' }]),
});
const deletion = deleteDocuments({ collection: 'events', filter: FILTER });
const failingUpdate = dataTransform('fill status', { run: () => makeRunPlan() });
const checkedTransform = dataTransform('fill name', {
  check: { source: () => rawAggregate('events', [{ $match: { name: null } }, { $limit: 1 }]) },
  run: () => makeRunPlan(),
});
const badValue = new MongoServerError({
  ok: 0,
  code: 2,
  codeName: 'BadValue',
  errmsg: 'bad value',
});
const COPY_COUNTS: Row[][] = [[], []];
const LOST = new Error('connection 3 to 127.0.0.1:27017 closed');
const copyAndDelete = [...COPY_COUNTS, [], [{ _id: 1 }], [], []];
const stopsAtCheckedTransform = [...copyAndDelete, [{ _id: 1 }], []];

const STEPS =
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.';
const COPIED = (id: string, source: string, into = 'measurements') =>
  `Before that, operation ${id} copied documents from collection ${source} into collection ${into}, and they may not all have been removed from collection ${source}.`;
const STATE = `${COPIED(unionCopy.id, 'events')} Another run now can write documents twice. ${STEPS}`;
const REPEATED = (id: string, source: string, into = 'measurements') =>
  `Operation ${id} finished its copy and has no check, so the next run copies the documents that are still in collection ${source} into collection ${into} again. Just before the copy started, the runner counted 0 documents in collection ${into}, and 0 in collection ${source} for the copy to add.`;
const DELETION = `Operation ${deletion.id}, which deletes the copied documents from collection events,`;
const STAY = 'The operations that ran before the failure stay applied.';

const endsWith = (result: Awaited<ReturnType<typeof execute>>, end: string) =>
  String(failureFields(result.assertNotOk()).why).endsWith(end);

describe('MongoMigrationRunner, a stop after a move into a time-series collection finished its copy', () => {
  it('reports the delete that has not run when the apply stops between the copy and the delete', async () => {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(badValue);

    const result = await execute(harness, [unionCopy, failingUpdate, deletion]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `Operation ${failingUpdate.id} failed: MongoDB error 2 (BadValue): bad value. ${STATE}`,
      meta: {
        operationId: failingUpdate.id,
        databaseUnchanged: false,
        movesWithSourceNotEmptied: [
          {
            operationId: unionCopy.id,
            sourceCollection: 'events',
            targetCollection: 'measurements',
            countsBeforeCopy: { inTarget: 0, selected: 0 },
            operationsLeftToEmptySource: [deletion.id],
          },
        ],
      },
    });
    expect(failureFields(result.assertNotOk()).why).toMatch(
      /^Documents the update changed before the error stay changed, .* Fix what MongoDB names; .* with node\. Operation /,
    );
    expect(
      endsWith(
        result,
        `${REPEATED(unionCopy.id, 'events')} ${DELETION} has not run. ${STEPS} ${STAY}`,
      ),
    ).toBe(true);
  });

  it('ends with the way to the steps when an index cannot be built between the copy and the drop', async () => {
    const harness = makeHarness({
      ddlError: new MongoServerError({
        ok: 0,
        code: 11000,
        codeName: 'DuplicateKey',
        errmsg: 'E11000 index: code_1 dup key: { code: 1 }',
        keyPattern: { code: 1 },
        keyValue: { code: 1 },
      }),
    });
    const drop = dropCollection('readings');

    const result = await execute(harness, [
      renameCopy,
      createIndex('users', [{ field: 'code', direction: 1 }], { unique: true }),
      drop,
    ]);

    const { message, why } = failureFields(result.assertNotOk());
    expect(message.endsWith(STEPS)).toBe(true);
    expect(why).toContain('Each document needs its own value of the indexed fields.');
    expect(why).not.toContain('run the command again');
    expect(
      endsWith(
        result,
        `${REPEATED(renameCopy.id, 'readings')} Operation ${drop.id}, which drops collection readings, has not run. ${STEPS} ${STAY}`,
      ),
    ).toBe(true);
  });

  it('says that the delete may not have finished when it fails itself', async () => {
    const harness = makeHarness();
    for (const rows of [...COPY_COUNTS, [], [{ _id: 1 }]]) harness.driver.queueResponse(rows);
    harness.driver.failUpdateManyWith(badValue);

    const result = await execute(harness, [unionCopy, deletion]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `Operation ${deletion.id} failed: MongoDB error 2 (BadValue): bad value. ${STATE}`,
      why: `Documents the delete removed before the error stay removed. ${REPEATED(unionCopy.id, 'events')} ${DELETION} may not have finished. ${STEPS} ${STAY}`,
    });
  });

  it('gives only facts when the delete throws, as a lost connection does', async () => {
    const harness = makeHarness();
    for (const rows of [...COPY_COUNTS, [], [{ _id: 1 }]]) harness.driver.queueResponse(rows);
    harness.driver.failUpdateManyWith(new Error('connection 3 to 127.0.0.1:27017 closed'));

    const result = await execute(harness, [unionCopy, deletion]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `Operation ${deletion.id} failed: connection 3 to 127.0.0.1:27017 closed. ${STATE}`,
      why: `${REPEATED(unionCopy.id, 'events')} ${DELETION} may not have finished. ${STEPS} ${STAY}`,
    });
  });

  it('adds the facts to a structured error that an operation after the copy throws, and says that the database was changed', async () => {
    const writingCheck = dataTransform('fill name', {
      check: { source: () => rawAggregate('events', [{ $out: 'elsewhere' }]) },
      run: () => makeRunPlan(),
    });
    const harness = makeHarness();

    await expect(execute(harness, [unionCopy, writingCheck, deletion])).rejects.toMatchObject({
      code: 'MIGRATION.DATA_TRANSFORM_CHECK_NOT_READ_ONLY',
      why: `A migration check must only read, so that running it cannot change the database; the $out stage of its pipeline writes its results to a collection. The apply stopped at operation ${writingCheck.id}. ${COPIED(unionCopy.id, 'events')} Another run now can write documents twice. ${REPEATED(unionCopy.id, 'events')} ${DELETION} has not run. ${STEPS} ${STAY}`,
      meta: expect.objectContaining({
        databaseUnchanged: false,
        movesWithSourceNotEmptied: [expect.objectContaining({ operationId: unionCopy.id })],
      }),
    });
  });

  it('says nothing about the copy once the delete has finished', async () => {
    const harness = makeHarness();
    for (const rows of stopsAtCheckedTransform) harness.driver.queueResponse(rows);

    const result = await execute(harness, [unionCopy, deletion, checkedTransform]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: 'The operations that ran before the failure stay applied.',
    });
  });

  it('says nothing about the copy when the apply fails after its last operation', async () => {
    const harness = makeHarness({
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        readSignature: async () => ({
          storageHash: 'origin',
          profileHash: 'origin',
          updatedAt: new Date(0),
          invariants: [],
        }),
        updateSignature: async () => false,
      },
    });
    for (const rows of copyAndDelete) harness.driver.queueResponse(rows);

    const result = await execute(harness, [unionCopy, deletion]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      why: 'Another process changed the contract signature and changed it back while this run was writing it. Run the command again. The operations that ran before the failure stay applied.',
    });
  });

  it('pairs each of two copies from one source with the delete that has its filter', async () => {
    const other = { name: { $exists: true } };
    const readingsCopy = dataTransform('move Reading to readings', {
      run: () =>
        rawAggregate('readings', [
          { $unionWith: { coll: 'events', pipeline: [{ $match: other }] } },
          { $out: 'readings' },
        ]),
    });
    const otherDeletion = deleteDocuments({ collection: 'events', filter: other });
    const harness = makeHarness();
    for (const rows of [...COPY_COUNTS, [], ...COPY_COUNTS, [], [{ _id: 1 }], [], []]) {
      harness.driver.queueResponse(rows);
    }
    harness.driver.failUpdateManyWith(badValue);

    const result = await execute(harness, [unionCopy, readingsCopy, deletion, otherDeletion]);

    const { message, why } = failureFields(result.assertNotOk());
    expect(message).toContain(
      `${COPIED(unionCopy.id, 'events')} ${COPIED(readingsCopy.id, 'events', 'readings')} Another run now`,
    );
    expect(why).toContain(
      `${REPEATED(unionCopy.id, 'events')} ${DELETION} may not have finished. ${REPEATED(readingsCopy.id, 'events', 'readings')} Operation ${otherDeletion.id}, which deletes the copied documents from collection events, has not run. ${STEPS}`,
    );
  });

  it('names each unfinished delete of a copy with one $unionWith stage for each group of models', async () => {
    const sample = { kind: 'sample' };
    const groupsCopy = dataTransform('move Measurement and Sample to measurements', {
      run: () =>
        rawAggregate('measurements', [
          { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }, { $unset: ['x'] }] } },
          { $unionWith: { coll: 'events', pipeline: [{ $match: sample }] } },
          { $out: 'measurements' },
        ]),
    });
    const sampleDeletion = deleteDocuments({ collection: 'events', filter: sample });
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(badValue);

    const result = await execute(harness, [groupsCopy, failingUpdate, deletion, sampleDeletion]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      `Operations ${deletion.id} and ${sampleDeletion.id}, which delete the copied documents from collection events, have not run.`,
    );
  });

  it('names only the delete that has not finished once the delete of the other group has', async () => {
    const sample = { kind: 'sample' };
    const groupsCopy = dataTransform('move Measurement and Sample to measurements', {
      run: () =>
        rawAggregate('measurements', [
          { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
          { $unionWith: { coll: 'events', pipeline: [{ $match: sample }] } },
          { $out: 'measurements' },
        ]),
    });
    const sampleDeletion = deleteDocuments({ collection: 'events', filter: sample });
    const harness = makeHarness();
    for (const rows of [[], ...stopsAtCheckedTransform]) harness.driver.queueResponse(rows);

    const result = await execute(harness, [groupsCopy, deletion, checkedTransform, sampleDeletion]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringContaining(
        `Operation ${sampleDeletion.id}, which deletes the copied documents from collection events, has not run.`,
      ),
    });
  });

  it('pairs a copy whose stages rename the field its filter reads with the delete that has its filter', async () => {
    const renamingCopy = dataTransform('move Measurement to measurements', {
      run: () =>
        rawAggregate('measurements', [
          {
            $unionWith: {
              coll: 'events',
              pipeline: [{ $match: FILTER }, { $set: { when: '$at' } }, { $unset: ['at'] }],
            },
          },
          { $out: 'measurements' },
        ]),
    });
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(badValue);

    const result = await execute(harness, [renamingCopy, failingUpdate, deletion]);

    expect(failureFields(result.assertNotOk()).why).toContain(`${DELETION} has not run.`);
  });

  it('throws an InvariantError again as it is, with no advice', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([]);
    const bug = new InvariantError('an invariant broke');
    harness.driver.failUpdateManyWith(bug);

    await expect(execute(harness, [unionCopy, failingUpdate, deletion])).rejects.toBe(bug);
  });

  it.each([
    {
      shape: 'a copy that only a delete before it follows',
      operations: [deletion, unionCopy, failingUpdate],
    },
    {
      shape: 'a copy whose delete has another filter',
      operations: [
        unionCopy,
        failingUpdate,
        deleteDocuments({ collection: 'events', filter: { stale: true } }),
      ],
    },
    {
      shape: 'a summary $out followed by an unrelated delete',
      operations: [
        dataTransform('summarize events', {
          run: () => rawAggregate('events', [{ $group: { _id: '$name' } }, { $out: 'summary' }]),
        }),
        deleteDocuments({ collection: 'events', filter: { stale: true } }),
        failingUpdate,
      ],
    },
    {
      shape: 'an $out that rewrites its own collection',
      operations: [
        dataTransform('reshape measurements', {
          run: () =>
            rawAggregate('measurements', [{ $set: { unit: 'C' } }, { $out: 'measurements' }]),
        }),
        failingUpdate,
      ],
    },
    {
      shape: 'a copy that reads only its source',
      operations: [loneCopy, failingUpdate, deletion],
    },
    {
      shape: 'a copy of the whole source followed by the drop of another collection',
      operations: [renameCopy, failingUpdate, dropCollection('archive')],
    },
    {
      shape:
        'a copy whose $unionWith pipeline does not start with $match, followed by the drop of its source',
      operations: [
        dataTransform('reshape readings into measurements', {
          run: () =>
            rawAggregate('measurements', [
              { $unionWith: { coll: 'readings', pipeline: [{ $set: { unit: 'C' } }] } },
              { $out: 'measurements' },
            ]),
        }),
        failingUpdate,
        dropCollection('readings'),
      ],
    },
    {
      shape: 'a copy whose $out writes into another database',
      operations: [
        dataTransform('move Measurement to archive', {
          run: () =>
            rawAggregate('measurements', [
              { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
              { $out: { db: 'archive', coll: 'measurements' } },
            ]),
        }),
        failingUpdate,
        deletion,
      ],
    },
    {
      shape: 'a copy of two groups whose second group has no delete',
      operations: [
        dataTransform('move Measurement and Sample to measurements', {
          run: () =>
            rawAggregate('measurements', [
              { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
              { $unionWith: { coll: 'events', pipeline: [{ $match: { kind: 'sample' } }] } },
              { $out: 'measurements' },
            ]),
        }),
        failingUpdate,
        deletion,
      ],
    },
    {
      shape: 'a copy whose $unionWith pipeline can drop documents its $match selects',
      operations: [
        dataTransform('move one Measurement to measurements', {
          run: () =>
            rawAggregate('measurements', [
              { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }, { $limit: 1 }] } },
              { $out: 'measurements' },
            ]),
        }),
        failingUpdate,
        deletion,
      ],
    },
    {
      shape: 'a copy with an after-check, which a run skips when it holds',
      operations: [
        dataTransform('move Measurement to measurements', {
          check: {
            source: () => rawAggregate('events', [{ $match: FILTER }, { $limit: 1 }]),
          },
          run: () =>
            rawAggregate('measurements', [
              { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
              { $out: 'measurements' },
            ]),
        }),
        failingUpdate,
        deletion,
      ],
    },
  ])(
    'does not take a copy for a move when it has not the form that the planner prints: $shape',
    async ({ operations }) => {
      const harness = makeHarness();
      harness.driver.failUpdateManyWith(badValue);

      const result = await execute(harness, operations);

      expect(failureFields(result.assertNotOk()).meta).not.toHaveProperty(
        'movesWithSourceNotEmptied',
      );
    },
  );

  it('reports the drop that has not run when the apply stops between a copy of the whole source and its drop', async () => {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(badValue);
    const drop = dropCollection('readings');

    const result = await execute(harness, [renameCopy, failingUpdate, drop]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      `${REPEATED(renameCopy.id, 'readings')} Operation ${drop.id}, which drops collection readings, has not run. ${STEPS}`,
    );
  });

  it('says nothing about a copy of the whole source once its drop has run', async () => {
    const harness = makeHarness();
    for (const rows of [...COPY_COUNTS, [], [{ _id: 1 }], []]) harness.driver.queueResponse(rows);

    const result = await execute(harness, [
      renameCopy,
      dropCollection('readings'),
      checkedTransform,
    ]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: 'The operations that ran before the failure stay applied.',
    });
  });

  it('says a drop of the source that threw may not have finished', async () => {
    const harness = makeHarness({ ddlError: LOST });
    harness.inspectionExecutor.collections = [{ name: 'readings' }];
    const drop = dropCollection('readings');

    const result = await execute(harness, [renameCopy, drop]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      `${REPEATED(renameCopy.id, 'readings')} Operation ${drop.id}, which drops collection readings, may not have finished. ${STEPS}`,
    );
  });

  it.each([
    { drop: 'runs', operation: dropCollection('readings'), drops: ['ddl:dropCollection:readings'] },
    {
      drop: 'is skipped, since its after-check finds collection readings gone',
      operation: {
        ...dropCollection('readings'),
        postcheck: [
          {
            description: 'collection readings does not exist',
            source: new ListCollectionsCommand(),
            filter: MongoFieldFilter.eq('name', 'readings'),
            expect: 'notExists' as const,
          },
        ],
      },
      drops: [],
    },
  ])(
    'throws the error of a callback after the drop of the source as it is, when the drop $drop',
    async ({ operation, drops }) => {
      const harness = makeHarness();
      const broke = new Error('the progress display broke');

      await expect(
        execute(harness, [renameCopy, operation], undefined, {
          onOperationComplete: (completed) => {
            if (completed.id === operation.id) throw broke;
          },
        }),
      ).rejects.toBe(broke);
      expect(harness.ddlCalls).toEqual(drops);
    },
  );

  it('keeps the failure of an operation when the callback after it also throws', async () => {
    const harness = makeHarness();
    for (const rows of [...COPY_COUNTS, [], [{ _id: 1 }]]) harness.driver.queueResponse(rows);
    harness.driver.failUpdateManyWith(badValue);

    const result = await execute(harness, [unionCopy, deletion], undefined, {
      onOperationComplete: (operation) => {
        if (operation.id === deletion.id) throw new Error('the progress display broke');
      },
    });

    expect(failureFields(result.assertNotOk())).toMatchObject({
      message: `Operation ${deletion.id} failed: MongoDB error 2 (BadValue): bad value. ${STATE}`,
      why: expect.stringContaining(`${DELETION} may not have finished.`),
    });
  });

  it('keeps the error an operation throws when the callback after it also throws', async () => {
    const harness = makeHarness();
    for (const rows of [...COPY_COUNTS, [], [{ _id: 1 }]]) harness.driver.queueResponse(rows);
    harness.driver.failUpdateManyWith(LOST);

    const result = await execute(harness, [unionCopy, deletion], undefined, {
      onOperationComplete: (operation) => {
        if (operation.id === deletion.id) throw new Error('the progress display broke');
      },
    });

    expect(failureFields(result.assertNotOk()).message).toBe(
      `Operation ${deletion.id} failed: connection 3 to 127.0.0.1:27017 closed. ${STATE}`,
    );
  });

  it('keeps the facts about a copy that finished when the callback after it throws', async () => {
    const harness = makeHarness();
    const broke = new Error('the progress display broke');

    const result = await execute(harness, [unionCopy, deletion], undefined, {
      onOperationComplete: (operation) => {
        if (operation.id === unionCopy.id) throw broke;
      },
    });

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `The apply stopped after operation ${unionCopy.id} finished: the progress display broke. ${STATE}`,
      why: `${REPEATED(unionCopy.id, 'events')} ${DELETION} has not run. ${STEPS} ${STAY}`,
    });
  });

  it('calls a failed $out copy a copy, which wrote nothing', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(badValue, COPY_COUNTS.length);

    const result = await executeFromMigrationDirectory(harness, [unionCopy, deletion], {
      dirName: '20261201T0000_measurements',
    });

    expect(failureFields(result.assertNotOk())).toMatchObject({
      message:
        'Operation data_transform.move Measurement to measurements failed: MongoDB error 2 (BadValue): bad value',
      why: "Collection measurements is as it was: an $out stage replaces it only when the whole pipeline succeeds. Fix what MongoDB names; when it comes from the copy, change its pipeline in the migration's migration.ts; then run that migration.ts with node. Then run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a copy in a dataTransform, runs again. The operations that ran before the failure stay applied.",
    });
  });
});
