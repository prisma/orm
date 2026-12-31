import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import {
  createCollection,
  dataTransform,
  dropCollection,
  rawAggregate,
  removeStoredValue,
  renameCollection,
  renameField,
  renameStoredKey,
  setValidation,
} from '../src/core/migrations/migration-factories';
import {
  executeFromMigrationDirectory,
  type Harness,
  makeHarness,
  makeRunPlan,
  type Row,
} from './mongo-runner-harness';

const EARLIER_STOP = 'If a db migrate ever stopped part way on this database';
const NO_EARLIER_STOP =
  'If no db migrate ever stopped part way on this database, or that stop is corrected as the upgrade instructions say: ';
const RERUN = 'operations that already ran are skipped';

interface Refused {
  readonly check: string;
  readonly operation: AnyMongoMigrationOperation;
  readonly collections?: readonly string[];
  readonly responses?: readonly Row[][];
  /** What the steps for the application's own migration say, in their order. */
  readonly steps: readonly RegExp[];
  /** How many of them an extension's migration has, too. */
  readonly ofExtension: number;
}

const REFUSED: readonly Refused[] = [
  {
    check: 'documents that already hold the new field',
    operation: renameField('posts', 'title', 'headline', { filter: { type: 'bug' } }),
    responses: [[{ _id: 1 }], [{ _id: 2 }]],
    steps: [
      /^find the documents that hold both title and headline with db\.getCollection\("posts"\)\.find\(.*\) in mongosh, move or remove one of the two values in each, and run the command again$/,
    ],
    ofExtension: 1,
  },
  {
    check: 'objects that already hold the new key',
    operation: renameStoredKey({
      collection: 'orders',
      field: 'lines',
      path: '$[*].sku',
      to: 'code',
    }),
    responses: [[{ _id: 1 }], [{ _id: 2 }]],
    steps: [
      /^find the objects that hold both key "sku" and key "code" with .* in mongosh, remove one of the two keys from each, and run the command again$/,
    ],
    ofExtension: 1,
  },
  {
    check: 'a rename to a name that is taken',
    operation: renameCollection('events', 'occasions'),
    collections: ['events', 'occasions'],
    steps: [
      /^first stop the application's writes to events and occasions, and keep them stopped until the run has finished and the two are compared\. Then look at occasions\. If it holds the documents that were in events, copy what you need of events into it$/,
      /^only once the application's writes to events and occasions are stopped: if occasions holds .* rename events to an unused name\. If occasions does not hold them, rename occasions to an unused name\. Don't run db update before /,
      /^only once events or occasions has an unused name and the writes are still stopped: run the command again$/,
      /^if an earlier op .*occasions holds no documents, and no database has finished the migration, change its migration\.ts: put renameCollection.* before every other operation$/,
      /^after you moved the rename in migration\.ts, run the file/,
      /^once the file with the moved rename has run, drop occasions only if it holds no documents, and run the command again$/,
      /^if occasions is a temporary name that a refused rename suggested, the contract source still has it, and no database has finished this migration or a later one, you can instead give the model .* another temporary name in the contract source, .*, but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop$/,
      /^after you gave the collection another temporary name, run contract emit, with the --config of this command if it had one$/,
      /^once the contract with the other temporary name is emitted, and if no database has finished this migration or a later one, plan a new migration in its place, but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop$/,
    ],
    ofExtension: 3,
  },
  {
    check: 'a collection with other options',
    operation: createCollection('orders'),
    collections: ['orders'],
    steps: [
      /^if orders holds nothing you need, drop it, and run the command again$/,
      /^if orders holds documents you need, give it the options the createCollection .*, and run the command again, which then skips the creation$/,
    ],
    ofExtension: 2,
  },
  {
    check: 'a required enum value that documents still hold',
    operation: removeStoredValue({
      collection: 'users',
      field: 'status',
      value: 'archived',
      required: true,
    }),
    responses: [[{ _id: 1 }], [{ _id: 2 }], [{ documents: 2, documentId: 5 }]],
    steps: [
      /^find the documents with .* in mongosh, change them to another value, and run the command again$/,
      /^if no database has finished this migration or a later one, you can instead keep the value under a new name: add a new member to the enum in the contract source, but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop$/,
      /^after you added the new member to the enum, run contract emit, with the --config/,
      /^once the contract with the new member is emitted, and if no database has finished this migration or a later one, plan a new migration in its place that renames the enum value to the new member instead of removing it, but only after a look at what the stopped one has already changed in every database where it stopped, which can rule this out, above all if that one has renamed documents into a collection that the new migration would drop$/,
    ],
    ofExtension: 1,
  },
  {
    check: 'documents that do not fit the new validator',
    operation: setValidation(
      'users',
      { bsonType: 'object', required: ['plan'] },
      { checkDocuments: true },
    ),
    collections: ['users'],
    responses: [[{ _id: 1 }], [{ documents: 1, documentId: 5 }]],
    steps: [
      /^find the documents with .* in mongosh, and change each to fit the new validator with an update\. Then run the command again$/,
      /^if no database has finished the migration, you can instead change its migration\.ts: change the documents with a dataTransform before this op, or set checkDocuments to false on this op, which leaves the documents that do not fit as they are, and MongoDB can then refuse updates to them$/,
      /^after you added the dataTransform or set checkDocuments in migration\.ts, run the file/,
      /^once the file with the dataTransform or the changed checkDocuments has run, run the command again$/,
    ],
    ofExtension: 1,
  },
  {
    check: 'any other check of a schema change',
    operation: renameCollection('missing', 'renamed'),
    steps: [
      /^change the database so that this holds: collection missing exists\. Then run the command again/,
      /^if the migration is wrong and no database has finished it, correct its migration\.ts$/,
      /^after you corrected the migration\.ts of a migration that no database has finished, run the file/,
      /^once the corrected migration\.ts has run, run the command again$/,
    ],
    ofExtension: 1,
  },
  {
    check: 'any other check of a data change',
    operation: {
      ...dataTransform('fill status', { run: () => makeRunPlan() }),
      precheck: renameField('posts', 'title', 'headline').precheck,
    } as AnyMongoMigrationOperation,
    responses: [[{ _id: 2 }]],
    steps: [
      /^change the database so that this holds: .+\. Then run the command again/,
      /^if the migration is wrong and no database has finished it, /,
      /^after you corrected the migration\.ts of a migration that no database has finished, run the file/,
      /^once the corrected migration\.ts has run, run the command again$/,
    ],
    ofExtension: 1,
  },
];

async function stopAt(
  { operation, collections = [], responses = [] }: Refused,
  options: { readonly spaceId?: string; readonly before?: AnyMongoMigrationOperation } = {},
) {
  const harness: Harness = makeHarness();
  harness.inspectionExecutor.collections = collections.map((name) => ({ name }));
  const { before, spaceId } = options;
  for (const rows of [...(before === undefined ? [] : [[]]), ...responses]) {
    harness.driver.queueResponse(rows);
  }
  const result = await executeFromMigrationDirectory(
    harness,
    [...(before === undefined ? [] : [before]), operation],
    { dirName: '20261201T0000_change', ...(spaceId === undefined ? {} : { spaceId }) },
  );
  const failure = result.assertNotOk();
  expect(failure.code).toBe('MIGRATION.PRECHECK_FAILED');
  return {
    why: failure.why ?? '',
    commands: (failure.nextActions ?? []).flatMap(({ command }) => command ?? []),
    labels: (failure.nextActions ?? []).map(({ label }) => label),
  };
}

describe('MongoMigrationRunner, the steps after a failed check on a database without a signature', () => {
  it.each(REFUSED)('give the remedy at $check, and the why only the cause', async (refused) => {
    const { why, labels, commands } = await stopAt(refused);
    for (const command of commands) {
      expect(command).toBe('node <migration folder>/migration.ts');
    }
    const [first, signing, ...rest] = labels;
    const remedy = rest.slice(0, -2);

    expect(first?.startsWith(EARLIER_STOP)).toBe(true);
    expect(signing).toContain('adopt it with db sign, with the same --db and --config');
    expect(remedy).toHaveLength(refused.steps.length);
    for (const [index, label] of remedy.entries()) {
      expect(label.startsWith(NO_EARLIER_STOP)).toBe(true);
      expect(label.slice(NO_EARLIER_STOP.length)).toMatch(refused.steps[index] ?? /never/);
    }
    expect(why).not.toMatch(/run the command again|drop it|in mongosh, and|you can instead/);
    expect(remedy.join('\n')).not.toMatch(/`prisma|\bnode\b|\{bin\} contract emit/);
  });

  it.each(REFUSED)(
    'name a look at every database where the migration stopped wherever a step at $check plans it again or prepares for it',
    async (refused) => {
      const { labels } = await stopAt(refused);

      for (const label of labels) {
        if (/in the contract source|new migration in its place/.test(label)) {
          expect(label).toContain('has already changed in every database where it stopped');
        }
      }
    },
  );

  it.each(REFUSED)('name no migration.ts to change at $check in an extension', async (refused) => {
    const { labels } = await stopAt(refused, { spaceId: 'audit' });

    expect(labels.slice(2)).toHaveLength(refused.ofExtension);
    expect(labels.join('\n')).not.toMatch(
      /its migration\.ts|delete the migration|new migration in its place/,
    );
  });

  it.each(REFUSED)(
    'say at $check that the operations without a check have to be safe to repeat, once one has run',
    async (refused) => {
      const copy = dataTransform('copy', {
        run: () => rawAggregate('a', [{ $match: { b: 1 } }, { $merge: { into: 'c' } }]),
      });

      const { labels } = await stopAt(refused, { before: copy });
      const remedy = labels.slice(0, refused.steps.length);

      expect(remedy).toHaveLength(refused.steps.length);
      for (const label of remedy) {
        expect(label).toMatch(
          /^Only if the ops without a check that this migration has already run, .* can run again without harm: /,
        );
      }
      expect(labels.join('\n')).not.toContain('db sign');
    },
  );

  it('give each way past a create whose ops.json has no after-check, and db sign only while nothing has changed', async () => {
    const refused: Refused = {
      check: '',
      operation: { ...createCollection('orders'), postcheck: [] },
      collections: ['orders'],
      steps: [],
      ofExtension: 0,
    };

    const { why, labels } = await stopAt(refused);

    expect(labels.slice(2, -2).map((label) => label.slice(NO_EARLIER_STOP.length))).toEqual([
      expect.stringMatching(
        /^if no other database has finished this migration, run its migration\.ts as it is, which writes ops\.json again with the after-check/,
      ),
      expect.stringMatching(
        /^once ops\.json has the after-check, run the command again: the creation is then skipped if orders has/,
      ),
      'drop orders only if it holds nothing you need, even when an earlier run of this command created it, and run the command that stopped again, as you ran it',
      expect.stringMatching(
        /^if orders holds documents you need, stop the application's writes to it until every step is done, and move it aside: .* give it --to 20261201T0000_change, with the same --db and --config as this command$/,
      ),
      'if orders holds documents you need, follow "Moving a MongoDB collection aside"',
      expect.stringMatching(
        /^leave the migration as it is, .* give orders the options .*, and then each op after this creation that has not run yet: an earlier run may have finished some of them\. Check that .*, and only then run db sign 20261201T0000_change, with the same --db and --config as this command, and with --no-advance-ref unless this is your development database$/,
      ),
    ]);
    expect(why).toContain('those documents are only in orders');
    const changed = await stopAt(refused, {
      before: dataTransform('fill', { run: () => makeRunPlan() }),
    });
    expect(changed.labels.join('\n')).not.toContain('db sign');
    expect(changed.why).not.toContain('db sign checks');
  });

  it('say what the database has and what the migration creates, also where the steps are not shown', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [
      { name: 'orders', options: { capped: true, size: 4096 } },
    ];
    const validator = { $jsonSchema: { bsonType: 'object' } };

    const result = await executeFromMigrationDirectory(
      harness,
      [createCollection('orders', { validator, validationLevel: 'strict' })],
      { dirName: '20261201T0000_change', spaceId: 'audit' },
    );

    expect(result.assertNotOk().why).toContain(
      'The database has collection orders with the options {"capped":true,"size":4096}, and this migration creates it with the options {"validator":{"$jsonSchema":{"bsonType":"object"}},"validationLevel":"strict"}.',
    );
  });

  it('say how to go on from a field name that no validator accepts', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [{ name: 'users' }];
    const refused: Refused = {
      check: '',
      operation: setValidation(
        'users',
        { bsonType: 'object', properties: {}, additionalProperties: false },
        { checkDocuments: true },
      ),
      collections: ['users'],
      responses: [
        [{ _id: 1 }],
        [{ documents: 1, documentId: 5 }],
        [{ fields: [['a.b', 'int', 1]] }],
      ],
      steps: [],
      ofExtension: 0,
    };

    const { labels } = await stopAt(refused);
    const { labels: ofExtension } = await stopAt(refused, { spaceId: 'audit' });

    expect(labels.slice(2, -2).map((label) => label.slice(NO_EARLIER_STOP.length))).toEqual([
      expect.stringMatching(
        /^if no database has finished this migration or a later one, give "a\.b" in collection users a name without "\.".* but only after a look at what the stopped one has already changed/,
      ),
      expect.stringMatching(
        /^after you gave "a\.b" another name in the contract source, run contract emit, with the --config/,
      ),
      expect.stringMatching(
        /^once the contract with the other field name is emitted, and if no database has finished this migration or a later one, plan a new migration in its place, but only after a look at/,
      ),
      expect.stringMatching(
        /^if no database .* you can instead keep the name of "a\.b": set checkDocuments to false .* can then refuse updates to them$/,
      ),
      expect.stringMatching(
        /^after you set checkDocuments to false in migration\.ts, run the file/,
      ),
      expect.stringMatching(
        /^once the file with the changed checkDocuments has run, run the command again$/,
      ),
    ]);
    expect(ofExtension.slice(2).join()).toMatch(
      /ask the author of the extension for a release that stores "a\.b" in collection users/,
    );
  });

  it('say what the next run skips', async () => {
    const [refused] = REFUSED;
    if (refused === undefined) throw new Error('no refusal');

    expect((await stopAt(refused)).why).toContain(RERUN);
  });
});

describe('MongoMigrationRunner, on a database with a signature and one pending migration', () => {
  const stopOf = async (
    operations: readonly AnyMongoMigrationOperation[],
    collections: readonly string[],
    spaceId?: string,
  ) => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = collections.map((name) => ({ name }));
    const result = await executeFromMigrationDirectory(harness, operations, {
      dirName: '20261201T0000_change',
      ...(spaceId === undefined ? {} : { spaceId }),
    });
    return result.assertNotOk();
  };
  const rename = renameCollection('memos', 'notes');

  it.each([
    [
      'a drop of a collection that may hold renamed documents',
      [dropCollection('notes'), rename],
      ['notes'],
      /^Nothing was dropped in this contract space: /,
    ],
    [
      'a drop when both collections are missing',
      [dropCollection('notes'), rename],
      ['other'],
      /are both missing/,
    ],
    ['a rename to a name that is taken', [rename], ['memos', 'notes'], /already exists/],
  ])(
    'gives the steps at %s, and no step in the why',
    async (_name, operations, collections, message) => {
      for (const spaceId of [undefined, 'audit']) {
        const {
          message: summary,
          why,
          nextActions,
        } = await stopOf(operations, collections, spaceId);

        expect(summary).toMatch(message);
        expect(nextActions?.length).toBeGreaterThan(0);
        expect(nextActions?.map(({ label }) => label).join()).toContain('run the command again');
        expect(why).not.toMatch(/run the command again|unused name, and|you can instead|follow "/);
      }
    },
  );

  it('gives the steps when another run has moved the database since the plan', async () => {
    const harness = makeHarness({ signed: true });
    const ops = harness.deps.prismaCollectionOps;
    Object.assign(ops, {
      readSignature: async () => ({
        storageHash: 'elsewhere',
        profileHash: 'dest',
        updatedAt: new Date(0),
        invariants: [],
      }),
    });

    const failure = (
      await executeFromMigrationDirectory(harness, [rename], { dirName: '20261201T0000_change' })
    ).assertNotOk();

    expect(failure.code).toBe('MIGRATION.SIGNATURE_ORIGIN_MISMATCH');
    expect(failure.nextActions?.map(({ label }) => label)).toEqual([
      expect.stringMatching(/^If another command is still running .*run the command again/),
    ]);
  });
});
