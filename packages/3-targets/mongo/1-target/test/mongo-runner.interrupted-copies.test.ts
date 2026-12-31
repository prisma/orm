import { structuredError } from '@internal/utils/structured-error';
import { MongoWriteConcernError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  dataTransform,
  deleteDocuments,
  dropCollection,
  rawAggregate,
} from '../src/core/migrations/migration-factories';
import {
  execute as executeInSpace,
  failureFields,
  type Harness,
  makeHarness,
  makeRunPlan,
} from './mongo-runner-harness';

/** Runs `ops` with the name of a migration directory, because a dataTransform always comes from a migration.ts. */
const execute = (
  harness: Harness,
  ops: Parameters<typeof executeInSpace>[1],
  executionChecks?: Parameters<typeof executeInSpace>[2],
) => executeInSpace(harness, ops, executionChecks, undefined, { dirName: '20261201T0000_change' });

const FILTER = { at: { $exists: true } };
const SAMPLE = { kind: 'sample' };
const unionCopy = dataTransform('move Measurement to measurements', {
  run: () =>
    rawAggregate('measurements', [
      { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
      { $out: 'measurements' },
    ]),
});
const groupsCopy = dataTransform('move Measurement and Sample to measurements', {
  run: () =>
    rawAggregate('measurements', [
      { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
      { $unionWith: { coll: 'events', pipeline: [{ $match: SAMPLE }] } },
      { $out: 'measurements' },
    ]),
});
const renameCopy = dataTransform('copy readings to measurements', {
  run: () => rawAggregate('measurements', [{ $unionWith: 'readings' }, { $out: 'measurements' }]),
});
const deletion = deleteDocuments({ collection: 'events', filter: FILTER });
const sampleDeletion = deleteDocuments({ collection: 'events', filter: SAMPLE });
const drop = dropCollection('readings');
const checkedCopy = dataTransform('move Member to members', {
  check: { source: () => rawAggregate('members', [{ $match: FILTER }, { $limit: 1 }]) },
  run: () =>
    rawAggregate('events', [{ $match: FILTER }, { $merge: { into: 'members', on: 'email' } }]),
});

const LOST = new Error('connection 3 to 127.0.0.1:27017 closed');
const NOT_REPLICATED = new MongoWriteConcernError({
  ok: 1,
  writeConcernError: {
    code: 64,
    codeName: 'WriteConcernFailed',
    errmsg: 'waiting for replication timed out',
  },
});

const STEPS =
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN';
const INTERRUPTED = (id: string) =>
  `Operation ${id} was interrupted, and its copy may have finished or may still be running. ${STEPS}: ${LOST.message}`;
const KEEPS_RUNNING = 'MongoDB can keep running a copy after the connection that sent it drops.';
const ADDS_AGAIN =
  'If the copy finished, or still finishes, the next run copies the same documents into collection measurements again.';
const DELETE_NOT_RUN = `Operation ${deletion.id}, which deletes the copied documents from collection events, has not run.`;
const REFERENCE = `${STEPS}. The operations that ran before the failure stay applied.`;

/** Makes the counts that precede the copy return `counts`, and then the copy fail with `error`. */
const failAfterCounts = (harness: Harness, error: unknown, counts: readonly number[]) => {
  for (const count of counts)
    harness.driver.queueResponse(count === 0 ? [] : [{ documents: count }]);
  harness.driver.failAggregateWith(error, counts.length);
};

describe('MongoMigrationRunner, a copy whose outcome the runner does not learn', () => {
  it.each([
    {
      move: 'of the documents a filter selects',
      operations: [unionCopy, deletion],
      counted: [3, 2],
      why: `${ADDS_AGAIN} ${KEEPS_RUNNING} Just before the copy started, the runner counted 3 documents in collection measurements, and 2 in collection events that the copy selects. ${DELETE_NOT_RUN}`,
      meta: {
        sourceCollection: 'events',
        countsBeforeCopy: { inTarget: 3, selected: 2 },
        pendingSourceRemovals: [deletion.id],
      },
    },
    {
      move: 'of two groups, each with its own delete',
      operations: [groupsCopy, deletion, sampleDeletion],
      counted: [1, 2, 4],
      why: `${ADDS_AGAIN} ${KEEPS_RUNNING} Just before the copy started, the runner counted 1 document in collection measurements, and 6 in collection events that the copy selects. Operations ${deletion.id} and ${sampleDeletion.id}, which delete the copied documents from collection events, have not run.`,
      meta: {
        sourceCollection: 'events',
        countsBeforeCopy: { inTarget: 1, selected: 6 },
        pendingSourceRemovals: [deletion.id, sampleDeletion.id],
      },
    },
    {
      move: 'of a whole collection',
      operations: [renameCopy, drop],
      counted: [0, 4],
      why: `${ADDS_AGAIN} ${KEEPS_RUNNING} Just before the copy started, the runner counted 0 documents in collection measurements, and 4 in collection readings that the copy selects. Operation ${drop.id}, which drops collection readings, has not run.`,
      meta: {
        sourceCollection: 'readings',
        countsBeforeCopy: { inTarget: 0, selected: 4 },
        pendingSourceRemovals: [drop.id],
      },
    },
    {
      move: 'whose source held nothing to copy',
      operations: [unionCopy, deletion],
      counted: [3, 0],
      why: `If documents were written to collection events after the runner counted, the copy can have taken them, and the next run then copies them into collection measurements again. ${KEEPS_RUNNING} Just before the copy started, the runner counted 3 documents in collection measurements, and 0 in collection events that the copy selects. ${DELETE_NOT_RUN}`,
      meta: {
        sourceCollection: 'events',
        countsBeforeCopy: { inTarget: 3, selected: 0 },
        pendingSourceRemovals: [deletion.id],
      },
    },
  ])('reports what it knows of a move $move', async ({ operations, counted, why, meta }) => {
    const harness = makeHarness();
    failAfterCounts(harness, LOST, counted);

    const result = await execute(harness, operations);

    const [copy] = operations;
    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.COPY_OUTCOME_UNKNOWN',
      message: INTERRUPTED(String(copy?.id)),
      why: `${why} ${REFERENCE}`,
      meta: {
        operationId: copy?.id,
        stage: '$out',
        targetCollection: 'measurements',
        databaseUnchanged: false,
        ...meta,
      },
    });
  });

  it.each([
    {
      reason: 'reading the counts fails',
      arrange: (harness: Harness) => harness.driver.failAggregateWith(LOST),
    },
    {
      reason: 'a count is too large for a JavaScript number to hold exactly',
      arrange: (harness: Harness) => failAfterCounts(harness, LOST, [2 ** 53, 2]),
    },
    {
      reason: 'a count is not a number',
      arrange: (harness: Harness) => {
        harness.driver.queueResponse([{ documents: { low: 3, high: 0 } }]);
        harness.driver.queueResponse([{ documents: 2 }]);
        harness.driver.failAggregateWith(LOST, 2);
      },
    },
    {
      reason:
        'the two collections have different collations, so the copy selects with the collation of its target',
      arrange: (harness: Harness) => {
        harness.inspectionExecutor.collections = [
          { name: 'measurements', options: { collation: { locale: 'en', strength: 2 } } },
          { name: 'events', options: {} },
        ];
        harness.driver.failCopiesWith(LOST, harness.adapter);
      },
    },
  ])('reports a move without counts when $reason', async ({ arrange }) => {
    const harness = makeHarness();
    arrange(harness);

    const result = await execute(harness, [unionCopy, deletion]);

    const { code, why, meta } = failureFields(result.assertNotOk());
    expect({ code, why, counts: meta['countsBeforeCopy'] }).toEqual({
      code: 'MIGRATION.COPY_OUTCOME_UNKNOWN',
      why: `${ADDS_AGAIN} ${KEEPS_RUNNING} The runner could not count the documents of the two collections exactly before the copy. ${DELETE_NOT_RUN} ${REFERENCE}`,
      counts: undefined,
    });
  });

  it.each([
    { form: 'as the contract gives it', collation: { locale: 'en', strength: 2 } },
    {
      form: 'in the full form MongoDB reports',
      collation: {
        locale: 'en',
        caseLevel: false,
        caseFirst: 'off',
        strength: 2,
        numericOrdering: false,
        alternate: 'non-ignorable',
        maxVariable: 'punct',
        normalization: false,
        backwards: false,
        version: '57.1',
      },
    },
  ])(
    'counts a copy whose two collections have the same collation, $form',
    async ({ collation }) => {
      const harness = makeHarness();
      harness.inspectionExecutor.collections = [
        { name: 'measurements', options: { collation } },
        { name: 'events', options: { collation } },
      ];
      failAfterCounts(harness, LOST, [3, 2]);

      const result = await execute(harness, [unionCopy, deletion]);

      expect(failureFields(result.assertNotOk()).meta).toMatchObject({
        countsBeforeCopy: { inTarget: 3, selected: 2 },
      });
    },
  );

  it('counts the documents each filter of the copy selects', async () => {
    const harness = makeHarness();
    failAfterCounts(harness, LOST, [1, 2, 4]);

    await execute(harness, [groupsCopy, deletion, sampleDeletion]);

    expect(harness.adapter.loweredPlans.slice(0, 3).map(({ command }) => command)).toEqual([
      expect.objectContaining({ collection: 'measurements', pipeline: [{ $count: 'documents' }] }),
      expect.objectContaining({
        collection: 'events',
        pipeline: [{ $match: FILTER }, { $count: 'documents' }],
      }),
      expect.objectContaining({
        collection: 'events',
        pipeline: [{ $match: SAMPLE }, { $count: 'documents' }],
      }),
    ]);
  });

  it('runs the copy when reading the counts before it fails, since the counts are only advice', async () => {
    const harness = makeHarness();
    harness.driver.failNextAggregateWith(LOST);

    const result = await execute(harness, [unionCopy, deletion]);

    expect({
      ok: result.ok,
      copied: harness.adapter.loweredPlans.some(
        ({ command }) =>
          'pipeline' in command && JSON.stringify(command.pipeline.at(-1)).includes('$out'),
      ),
    }).toEqual({ ok: true, copied: true });
  });

  it.each([
    {
      shape: 'an $out copy with a stage the planner does not write after its $match',
      copy: dataTransform('move one Measurement to measurements', {
        run: () =>
          rawAggregate('measurements', [
            { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }, { $limit: 100 }] } },
            { $out: 'measurements' },
          ]),
      }),
      source: undefined,
      into: 'measurements',
      stage: '$out',
    },
    {
      shape: 'a $merge copy with options the planner does not write',
      copy: dataTransform('move Member to members', {
        run: () =>
          rawAggregate('events', [
            { $match: FILTER },
            { $merge: { into: 'members', on: 'email' } },
          ]),
      }),
      source: 'events',
      into: 'members',
      stage: '$merge',
    },
    {
      shape: 'a $merge copy that sets _id',
      copy: dataTransform('move Member to members', {
        run: () =>
          rawAggregate('events', [
            { $match: FILTER },
            { $set: { _id: '$email' } },
            { $merge: { into: 'members' } },
          ]),
      }),
      source: 'events',
      into: 'members',
      stage: '$merge',
    },
    {
      shape: 'a $merge copy into another database',
      copy: dataTransform('archive Member', {
        run: () =>
          rawAggregate('events', [{ $merge: { into: { db: 'archive', coll: 'members' } } }]),
      }),
      source: 'events',
      into: 'archive.members',
      stage: '$merge',
    },
  ])('reports what it knows of a copy written by hand: $shape', async (written) => {
    const { copy, source, into, stage } = written;
    const harness = makeHarness();
    harness.driver.failAggregateWith(LOST);

    const result = await execute(harness, [copy, deletion]);

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.COPY_OUTCOME_UNKNOWN',
      message: INTERRUPTED(copy.id),
      why: `Operation ${copy.id} writes into collection ${into} with an aggregate that ends in ${stage}. If the copy finished, or still finishes, the next run can write the documents a second time. ${KEEPS_RUNNING} ${REFERENCE}`,
      meta: {
        operationId: copy.id,
        stage,
        ...(source === undefined ? {} : { sourceCollection: source }),
        targetCollection: into,
        databaseUnchanged: false,
      },
    });
  });

  it.each([
    {
      when: 'with postchecks on',
      executionChecks: undefined,
      unless: ", unless the operation's check shows that it ran",
    },
    {
      when: 'not with postchecks off',
      executionChecks: { prechecks: true, postchecks: false, idempotencyChecks: true },
      unless: '',
    },
  ])(
    'says that the check of a copy can keep the next run from repeating it, $when',
    async ({ executionChecks, unless }) => {
      const harness = makeHarness();
      for (const _ of ['idempotency check', 'precheck']) harness.driver.queueResponse([{ _id: 1 }]);
      harness.driver.failCopiesWith(LOST, harness.adapter);

      const result = await execute(harness, [checkedCopy, deletion], executionChecks);

      expect(failureFields(result.assertNotOk()).why).toBe(
        `Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. If the copy finished, or still finishes, the next run can write the documents a second time${unless}. ${KEEPS_RUNNING} ${REFERENCE}`,
      );
    },
  );

  it.each([
    {
      when: 'before the copy',
      passes: 1,
      message: 'failed before its copy started',
      why: 'The copy has written nothing. The failed apply changed nothing.',
      meta: { databaseUnchanged: true },
    },
    {
      when: 'after the copy',
      passes: 3,
      message: `failed after its copy finished. ${STEPS}`,
      why: `Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. The next run can write the documents a second time, unless the operation's check shows that it ran. ${REFERENCE}`,
      meta: {
        stage: '$merge',
        sourceCollection: 'events',
        targetCollection: 'members',
        databaseUnchanged: false,
      },
    },
  ])(
    'knows the outcome when a check $when loses the connection',
    async ({ passes, message, why, meta }) => {
      const harness = makeHarness();
      for (const _ of ['idempotency check', 'precheck']) harness.driver.queueResponse([{ _id: 1 }]);
      harness.driver.failAggregateWith(LOST, passes);

      const result = await execute(harness, [checkedCopy, deletion]);

      expect(failureFields(result.assertNotOk())).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message: `Operation ${checkedCopy.id} ${message}: ${LOST.message}`,
        why,
        meta: { operationId: checkedCopy.id, ...meta },
      });
    },
  );

  it('says that the primary finished an $out copy whose replication it could not confirm', async () => {
    const harness = makeHarness();
    failAfterCounts(harness, NOT_REPLICATED, [3, 2]);

    const result = await execute(harness, [unionCopy, deletion]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.COPY_OUTCOME_UNKNOWN',
      message: `Operation ${unionCopy.id} finished its copy on the primary, but MongoDB could not confirm that it was replicated. ${STEPS}: ${NOT_REPLICATED.message}`,
      why: `Unless a failover undoes the copy, the next run copies the same documents into collection measurements again. Just before the copy started, the runner counted 3 documents in collection measurements, and 2 in collection events that the copy selects. ${DELETE_NOT_RUN} ${REFERENCE}`,
      meta: { finishedOnPrimary: true, databaseUnchanged: false },
    });
  });

  it('does not say that a $merge copy finished when MongoDB could not confirm its replication', async () => {
    const harness = makeHarness();
    for (const _ of ['idempotency check', 'precheck']) harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.failCopiesWith(NOT_REPLICATED, harness.adapter);

    const result = await execute(harness, [checkedCopy, deletion]);

    const { code, message, why, meta } = failureFields(result.assertNotOk());
    expect({ code, message, why, finished: meta['finishedOnPrimary'] }).toEqual({
      code: 'MIGRATION.COPY_OUTCOME_UNKNOWN',
      message: `Operation ${checkedCopy.id} may have finished its copy, but MongoDB could not confirm that it was replicated. ${STEPS}: ${NOT_REPLICATED.message}`,
      why: `Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. If the copy finished, the next run can write the documents a second time, unless the operation's check shows that it ran. ${REFERENCE}`,
      finished: undefined,
    });
  });

  it('does not take a copy for a move when no operation after it empties its source', async () => {
    const harness = makeHarness();
    failAfterCounts(harness, LOST, [3, 2]);

    const result = await execute(harness, [unionCopy]);

    const { why, meta } = failureFields(result.assertNotOk());
    expect({ why, meta }).toEqual({
      why: `Operation ${unionCopy.id} writes into collection measurements with an aggregate that ends in $out. If the copy finished, or still finishes, the next run can write the documents a second time. ${KEEPS_RUNNING} ${REFERENCE}`,
      meta: {
        operationId: unionCopy.id,
        stage: '$out',
        targetCollection: 'measurements',
        databaseUnchanged: false,
      },
    });
  });

  it('names every earlier operation without a check, also a move whose source is empty', async () => {
    const fill = dataTransform('fill status', { run: () => makeRunPlan() });
    const harness = makeHarness();
    const responses = [[], [], [], [{ _id: 1 }], [], [], []];
    for (const rows of responses) harness.driver.queueResponse(rows);
    harness.driver.failAggregateWith(LOST, 7);

    const result = await execute(harness, [unionCopy, deletion, fill, renameCopy, drop]);

    const { message, why, meta } = failureFields(result.assertNotOk());
    expect(message).toBe(INTERRUPTED(renameCopy.id));
    expect(why).toContain(
      `The next run repeats operations ${unionCopy.id} and ${fill.id}, which ran before and have no check. ${STEPS}.`,
    );
    expect(meta).toMatchObject({ earlierOperationsWithoutCheck: [unionCopy.id, fill.id] });
  });

  it('says that the next run repeats everything when checks are off', async () => {
    const harness = makeHarness();
    for (const rows of [[], [], [], [{ _id: 1 }]]) harness.driver.queueResponse(rows);
    harness.driver.failAggregateWith(LOST, 4);

    const result = await execute(harness, [unionCopy, checkedCopy], {
      prechecks: true,
      postchecks: false,
      idempotencyChecks: true,
    });

    expect(failureFields(result.assertNotOk()).why).toContain(
      'With checks turned off, as in this run, the next run repeats every operation that ran before.',
    );
  });

  it('adds the facts, and whether the database was changed, to an error that has a code, which it keeps', async () => {
    const harness = makeHarness();
    const lost = structuredError('DRIVER.CONNECTION_FAILED', 'The connection was lost', {
      why: 'The server closed it.',
    });
    harness.driver.failCopiesWith(lost, harness.adapter);

    await expect(
      execute(harness, [checkedCopy, deletion], {
        prechecks: false,
        postchecks: false,
        idempotencyChecks: false,
      }),
    ).rejects.toMatchObject({
      code: 'DRIVER.CONNECTION_FAILED',
      message: 'The connection was lost',
      why: `The server closed it. Operation ${checkedCopy.id} was interrupted, and its copy may have finished or may still be running. Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. If the copy finished, or still finishes, the next run can write the documents a second time. ${KEEPS_RUNNING} ${REFERENCE}`,
      meta: { databaseUnchanged: false },
    });
  });

  it.each([
    { copy: unionCopy, error: LOST, counted: [3, 2] },
    { copy: unionCopy, error: LOST, counted: [3, 0] },
    { copy: unionCopy, error: NOT_REPLICATED, counted: [3, 2] },
    { copy: renameCopy, error: LOST, counted: [3, 2] },
  ])('tells the reader to do nothing: facts only, case %#', async ({ copy, error, counted }) => {
    const harness = makeHarness();
    failAfterCounts(harness, error, counted);

    const result = await execute(harness, [copy, deletion, drop]);

    const { why } = failureFields(result.assertNotOk());
    const sentences = String(why).split(/(?<=[.:]) /);
    expect(sentences.length).toBeGreaterThan(3);
    expect(
      sentences.filter(
        (sentence) => !/^(If|MongoDB|Just|Unless|Operations?|The|What) /.test(sentence),
      ),
    ).toEqual([]);
    expect(why).not.toMatch(/\b(you|your|must|should|first|wait|mongosh)\b/i);
  });

  it.each([
    {
      shape: 'with no stage between its $match and $merge',
      pipeline: [{ $match: FILTER }, { $merge: { into: 'members' } }],
      options: undefined,
    },
    {
      shape: 'with the $set and $unset stages that rename fields, skipping validation',
      pipeline: [
        { $match: FILTER },
        { $set: { fullName: '$name', kind: { $literal: 'member' } } },
        { $unset: ['name'] },
        { $merge: { into: 'members' } },
      ],
      options: { bypassDocumentValidation: true },
    },
  ])(
    'passes on what a move the planner prints into a collection that is not time-series throws, since its merge stage matches by _id and a re-run is safe: $shape',
    async ({ pipeline, options }) => {
      const copy = dataTransform('move Member to members', {
        run: () => rawAggregate('events', pipeline, options),
      });
      const harness = makeHarness();
      harness.driver.failAggregateWith(LOST);

      await expect(execute(harness, [copy, deletion])).rejects.toBe(LOST);
    },
  );
});
