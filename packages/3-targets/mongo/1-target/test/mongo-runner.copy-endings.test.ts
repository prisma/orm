import { DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import { AggregateCommand, MongoMergeStage } from '@internal/mongo-query-ast/execution';
import { structuredError } from '@internal/utils/structured-error';
import { MongoServerError, MongoWriteConcernError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createIndex,
  dataTransform,
  deleteDocuments,
  dropCollection,
  rawAggregate,
} from '../src/core/migrations/migration-factories';
import {
  type Harness,
  makeContract,
  makeHarness,
  makePlan,
  makeRunPlan,
  NOOP_SIGNATURE_OPS,
  PLAN_META,
  synthEdges,
} from './mongo-runner-harness';

type Operations = Parameters<typeof makePlan>[0];
type Execute = Harness['runner']['execute'];
type Options = Partial<Parameters<Execute>[0]>;

const FILTER = { at: { $exists: true } };
const FOUND = [{ _id: 1 }];
const LOST = new Error('connection 3 to 127.0.0.1:27017 closed');
const NOT_REPLICATED = new MongoWriteConcernError({
  ok: 1,
  writeConcernError: { code: 64, codeName: 'WriteConcernFailed', errmsg: 'timed out' },
});
const refused = (code: number, codeName: string, more: Record<string, unknown> = {}) =>
  new MongoServerError({ ok: 0, code, codeName, errmsg: codeName, ...more });
const DUPLICATE_KEY = refused(11000, 'DuplicateKey', { keyValue: { code: 1 } });
const OWN_CODE = structuredError('DRIVER.CONNECTION_FAILED', 'The connection was lost', {
  why: 'The server closed it.',
  fix: 'Run the command again.',
  nextActions: [{ kind: 'user-choice', label: 'Run the command again' }],
});

const move = dataTransform('move', {
  run: () =>
    rawAggregate('measurements', [
      { $unionWith: { coll: 'events', pipeline: [{ $match: FILTER }] } },
      { $out: 'measurements' },
    ]),
});
const moved = deleteDocuments({ collection: 'events', filter: FILTER });
const out = dataTransform('written $out', {
  run: () => rawAggregate('events', [{ $match: FILTER }, { $out: 'copies' }]),
});
const mergePlan = () => rawAggregate('events', [{ $merge: { into: 'copies', on: 'email' } }]);
const merge = dataTransform('written $merge', { run: mergePlan });
const mergeIntoSource = dataTransform('$merge into its own source', {
  run: () =>
    rawAggregate('items', [
      { $match: {} },
      { $set: { n: { $add: ['$n', 1] } } },
      { $merge: { into: 'items' } },
    ]),
});
const outReadingTarget = dataTransform('$out that reads its target', {
  run: () => rawAggregate('events', [{ $unionWith: { coll: 'copies' } }, { $out: 'copies' }]),
});
const checked = dataTransform('checked $merge', {
  check: { source: () => rawAggregate('events', [{ $match: FILTER }, { $limit: 1 }]) },
  run: mergePlan,
});
const builtMerge = dataTransform('built $merge', {
  run: () => ({
    collection: 'events',
    command: new AggregateCommand('events', [new MongoMergeStage({ into: 'copies' })]),
    meta: PLAN_META,
  }),
});
const update = dataTransform('update', { run: () => makeRunPlan() });
const index = createIndex('users', [{ field: 'code', direction: 1 }], { unique: true });

interface Way {
  readonly way: string;
  readonly operations: Operations;
  readonly harness?: Parameters<typeof makeHarness>[0];
  readonly arrange?: (harness: Harness) => void;
  readonly options?: Options;
  /** The code of the error, when it is not `MIGRATION.EXECUTION_FAILED`. */
  readonly code?: string;
}

const answering =
  (...responses: readonly Record<string, unknown>[][]) =>
  ({ driver }: Harness) => {
    for (const rows of responses) driver.queueResponse(rows);
  };
const copyThrows = (error: unknown) => (harness: Harness) =>
  harness.driver.failCopiesWith(error, harness.adapter);
const updateThrows = (error: unknown) => (harness: Harness) =>
  harness.driver.failUpdateManyWith(error);
const UNKNOWN = 'MIGRATION.COPY_OUTCOME_UNKNOWN';

const whileCopying: readonly Way[] = [
  { way: 'move', operations: [move, moved] },
  { way: 'written $out', operations: [out] },
  { way: 'written $merge', operations: [merge] },
  { way: 'built $merge', operations: [builtMerge] },
  { way: '$merge into its own source', operations: [mergeIntoSource] },
  { way: '$out that reads its target', operations: [outReadingTarget] },
].flatMap(({ way, operations }) => [
  { way: `${way}: lost connection`, operations, arrange: copyThrows(LOST), code: UNKNOWN },
  { way: `${way}: write concern`, operations, arrange: copyThrows(NOT_REPLICATED), code: UNKNOWN },
  ...[
    [6, 'HostUnreachable'],
    [89, 'NetworkTimeout'],
    [189, 'PrimarySteppedDown'],
    [11602, 'InterruptedDueToReplStateChange'],
  ].map(([code, name]) => ({
    way: `${way}: MongoDB answers ${name}`,
    operations,
    arrange: copyThrows(refused(Number(code), String(name))),
    code: UNKNOWN,
  })),
  {
    way: `${way}: an error with a code of its own`,
    operations,
    arrange: copyThrows(OWN_CODE),
    code: OWN_CODE.code,
  },
]);

const afterPart: readonly Way[] = [
  {
    way: '$merge refused midway',
    operations: [merge],
    arrange: copyThrows(refused(2, 'BadValue')),
  },
  {
    way: '$merge refused midway by the validator',
    operations: [merge],
    arrange: copyThrows(refused(121, 'DocumentValidationFailure')),
  },
  {
    way: 'built $merge refused midway by the validator',
    operations: [builtMerge],
    arrange: copyThrows(refused(121, 'DocumentValidationFailure')),
  },
];

const afterCopy: readonly Way[] = [
  {
    way: 'its check loses the connection',
    operations: [checked],
    arrange: (harness) => {
      answering(FOUND, FOUND)(harness);
      harness.driver.failAggregateWith(LOST, 3);
    },
  },
  {
    way: 'its check still finds documents',
    operations: [checked],
    arrange: answering(FOUND, FOUND, [], FOUND, [{ documents: 2, documentId: 1 }]),
    code: 'MIGRATION.POSTCHECK_FAILED',
  },
  {
    way: 'its check fails without documents to name',
    operations: [checked],
    arrange: answering(FOUND, FOUND, [], FOUND),
    code: 'MIGRATION.POSTCHECK_FAILED',
  },
];

/** An operation after the copy stops the run. */
const later: readonly Way[] = [
  { way: 'move', copies: [move], rest: [moved] },
  { way: 'written $out', copies: [out], rest: [] },
  { way: 'built $merge', copies: [builtMerge], rest: [] },
].flatMap(({ way, copies, rest }) => {
  const then = (...operations: Operations): Operations => [...copies, ...operations, ...rest];
  return [
    {
      way: `${way}: update refused`,
      operations: then(update),
      arrange: updateThrows(refused(2, 'BadValue')),
    },
    {
      way: `${way}: update meets a value it cannot convert`,
      operations: then(update),
      arrange: updateThrows(refused(241, 'ConversionFailure')),
    },
    {
      way: `${way}: update loses the connection`,
      operations: then(update),
      arrange: updateThrows(LOST),
    },
    {
      way: `${way}: update throws an error with a code of its own`,
      operations: then(update),
      arrange: updateThrows(OWN_CODE),
      code: OWN_CODE.code,
    },
    {
      way: `${way}: index cannot be built`,
      operations: then(index),
      harness: { ddlError: DUPLICATE_KEY },
    },
    {
      way: `${way}: index loses the connection`,
      operations: then(index),
      harness: { ddlError: LOST },
    },
    {
      way: `${way}: bypass refused`,
      operations: then(
        dataTransform('bypassing', {
          run: () =>
            rawAggregate('a', [{ $match: {} }, { $merge: { into: 'b' } }], {
              bypassDocumentValidation: true,
            }),
        }),
      ),
      arrange: (harness: Harness) =>
        harness.driver.failAggregateWith(refused(13, 'Unauthorized'), way === 'move' ? 3 : 1),
    },
    {
      way: `${way}: the display breaks`,
      operations: then(),
      options: {
        callbacks: {
          onOperationComplete: () => {
            throw new Error('the display broke');
          },
        },
      },
    },
  ];
});

const emptying: readonly Way[] = [
  {
    way: 'delete refused',
    operations: [move, moved],
    arrange: (harness) => {
      answering([], [], [], FOUND, [])(harness);
      updateThrows(refused(2, 'BadValue'))(harness);
    },
  },
  {
    way: 'delete loses the connection',
    operations: [move, moved],
    arrange: (harness) => {
      answering([], [], [], FOUND, [])(harness);
      updateThrows(LOST)(harness);
    },
  },
  {
    way: 'delete leaves documents',
    operations: [move, moved],
    arrange: answering([], [], [], FOUND, [], FOUND, [{ documents: 1, documentId: 1 }]),
    code: 'MIGRATION.POSTCHECK_FAILED',
  },
  {
    way: 'drop loses the connection',
    operations: [
      dataTransform('move all', {
        run: () =>
          rawAggregate('measurements', [{ $unionWith: 'events' }, { $out: 'measurements' }]),
      }),
      dropCollection('events'),
    ],
    harness: { ddlError: LOST },
    arrange: ({ inspectionExecutor }) => {
      inspectionExecutor.collections = [{ name: 'events' }];
    },
  },
];

const signature = {
  storageHash: 'origin',
  profileHash: 'origin',
  updatedAt: new Date(0),
  invariants: [],
};
const afterwards: readonly Way[] = [
  {
    way: 'the signature changed',
    operations: [out],
    harness: {
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        readSignature: async () => signature,
        updateSignature: async () => false,
      },
    },
    code: 'MIGRATION.CONCURRENT_CHANGE',
  },
  {
    way: 'the signature cannot be written',
    operations: [out],
    harness: {
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        readSignature: async () => signature,
        updateSignature: async () => {
          throw LOST;
        },
      },
    },
  },
  {
    way: 'the ledger cannot be written',
    operations: [out],
    harness: {
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        writeLedgerEntries: async () => {
          throw LOST;
        },
      },
    },
  },
];

/** How the run ended: the failure that it returned, or the error that it threw. */
async function endingOf({ operations, harness: options, arrange, options: execution }: Way) {
  const harness = makeHarness(options);
  arrange?.(harness);
  const plan = makePlan(operations);
  const ended = await harness.runner
    .execute({
      plan,
      migrationEdges: synthEdges(plan).map((edge) => ({
        ...edge,
        dirName: '20261201T0000_change',
      })),
      destinationContract: makeContract('dest'),
      policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
      frameworkComponents: [],
      ...execution,
    })
    .then(
      (result) => result.assertNotOk(),
      (error: unknown) => error,
    );
  const read = (key: string): unknown => Reflect.get(Object(ended), key);
  return {
    code: read('code'),
    message: String(read('message')),
    why: String(read('why')),
    advice: JSON.stringify([read('fix'), read('nextActions')]),
    databaseUnchanged: Reflect.get(Object(read('meta')), 'databaseUnchanged'),
  };
}

const RUN_AGAIN =
  /\b(re-?run|run (it|them|the command|the migration|the apply|db migrate|db update)\b)/i;
const WHERE_THE_STEPS_ARE =
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.';

describe('MongoMigrationRunner, every way to stop when a new run would repeat a copy', () => {
  it.each([...whileCopying, ...afterPart, ...afterCopy, ...later, ...emptying, ...afterwards])(
    'leads to the steps and does not say to run again: $way',
    async (way) => {
      const { code, message, why, advice, databaseUnchanged } = await endingOf(way);

      expect({ code, databaseUnchanged }).toEqual({
        code: way.code ?? 'MIGRATION.EXECUTION_FAILED',
        databaseUnchanged: false,
      });
      expect(why).toMatch(
        new RegExp(
          `${WHERE_THE_STEPS_ARE} The operations that ran before the failure stay applied\\.$`,
        ),
      );
      if (code !== OWN_CODE.code) {
        expect(
          message.endsWith(
            `Another run now ${way.operations.includes(out) ? 'replaces everything in collection copies, also documents written there since' : 'can write documents twice'}. ${WHERE_THE_STEPS_ARE}`,
          ),
        ).toBe(true);
      }
      expect(`${message} ${why} ${advice}`).not.toMatch(RUN_AGAIN);
    },
  );

  it.each([
    {
      way: 'a copy that MongoDB refuses before it writes',
      operations: [out],
      arrange: copyThrows(refused(2, 'BadValue')),
    },
    {
      way: 'a check before the copy',
      operations: [checked],
      arrange: (harness: Harness) => harness.driver.failAggregateWith(LOST),
    },
    {
      way: 'a finished move whose copied documents are removed from the source',
      operations: [move, moved, update],
      arrange: updateThrows(refused(2, 'BadValue')),
    },
    {
      way: 'a finished copy with a check',
      operations: [checked, update],
      arrange: (harness: Harness) => {
        answering(FOUND, FOUND)(harness);
        updateThrows(refused(2, 'BadValue'))(harness);
      },
    },
    {
      way: 'the $merge move that the planner prints',
      operations: [
        dataTransform('planned', {
          run: () => rawAggregate('events', [{ $match: FILTER }, { $merge: { into: 'copies' } }]),
        }),
        update,
      ],
      arrange: updateThrows(refused(2, 'BadValue')),
    },
  ])('does not lead to the steps when a new run repeats no copy: $way', async (way) => {
    const { code, message, why } = await endingOf(way);

    expect(code).toBe('MIGRATION.EXECUTION_FAILED');
    expect(`${message} ${why}`).not.toContain('COPY_OUTCOME_UNKNOWN');
  });

  it('does not lead to the steps once the signature is written, because the next run starts after the migration', async () => {
    const { code, message, why } = await endingOf({
      way: '',
      operations: [out],
      harness: {
        prismaCollectionOps: { ...NOOP_SIGNATURE_OPS, recordDatabasePolicies: async () => false },
      },
      options: { databasePolicies: DEFAULT_DATABASE_POLICIES },
    });

    expect(code).toBe('MIGRATION.CONCURRENT_CHANGE');
    expect(`${message} ${why}`).not.toContain('COPY_OUTCOME_UNKNOWN');
  });

  it.each([
    { kind: 'a lost connection', error: LOST },
    { kind: 'an answer that shows no outcome', error: refused(6, 'HostUnreachable') },
  ])(
    'says that the $merge move that the planner prints can run again after $kind',
    async ({ error }) => {
      const planned = dataTransform('planned', {
        run: () => rawAggregate('events', [{ $match: FILTER }, { $merge: { into: 'copies' } }]),
      });

      const { code, message, databaseUnchanged } = await endingOf({
        way: '',
        operations: [planned, moved],
        arrange: copyThrows(error),
      });

      expect({ code, databaseUnchanged }).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        databaseUnchanged: false,
      });
      expect(message).toMatch(/^Operation data_transform.planned failed: /);
    },
  );
});
