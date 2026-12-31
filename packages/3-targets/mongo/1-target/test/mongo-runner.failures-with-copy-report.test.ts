import { MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  castField,
  collMod,
  createCollection,
  createIndex,
  dataTransform,
  deleteDocuments,
  rawAggregate,
  removeStoredValue,
  renameCollection,
  renameField,
  renameStoredKey,
} from '../src/core/migrations/migration-factories';
import {
  executeFromMigrationDirectory,
  type Harness,
  makeHarness,
  makeRunPlan,
  NOOP_SIGNATURE_OPS,
} from './mongo-runner-harness';

type Operation = Parameters<typeof executeFromMigrationDirectory>[1][number];

const DIRECTORY = { dirName: '20261201T0000_change' };
const FOUND = [{ _id: 1 }];
const COUNTED = [{ documents: 2, documentId: 1 }];
const refused = (code: number, codeName: string, more: Record<string, unknown> = {}) =>
  new MongoServerError({ ok: 0, code, codeName, errmsg: codeName, ...more });

const copy = dataTransform('copy', {
  run: () => rawAggregate('events', [{ $match: {} }, { $out: 'copies' }]),
});
const update = dataTransform('update', { run: () => makeRunPlan() });
const orders = createCollection('orders');
const signature = {
  storageHash: 'dest',
  profileHash: 'origin',
  updatedAt: new Date(0),
  invariants: [],
};

interface Case {
  readonly failure: string;
  readonly operation?: Operation;
  readonly harness?: Parameters<typeof makeHarness>[0];
  readonly arrange?: (harness: Harness) => void;
  readonly checks?: Parameters<typeof executeFromMigrationDirectory>[3];
  /** What the why says of the failure itself, before the report on the copy. */
  readonly explains: string | RegExp;
}

/** Queues the driver's answers: an empty one for the copy that every case runs first, then `responses`. */
const answering =
  (...responses: readonly Record<string, unknown>[][]) =>
  ({ driver }: Harness) => {
    for (const rows of [[], ...responses]) driver.queueResponse(rows);
  };
const collections =
  (...names: readonly string[]) =>
  ({ inspectionExecutor }: Harness) => {
    inspectionExecutor.collections = names.map((name) => ({ name }));
  };
const updateFails =
  (error: unknown, ...responses: readonly Record<string, unknown>[][]) =>
  (harness: Harness) => {
    answering(...responses)(harness);
    harness.driver.failUpdateManyWith(error);
  };

const cases: readonly Case[] = [
  {
    failure: 'a collection to create exists',
    operation: orders,
    arrange: collections('orders'),
    explains:
      "If orders holds nothing you need, drop it. Otherwise give collection orders the options the createCollection call of this migration's migration.ts sets, and no validator, since that call sets none. The next run then skips the creation.",
  },
  {
    failure: 'a collection to create exists, with checks off',
    operation: orders,
    arrange: collections('orders'),
    checks: { prechecks: true, postchecks: false, idempotencyChecks: false },
    explains:
      "Postchecks or idempotency checks are turned off, so the runner did not compare the options of collection orders with the options the createCollection call of this migration's migration.ts sets, and no validator, since that call sets none. If orders holds nothing you need, drop it. Otherwise give collection orders those options if it lacks them. A run with postchecks and idempotency checks on skips the creation once collection orders has them.",
  },
  {
    failure: 'a collection to create exists, and the create has no after-check',
    operation: { ...orders, postcheck: [] },
    arrange: collections('orders'),
    explains:
      /^This migration's ops\.json was written before .* run its migration\.ts with node, which only writes .* Drop orders only if it holds nothing you need, .* the steps are under "Moving a MongoDB collection aside" .* then run db sign /,
  },
  {
    failure: 'the new name of a collection exists',
    operation: renameCollection('orders', 'sales'),
    arrange: collections('orders', 'sales'),
    explains:
      'If sales holds nothing you need, drop it. If you need its documents, rename it to another name. If an earlier operation of the same migration created sales, as a createIndex on sales does, change its migration.ts: put renameCollection("orders", "sales") right after the drops of indexes on "orders", if there are any, and before every other operation; then run that migration.ts with node, which only writes its ops.json again and does not touch the database; then drop sales.',
  },
  {
    failure: 'the new name of a field is taken',
    operation: renameField('orders', 'sum', 'total'),
    arrange: answering(FOUND, FOUND),
    explains:
      'Renaming sum to total would overwrite their total. Find them with db.getCollection("orders").find({"$and":[{"sum":{"$exists":true}},{"total":{"$exists":true}}]}) in mongosh, and move or remove one of the two values in each.',
  },
  {
    failure: 'the new name of a key is taken',
    operation: renameStoredKey({
      collection: 'orders',
      field: 'address',
      path: '$.zip',
      to: 'postcode',
    }),
    arrange: answering(FOUND, FOUND),
    explains:
      /^Renaming key "zip" to "postcode" would overwrite their "postcode"\. Find them with .* and remove one of the two keys from each of those objects\.$/,
  },
  {
    failure: 'documents hold a removed value',
    operation: removeStoredValue({
      collection: 'orders',
      field: 'state',
      value: 'new',
      required: true,
    }),
    arrange: answering(FOUND, FOUND, COUNTED),
    explains:
      'One of them has _id 1. Find them all with db.getCollection("orders").find({"$expr":{"$eq":["$state",{"$literal":"new"}]}}) in mongosh. To keep them, add a new member to the enum and rename the enum value to it instead of removing it, or change those documents to another value first.',
  },
  {
    failure: 'documents do not fit a new validator',
    operation: collMod(
      'orders',
      { validator: { $jsonSchema: { bsonType: 'object', required: ['total'] } } },
      { checkDocuments: true },
    ),
    arrange: (harness) => {
      answering(FOUND, COUNTED)(harness);
      collections('orders')(harness);
    },
    explains:
      'This validator change makes "total" required. One of them has _id 1. Find them all with db.getCollection("orders").find({"$nor":[{"$jsonSchema":{"bsonType":"object","required":["total"]}}]}) in mongosh. Change them with a dataTransform in the migration\'s migration.ts, or with an update in mongosh. You can instead apply the validator over them: set checkDocuments to false on this operation in the migration\'s migration.ts; then run that migration.ts with node, which only writes its ops.json again and does not touch the database. This operation did not change the validator.',
  },
  {
    failure: 'an update is refused',
    operation: update,
    arrange: updateFails(refused(2, 'BadValue')),
    explains:
      "Documents the update changed before the error stay changed. They may no longer fit the collection's current validator, so updates to them can fail. When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents first. Fix what MongoDB names; when it comes from the update, change it in the migration's migration.ts; then run that migration.ts with node, which only writes its ops.json again and does not touch the database.",
  },
  {
    failure: 'an update meets a value that it cannot convert',
    operation: update,
    arrange: updateFails(refused(241, 'ConversionFailure')),
    explains:
      "MongoDB stopped the data transform's update: ConversionFailure. Documents it updated before that value stay updated. They may no longer fit the collection's current validator, so updates to them can fail. When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents first. Fix the update in the migration's migration.ts; then run that migration.ts with node, which only writes its ops.json again and does not touch the database.",
  },
  {
    failure: 'a cast meets a value that it cannot convert',
    operation: castField({ collection: 'orders', field: 'sum', from: ['string'], to: 'int' }),
    arrange: updateFails(refused(241, 'ConversionFailure'), FOUND),
    explains:
      'MongoDB\'s $convert met a value of field "sum" it cannot cast to int: ConversionFailure. Documents cast before that value stay cast. They may no longer fit the collection\'s current validator, so updates to them can fail.',
  },
  {
    failure: 'a rewrite collides in a unique index',
    operation: renameField('orders', 'sum', 'total'),
    arrange: updateFails(refused(11000, 'DuplicateKey'), FOUND, []),
    explains:
      'Documents the rewrite changed before the error stay changed. The rewrite would give two documents the same value under a unique index. Change or remove the documents that would collide.',
  },
  {
    failure: 'a delete is refused',
    operation: deleteDocuments({ collection: 'orders', filter: { old: true } }),
    arrange: updateFails(refused(2, 'BadValue'), FOUND),
    explains: 'Documents the delete removed before the error stay removed.',
  },
  {
    failure: 'a delete leaves documents',
    operation: deleteDocuments({ collection: 'orders', filter: { old: true } }),
    arrange: answering(FOUND, [], FOUND, COUNTED),
    explains:
      'One of them has _id 1. Find them all with db.getCollection("orders").find({"old":true}) in mongosh. The delete did not remove them: another client may have written them during the apply.',
  },
  {
    failure: 'a unique index cannot be built',
    operation: createIndex('orders', [{ field: 'code', direction: 1 }], { unique: true }),
    harness: { ddlError: refused(11000, 'DuplicateKey', { keyValue: { code: 1 } }) },
    explains:
      'A document without the field counts as holding null. Give each document its own value of the indexed fields, or remove the duplicates.',
  },
  {
    failure: 'the user may not skip validation',
    operation: dataTransform('bypassing', {
      run: () =>
        rawAggregate('a', [{ $match: {} }, { $merge: { into: 'b' } }], {
          bypassDocumentValidation: true,
        }),
    }),
    arrange: ({ driver }) => driver.failAggregateWith(refused(13, 'Unauthorized'), 1),
    explains:
      'Rewriting or copying documents to fit the new schema skips document validation, because the old validator rejects the new shape. MongoDB refused it with error 13 (Unauthorized). Grant the user the bypassDocumentValidation action on the database, for example with the dbAdmin or restore role.',
  },
  {
    failure: 'another process changed the signature and changed it back',
    harness: {
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        readSignature: async () => signature,
        updateSignature: async () => false,
      },
    },
    explains:
      'Another process changed the contract signature and changed it back while this run was writing it.',
  },
];

describe('MongoMigrationRunner, a failure after a copy that a new run would repeat', () => {
  it.each(cases)(
    'explains the failure, and says no word of a new run: $failure',
    async ({ operation, harness: options, arrange, checks, explains }) => {
      const harness = makeHarness(options);
      arrange?.(harness);

      const failed = await executeFromMigrationDirectory(
        harness,
        [copy, ...(operation === undefined ? [] : [operation])],
        DIRECTORY,
        checks,
      );

      const { why } = failed.assertNotOk();
      const [explanation, report] = why?.split(' Operation data_transform.copy finished') ?? [];
      if (typeof explains === 'string') expect(explanation).toBe(explains);
      else expect(explanation).toMatch(explains);
      expect(report).toBeDefined();
    },
  );
});
