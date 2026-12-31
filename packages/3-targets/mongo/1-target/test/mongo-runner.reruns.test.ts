import { encodeBsonValues } from '@internal/family-mongo/migration';
import {
  type AnyMongoMigrationOperation,
  ListIndexesCommand,
  MongoExistsExpr,
  type MongoFilterExpr,
  MongoNotExpr,
} from '@internal/mongo-query-ast/control';
import { MongoFieldFilter } from '@internal/mongo-query-ast/execution';
import { Binary, MinKey, MongoServerError, ObjectId, Timestamp } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  castField,
  createCollection,
  createIndex,
  dataTransform,
  rawAggregate,
  rawUpdateMany,
  removeStoredValue,
  renameCollection,
  renameField,
  renameStoredKey,
  replaceStoredValue,
  unsetField,
} from '../src/core/migrations/migration-factories';
import {
  executeFromMigrationDirectory,
  failureFields,
  type Harness,
  makeHarness,
  makeRunPlan,
  type Row,
  RUN_COLLECTION,
} from './mongo-runner-harness';

/** Runs `ops` as an application migration on disk, whose migration.ts the advice can name. */
const execute = (
  harness: Parameters<typeof executeFromMigrationDirectory>[0],
  ops: Parameters<typeof executeFromMigrationDirectory>[1],
  executionChecks?: Parameters<typeof executeFromMigrationDirectory>[3],
) =>
  executeFromMigrationDirectory(harness, ops, { dirName: '20261201T0000_change' }, executionChecks);

describe('MongoMigrationRunner, a stop after a copy, which has no check', () => {
  const copy = dataTransform('move User to posts', {
    run: () => rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'posts' } }]),
  });

  it('says at a field rename collision that the copy runs again', async () => {
    const harness = makeHarness({ signed: true });
    harness.driver.queueResponse([]);
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.queueResponse([{ _id: 2 }]);

    const result = await execute(harness, [
      copy,
      renameField('posts', 'title', 'headline', { filter: { type: 'bug' } }),
    ]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      'Once the documents are fixed, run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again.',
    );
  });

  it('says at a collection rename whose new collection exists that the copy runs again', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'events' }, { name: 'occasions' }];

    const result = await execute(harness, [copy, renameCollection('events', 'occasions')]);

    const { why, nextActions } = result.assertNotOk();
    expect(why).toMatch(
      /After an earlier run that stopped, occasions may hold the documents that were in events\. .*an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again\. .*it would empty what it filled once events is missing, unless it has a check that still finds nothing left to do after the later ops\. /,
    );
    const steps = nextActions?.map(({ label }) => label) ?? [];
    const checkFirst = steps.findIndex((step) =>
      step.startsWith('First look at the data transforms'),
    );
    expect(steps[checkFirst]).toMatch(
      /If one reads events, it must not run again once events is missing\. If it has no check that still finds nothing left to do after the later ops, and no database has finished the migration, give it one in migration\.ts before you rename events$/,
    );
    expect(steps[checkFirst + 1]).toMatch(
      /^After you gave the data transform that reads events a check that .*, run the file/,
    );
    expect(steps[checkFirst + 2]).toMatch(
      /a database has finished the migration, don't rename events, and go around the migration$/,
    );
    expect(steps[checkFirst + 3]).toMatch(/follow the steps for going around that migration$/);
    expect(steps[checkFirst + 4]).toMatch(
      /^Only once no data transform that ran before the rename reads events without a check that still finds nothing left to do after the later ops: stop the application's writes to events and occasions, and keep them stopped until the run has finished and the two are compared\. Then look at occasions\. If it holds the documents/,
    );
    const safe =
      'Only once no data transform that ran before the rename reads events without a check that still finds nothing left to do after the later ops, and ';
    expect(steps.slice(checkFirst + 5, checkFirst + 7)).toEqual([
      expect.stringContaining(
        `${safe}the application's writes to events and occasions are stopped: if occasions holds`,
      ),
      `${safe}events or occasions has an unused name and the writes are still stopped: run the command again`,
    ]);
  });

  it('says at a collection rename whose new collection exists that a copy with a check can run again, too', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'events' }, { name: 'occasions' }];
    harness.driver.queueResponse([]);
    const checkedCopy = dataTransform('copy', {
      check: { source: () => rawAggregate('events', [{ $match: { copied: null } }]) },
      run: () => rawAggregate('events', [{ $out: 'archive' }]),
    });

    const result = await execute(harness, [checkedCopy, renameCollection('events', 'occasions')]);

    const { why, nextActions } = result.assertNotOk();
    expect(why).toContain('unless it has a check that still finds nothing left to do');
    expect(nextActions?.map(({ label }) => label)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^First look at the data transforms/),
        expect.stringMatching(
          /^Only once no data transform .*: stop the application's writes to events and occasions/,
        ),
      ]),
    );
  });

  it('says that every operation runs again when idempotency checks are off', async () => {
    const harness = makeHarness({ signed: true });
    harness.driver.queueResponse([]);
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.queueResponse([{ _id: 2 }]);

    const result = await execute(
      harness,
      [copy, renameField('posts', 'title', 'headline', { filter: { type: 'bug' } })],
      { prechecks: true, postchecks: true, idempotencyChecks: false },
    );

    expect(failureFields(result.assertNotOk()).why).toContain(
      'Once the documents are fixed, run the command again. With postchecks or idempotency checks turned off, a run skips no operation, so each operation that already ran runs again.',
    );
  });

  it('says that every operation runs again when postchecks are off', async () => {
    const harness = makeHarness({ signed: true });
    harness.driver.queueResponse([]);
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.queueResponse([{ _id: 2 }]);

    const result = await execute(
      harness,
      [copy, renameField('posts', 'title', 'headline', { filter: { type: 'bug' } })],
      { prechecks: true, postchecks: false, idempotencyChecks: true },
    );

    expect(failureFields(result.assertNotOk()).why).toContain(
      'Once the documents are fixed, run the command again. With postchecks or idempotency checks turned off, a run skips no operation, so each operation that already ran runs again.',
    );
  });

  it('says that an operation with no check runs again when it is a create from an ops.json written before creates had one', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'events' }, { name: 'occasions' }];
    const uncheckedCreate = { ...createCollection('members'), postcheck: [] };

    const result = await execute(harness, [
      uncheckedCreate,
      renameCollection('events', 'occasions'),
    ]);

    expect(result.assertNotOk().why).toContain(
      'An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again.',
    );
  });

  const mongoError = (code: number, codeName: string, extra: Record<string, unknown> = {}) =>
    new MongoServerError({ ok: 0, code, codeName, errmsg: `${codeName} error`, ...extra });
  const runsAgain =
    'An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again.';
  const stillMatching = [[{ _id: 1 }], [], [{ _id: 1 }], [{ documents: 1, documentId: 3 }]];

  it.each<{
    readonly stop: string;
    readonly harness?: Parameters<typeof makeHarness>[0];
    readonly setUp?: (harness: Harness) => void;
    readonly responses?: readonly Row[][];
    readonly operation: AnyMongoMigrationOperation;
    readonly says: string;
  }>([
    {
      stop: 'a key rename collision',
      responses: [[{ _id: 1 }], [{ _id: 2 }]],
      operation: renameStoredKey({
        collection: 'orders',
        field: 'lines',
        path: '$[*].sku',
        to: 'code',
      }),
      says: 'Once the documents are fixed, run the command again.',
    },
    {
      stop: 'a rewrite that would duplicate a unique key',
      responses: [[{ _id: 1 }]],
      setUp: (harness) =>
        harness.driver.failUpdateManyWith(
          mongoError(11000, 'DuplicateKey', {
            errmsg: 'E11000 index: code_1 dup key: { code: 1 }',
          }),
        ),
      operation: castField({ collection: 'users', field: 'code', from: ['string'], to: 'int' }),
      says: 'Change or remove the documents that would collide, then run the command again.',
    },
    {
      stop: 'a removed value that documents still hold',
      responses: [[{ _id: 1 }], [{ _id: 2 }], [{ documents: 2, documentId: 5 }]],
      operation: removeStoredValue({
        collection: 'users',
        field: 'status',
        value: 'archived',
        required: true,
      }),
      says: 'Once the documents are fixed, run the command again.',
    },
    {
      stop: "documents a planner rewrite's update did not change",
      responses: stillMatching,
      operation: replaceStoredValue({
        collection: 'users',
        field: 'status',
        from: 'old',
        to: 'new',
      }),
      says: 'Run the command again.',
    },
    {
      stop: "documents a data transform's update did not change",
      responses: [[{ _id: 1 }], ...stillMatching],
      operation: dataTransform('fix status', {
        check: { source: () => rawAggregate('users', [{ $match: { status: 'old' } }]) },
        run: () => makeRunPlan(),
      }),
      says: "Change the update in the migration's migration.ts so it changes them too; then run that migration.ts with node; then run the command again.",
    },
    {
      stop: 'a user who may not skip document validation',
      responses: [[{ _id: 1 }]],
      setUp: (harness) => harness.driver.failUpdateManyWith(mongoError(13, 'Unauthorized')),
      operation: unsetField('users', 'nickname'),
      says: 'Then run the command again.',
    },
    {
      stop: 'a create onto an existing collection',
      setUp: (harness) => {
        harness.inspectionExecutor.collections = [{ name: 'orders' }];
      },
      operation: createCollection('orders'),
      says: 'If orders holds nothing you need, drop it, then run the command again.',
    },
    {
      stop: "a data transform's update that meets a value it cannot convert",
      setUp: (harness) => harness.driver.failUpdateManyWith(mongoError(241, 'ConversionFailure')),
      operation: dataTransform('backfill-status', { run: () => makeRunPlan() }),
      says: "Fix the update in the migration's migration.ts; then run that migration.ts with node; then run the command again.",
    },
    {
      stop: "any other failure of a data transform's update",
      setUp: (harness) => harness.driver.failUpdateManyWith(mongoError(2, 'BadValue')),
      operation: dataTransform('backfill-status', { run: () => makeRunPlan() }),
      says: 'Then run the command again.',
    },
  ])(
    'says at $stop that the copy runs again',
    async ({ harness: options, setUp, responses = [], operation, says }) => {
      const harness = makeHarness({ ...options, signed: true });
      setUp?.(harness);
      for (const rows of [[], ...responses]) harness.driver.queueResponse(rows);

      const result = await execute(harness, [copy, operation]);

      expect(failureFields(result.assertNotOk()).why).toContain(`${says} ${runsAgain}`);
    },
  );
});

describe("MongoMigrationRunner, a data transform's failure in an extension's migration", () => {
  const mongoError = (code: number, codeName: string) =>
    new MongoServerError({ ok: 0, code, codeName, errmsg: `${codeName} error` });
  const fromExtension = (harness: Harness, ops: Parameters<typeof execute>[1]) =>
    executeFromMigrationDirectory(harness, ops, {
      dirName: '20261201T0000_audit',
      spaceId: 'audit',
    });

  it('names no migration.ts, and says to fix the documents in the database', async () => {
    const converting = makeHarness();
    converting.driver.failUpdateManyWith(mongoError(241, 'ConversionFailure'));
    const failing = makeHarness();
    failing.driver.failUpdateManyWith(mongoError(2, 'BadValue'));
    const stillMatching = makeHarness();
    for (const rows of [
      [],
      [{ _id: 1 }],
      [{ _id: 1 }],
      [],
      [{ _id: 1 }],
      [{ documents: 1, documentId: 3 }],
    ])
      stillMatching.driver.queueResponse(rows);
    const update = dataTransform('backfill-status', { run: () => makeRunPlan() });
    const copy = dataTransform('move User to posts', {
      run: () =>
        rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'posts' } }]),
    });
    const checked = dataTransform('fix status', {
      check: { source: () => rawAggregate('users', [{ $match: { status: 'old' } }]) },
      run: () => makeRunPlan(),
    });

    expect([
      failureFields((await fromExtension(converting, [update])).assertNotOk()).why,
      failureFields((await fromExtension(failing, [update])).assertNotOk()).why,
      failureFields((await fromExtension(stillMatching, [copy, checked])).assertNotOk()).why,
    ]).toEqual([
      "MongoDB stopped the data transform's update: ConversionFailure error. Documents it updated before that value stay updated. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents before you run the command again. This migration belongs to an extension, so only a new version of the extension can change its operations. Fix the value MongoDB names in the database; then run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again. The operations that ran before the failure stay applied.",
      "Documents the update changed before the error stay changed. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents before you run the command again. This migration belongs to an extension, so only a new version of the extension can change its operations. Fix what MongoDB names in the database. Then run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again. The operations that ran before the failure stay applied.",
      'It has _id 3. Find them all with db.getCollection("users").find({"status":"old"}) in mongosh. This migration belongs to an extension, so only a new version of the extension can change its operations. Change them in mongosh so the check no longer finds them; then run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again. The operations that ran before the failure stay applied.',
    ]);
  });
});

describe("MongoMigrationRunner, a data transform's update that stops part way", () => {
  const withCheck = (checkFilter: Record<string, unknown>) =>
    dataTransform('backfill-status', {
      check: {
        source: () => rawAggregate(RUN_COLLECTION, [{ $match: checkFilter }, { $limit: 1 }]),
      },
      run: () => makeRunPlan(),
    });
  const runsAgain =
    '. An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again.';
  const skipped = '; operations that already ran are skipped.';
  const changesTheRest =
    'When the command runs again, this update changes only the documents its filter still selects, the same documents its check finds. A document it already took out of that filter is not changed again. A document it changed but left inside that filter, as an update of only other fields does, is changed again.';
  const mayRunOverChanged =
    'When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents before you run the command again.';
  const conversion = new MongoServerError({
    ok: 0,
    code: 241,
    codeName: 'ConversionFailure',
    errmsg: "Failed to parse number 'G1' in $convert",
  });
  const badValue = new MongoServerError({
    ok: 0,
    code: 2,
    codeName: 'BadValue',
    errmsg: 'bad value',
  });
  const conversionWhy = (rerun: string, after: string) =>
    `MongoDB stopped the data transform's update: Failed to parse number 'G1' in $convert. Documents it updated before that value stay updated. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. ${rerun} Fix the update in the migration's migration.ts; then run that migration.ts with node; then run the command again${after} The operations that ran before the failure stay applied.`;
  const otherWhy = (rerun: string, after: string) =>
    `Documents the update changed before the error stay changed. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. ${rerun} Fix what MongoDB names; when it comes from the update, change it in the migration's migration.ts; then run that migration.ts with node. Then run the command again${after} The operations that ran before the failure stay applied.`;

  it.each([
    {
      stop: 'a value it cannot convert',
      error: conversion,
      why: conversionWhy(mayRunOverChanged, runsAgain),
    },
    { stop: 'any other error', error: badValue, why: otherWhy(mayRunOverChanged, runsAgain) },
  ])(
    'says at $stop, for an update with no check, that it runs again over every document its filter selects',
    async ({ error, why }) => {
      const harness = makeHarness();
      harness.driver.failUpdateManyWith(error);
      harness.driver.queueResponse([]);

      const result = await execute(harness, [
        dataTransform('backfill-status', { run: () => makeRunPlan() }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toBe(why);
    },
  );

  it.each([
    {
      stop: 'a value it cannot convert',
      error: conversion,
      why: conversionWhy(changesTheRest, skipped),
    },
    { stop: 'any other error', error: badValue, why: otherWhy(changesTheRest, skipped) },
  ])(
    "says at $stop, for an update whose filter is its check's, that a re-run changes only the rest",
    async ({ error, why }) => {
      const harness = makeHarness();
      harness.driver.failUpdateManyWith(error);
      harness.driver.queueResponse([{ _id: 1 }]);
      harness.driver.queueResponse([{ _id: 1 }]);

      const result = await execute(harness, [withCheck({ status: { $exists: false } })]);

      expect(failureFields(result.assertNotOk()).why).toBe(why);
    },
  );

  it("says an update whose filter is its check's changes again on a re-run a document it changed but left in that filter, such as with an $inc", async () => {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(badValue);
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.queueResponse([{ _id: 1 }]);
    const runFilter = { status: { $exists: false } };

    const result = await execute(harness, [
      dataTransform('count-attempts', {
        check: {
          source: () => rawAggregate(RUN_COLLECTION, [{ $match: runFilter }, { $limit: 1 }]),
        },
        run: () => rawUpdateMany(RUN_COLLECTION, runFilter, { $inc: { attempts: 1 } }),
      }),
    ]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      'A document it changed but left inside that filter, as an update of only other fields does, is changed again.',
    );
  });

  it("says a re-run may run over the documents it changed when the update's filter is not its check's", async () => {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(badValue);
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.queueResponse([{ _id: 1 }]);

    const result = await execute(harness, [withCheck({ status: null })]);

    expect(failureFields(result.assertNotOk()).why).toBe(otherWhy(mayRunOverChanged, skipped));
  });

  const runFilter = { status: { $exists: false } };
  it.each([
    {
      nearMiss: 'whose check reads another collection',
      check: { source: () => rawAggregate('accounts', [{ $match: runFilter }, { $limit: 1 }]) },
      rows: [{ _id: 1 }],
    },
    {
      nearMiss: 'whose check narrows its $match with a later stage',
      check: {
        source: () =>
          rawAggregate(RUN_COLLECTION, [
            { $match: runFilter },
            { $match: { plan: 'free' } },
            { $limit: 1 },
          ]),
      },
      rows: [{ _id: 1 }],
    },
    {
      nearMiss: 'whose postcheck expects a document',
      check: {
        source: () => rawAggregate(RUN_COLLECTION, [{ $match: runFilter }, { $limit: 1 }]),
        expect: 'notExists' as const,
      },
      rows: [],
    },
    {
      nearMiss: 'whose check has a filter of its own',
      check: {
        source: () => rawAggregate(RUN_COLLECTION, [{ $match: runFilter }, { $limit: 1 }]),
        filter: MongoFieldFilter.eq('_id', 1),
      },
      rows: [{ _id: 1 }],
    },
    {
      nearMiss: 'whose check asks whether another field exists',
      check: {
        source: () => rawAggregate(RUN_COLLECTION, [{ $match: runFilter }, { $limit: 1 }]),
        filter: MongoExistsExpr.exists('email'),
      },
      rows: [{ _id: 1, email: 'ada@example.com' }],
    },
  ])(
    'says a re-run may run over the documents it changed for an update $nearMiss',
    async ({ check, rows }) => {
      const harness = makeHarness();
      harness.driver.failUpdateManyWith(badValue);
      harness.driver.queueResponse(rows);
      harness.driver.queueResponse(rows);

      const result = await execute(harness, [
        dataTransform('backfill-status', { check, run: () => makeRunPlan() }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toBe(otherWhy(mayRunOverChanged, skipped));
    },
  );
});

describe('a check that compares in a way the evaluator does not support', () => {
  const refused = MongoFieldFilter.of('at', '$gt', new MinKey() as never);
  const fillAt = dataTransform('fill at', {
    check: { source: () => rawAggregate('posts', []), filter: refused },
    run: () => rawUpdateMany('posts', {}, { $set: { at: 1 } }),
  });
  const withIndexCheck = (filter: MongoFilterExpr) =>
    encodeBsonValues({
      ...createIndex('posts', [{ field: 'at', direction: 1 }]),
      precheck: [
        {
          description: 'no such index',
          source: new ListIndexesCommand('posts'),
          filter,
          expect: 'notExists' as const,
        },
      ],
      postcheck: [],
    });
  const harnessWithIndex = () => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: 'other', key: { b: 1 } }];
    return harness;
  };

  it('names the operation, and says to let MongoDB compare in the query of the check', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 1, at: null }]);

    await expect(execute(harness, [fillAt])).rejects.toMatchObject({
      code: 'MIGRATION.OPERATION_UNSUPPORTED',
      message: expect.stringMatching(
        /^A check of operation "data_transform\.fill at" cannot be evaluated\. Unsupported filter operator in migration check: \$gt with/,
      ),
      fix: expect.stringContaining("in the $match of the check's query"),
      nextActions: [
        { kind: 'edit-file' },
        { kind: 'run-command' },
        { kind: 'user-choice' },
        { kind: 'open-url' },
      ],
      meta: { operator: expect.stringMatching(/^\$gt with/) },
    });
  });

  it('says which comparisons a check on a list of indexes can make', async () => {
    const run = execute(harnessWithIndex(), [withIndexCheck(refused)]);

    await expect(run).rejects.toMatchObject({
      fix: expect.not.stringContaining('$match'),
      nextActions: [
        { kind: 'edit-file', label: expect.stringContaining('$exists, $eq, $ne or $in') },
        { kind: 'run-command' },
        { kind: 'user-choice' },
        { kind: 'open-url' },
      ],
    });
  });

  it.each([
    MongoExistsExpr.exists('at'),
    MongoFieldFilter.of('at', '$eq', 1),
    new MongoNotExpr(MongoFieldFilter.of('at', '$ne', 1)),
    MongoFieldFilter.of('at', '$in', [1, 2]),
    ...(['$gt', '$gte', '$lt', '$lte'] as const).flatMap((op) =>
      [1, 'a', true, new Date(0), new ObjectId(), new Timestamp({ t: 1, i: 1 }), new Binary()].map(
        (value) => MongoFieldFilter.of('at', op, value as never),
      ),
    ),
  ])('makes the comparison it advises there: %j', async (filter) => {
    const result = await execute(harnessWithIndex(), [withIndexCheck(filter)]);

    expect(result.ok).toBe(true);
  });

  it('names no migration.ts for a migration that an extension ships', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 1, at: null }]);
    const run = executeFromMigrationDirectory(harness, [fillAt], {
      dirName: '20261201T0000_audit',
      spaceId: 'audit',
    });

    await expect(run).rejects.toMatchObject({
      message: expect.stringContaining('data_transform.fill at'),
      fix: expect.stringMatching(/^(?!.*migration\.ts).*a migration that goes around this one/),
      nextActions: [
        {
          label: expect.stringMatching(
            /^This migration belongs to an extension, so leave its files as they are, and ask the author/,
          ),
        },
        {
          label:
            'Once the extension has a release that goes around this migration, install that release',
        },
        {
          label:
            'Once a release that goes around this migration is installed, run contract emit, with the --config of this command if it had one, which writes its new migration into your project',
        },
        { label: expect.stringMatching(/^Once the new migration .* run the command again/) },
      ],
    });
  });
});
