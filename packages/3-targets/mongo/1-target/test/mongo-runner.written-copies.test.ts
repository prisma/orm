import { structuredError } from '@internal/utils/structured-error';
import { MongoWriteConcernError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  dataTransform,
  deleteDocuments,
  rawAggregate,
} from '../src/core/migrations/migration-factories';
import {
  execute as executeInSpace,
  failureFields,
  type Harness,
  makeHarness,
} from './mongo-runner-harness';

/** Runs `ops` with the name of a migration directory, because a dataTransform always comes from a migration.ts. */
const execute = (
  harness: Harness,
  ops: Parameters<typeof executeInSpace>[1],
  executionChecks?: Parameters<typeof executeInSpace>[2],
) => executeInSpace(harness, ops, executionChecks, undefined, { dirName: '20261201T0000_change' });

const FILTER = { at: { $exists: true } };
const deletion = deleteDocuments({ collection: 'events', filter: FILTER });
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
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.';
const TWICE = `Another run now can write documents twice. ${STEPS}`;
const MAY_RUN = `Its copy may have finished or may still be running. ${TWICE}`;
const INTERRUPTED = (id: string) => `Operation ${id} was interrupted: ${LOST.message}. ${MAY_RUN}`;
const KEEPS_RUNNING = 'MongoDB can keep running a copy after the connection that sent it drops.';
const REFERENCE = `${STEPS} The operations that ran before the failure stay applied.`;

describe('MongoMigrationRunner, a copy that somebody wrote', () => {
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
      why: `Operation ${copy.id} writes into collection ${into} with an aggregate that ends in ${stage}. ${stage === '$out' ? `The next run repeats the copy. A repeated copy replaces everything in collection ${into}. The copy also reads collection ${into}, so documents can end up there twice.` : 'If the copy finished, or still finishes, the next run can write the documents a second time, or change them again.'} ${KEEPS_RUNNING} ${REFERENCE}`,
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
      reads: 'a collection of the same name, which may be the target',
      from: 'events',
      also: ' If that collection is in the database that this migration changes, the copy also reads it, so documents can end up there twice.',
    },
    { reads: 'no collection of that name', from: 'old_events', also: '' },
  ])(
    'says of an $out copy into a named database that it replaces the target, when it reads $reads',
    async ({ from, also }) => {
      const archive = dataTransform('archive', {
        run: () => rawAggregate(from, [{ $out: { db: 'archive', coll: 'events' } }]),
      });
      const harness = makeHarness();
      harness.driver.failAggregateWith(LOST);

      const result = await execute(harness, [archive]);

      const { message, why } = failureFields(result.assertNotOk());
      expect(message).toBe(
        `Operation ${archive.id} was interrupted: ${LOST.message}. Its copy may have finished or may still be running. Another run now replaces everything in collection archive.events, also documents written there since. ${STEPS}`,
      );
      expect(why).toBe(
        `Operation ${archive.id} writes into collection archive.events with an aggregate that ends in $out. The next run repeats the copy. A repeated copy replaces everything in collection archive.events.${also} ${KEEPS_RUNNING} ${REFERENCE}`,
      );
    },
  );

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
        `Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. If the copy finished, or still finishes, the next run can write the documents a second time, or change them again${unless}. ${KEEPS_RUNNING} ${REFERENCE}`,
      );
    },
  );

  it.each([
    {
      when: 'before the copy',
      passes: 1,
      message: `failed before its copy started: ${LOST.message}`,
      why: 'The copy has written nothing. The failed apply changed nothing.',
      meta: { databaseUnchanged: true },
    },
    {
      when: 'after the copy',
      passes: 3,
      message: `failed: ${LOST.message}. Its copy had finished. ${TWICE}`,
      why: `Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. The next run can write the documents a second time, or change them again, unless the operation's check shows that it ran. ${REFERENCE}`,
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
        message: `Operation ${checkedCopy.id} ${message}`,
        why,
        meta: { operationId: checkedCopy.id, ...meta },
      });
    },
  );

  it('does not say that a $merge copy finished when MongoDB could not confirm its replication', async () => {
    const harness = makeHarness();
    for (const _ of ['idempotency check', 'precheck']) harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.failCopiesWith(NOT_REPLICATED, harness.adapter);

    const result = await execute(harness, [checkedCopy, deletion]);

    const { code, message, why } = failureFields(result.assertNotOk());
    expect({ code, message, why }).toEqual({
      code: 'MIGRATION.COPY_OUTCOME_UNKNOWN',
      message: `Operation ${checkedCopy.id} got no confirmation that its copy was replicated: ${NOT_REPLICATED.message}. Its copy may be incomplete, or finished and not replicated. ${TWICE}`,
      why: `Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. If the copy finished, the next run can write the documents a second time, or change them again, unless the operation's check shows that it ran. ${REFERENCE}`,
    });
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
      why: `The server closed it. The apply stopped at operation ${checkedCopy.id}. Its copy may have finished or may still be running. Another run now can write documents twice. Operation ${checkedCopy.id} writes into collection members with an aggregate that ends in $merge. If the copy finished, or still finishes, the next run can write the documents a second time, or change them again. ${KEEPS_RUNNING} ${REFERENCE}`,
      meta: { databaseUnchanged: false },
    });
  });
});
