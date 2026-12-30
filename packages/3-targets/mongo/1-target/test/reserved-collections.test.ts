import { coreHash } from '@internal/contract/types';
import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import {
  APP_SPACE_ID,
  type MigrationPlan,
  type MigrationRunnerPerSpaceOptions,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import {
  buildMongoNamespace,
  MongoCollection,
  type MongoContract,
  MongoStorage,
} from '@internal/mongo-contract';
import { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';
import { reservedCollectionUses } from '../src/core/migrations/reserved-collections';
import { unreadCollectionWhy } from '../src/core/prisma-collections';
import { contract, renameModel, schemaCollection } from './mongo-statement-fixtures';

const RESERVED =
  'Collection names that begin with "prisma_" are Prisma\'s, so that a later release can add a collection of its own. This command has changed none of the project\'s collections.';

function contractWith(collection: string): MongoContract {
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'test-profile',
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    roots: {},
    domain: { namespaces: {} },
    storage: new MongoStorage({
      storageHash: coreHash('test-storage'),
      namespaces: {
        unbound: buildMongoNamespace({
          id: 'unbound',
          entries: { collection: { [collection]: new MongoCollection({}) } },
        }),
      },
    }),
  } as unknown as MongoContract;
}

function plan(collection: string, spaceId: string, fromContract: MongoContract | null = null) {
  return new MongoMigrationPlanner().plan({
    spaceId,
    contract: contractWith(collection),
    schema: new MongoSchemaIR([], { fromDatabase: true }),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract,
    origin: null,
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
}

describe("collections of Prisma's names in a contract", () => {
  it.each([['prisma_signatures'], ['prisma_config'], ['prisma_ledger'], ['_prisma_migrations']])(
    'the planner refuses %s in the application space',
    (collection) => {
      expect(plan(collection, 'app')).toEqual({
        kind: 'failure',
        conflicts: [
          expect.objectContaining({
            kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
            summary: `Collection "${collection}" of this contract takes a name reserved for Prisma's own collections.`,
            why: expect.stringMatching(
              /changed none of the project's \w+\. If the contract a database is at maps a model to \w+ ".+", rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at https:.*, and not by hand.*Otherwise, map the model.*that the application created itself, rename it by hand first/,
            ),
          }),
        ],
      });
    },
  );

  it('the planner sends a collection the starting contract already maps through a migration with the earlier release, and not by hand', () => {
    const result = plan('prisma_config', 'app', contractWith('prisma_config'));

    const why = result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
    expect(why).toMatch(
      /The contract the plan starts from already maps a model to collection "prisma_config".*rename it through a migration planned and applied with the Prisma release the project used before/,
    );
    expect(why).not.toContain('renameCollection(');
  });

  it('the planner lets a collection the starting contract does not map be renamed by hand', () => {
    const result = plan('prisma_config', 'app', contractWith('orders'));

    const why = result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
    expect(why).toMatch(
      /The contract the plan starts from maps no model to collection "prisma_config", so map the model to another collection name.*db\.prisma_config\.renameCollection\(<new name>\)/,
    );
    expect(why).not.toContain('Prisma release the project used before');
  });

  describe('a name that begins with prisma_ and holds no records yet', () => {
    const whyOf = (result: ReturnType<typeof plan>) =>
      result.kind === 'failure' ? result.conflicts.map(({ why }) => why) : undefined;

    it('is refused in the application, with how its documents move', () => {
      expect(whyOf(plan('prisma_locks', 'app', contractWith('prisma_locks')))).toEqual([
        `${RESERVED} So map the model to another collection name in the contract source, run \`prisma contract emit\`, and run the command again. If a database already holds documents in "prisma_locks", \`prisma migration plan\` and \`prisma db migrate\` rename the collection with them, and \`prisma db update\` says how to rename it by hand first.`,
      ]);
    });

    it('is refused in an extension, whose author has to change it', () => {
      expect(whyOf(plan('prisma_locks', 'audit'))).toEqual([
        `${RESERVED} The contract is that of extension "audit": ask its author for a version that stores its documents in a collection of another name.`,
      ]);
    });

    it.each(['prisma_swap_users', 'prismatic', 'Prisma_locks'])('%s is a project name', (name) => {
      expect(plan(name, 'app').kind).toBe('success');
    });
  });

  it("the planner plans prisma_config in the Prisma contract space, whose contract declares Prisma's collections", () => {
    expect(plan('prisma_config', PRISMA_CONTRACT_SPACE_ID).kind).toBe('success');
  });

  describe('the runner', () => {
    async function refusalOf(collection: string, space: string) {
      const commands: unknown[] = [];
      const family = {
        createRunnerDependencies: () => ({
          executeDdl: async (command: unknown) => {
            commands.push(command);
          },
        }),
      } as unknown as MongoControlFamilyInstance;
      const migrationPlan: MigrationPlan = {
        targetId: 'mongo',
        spaceId: space,
        destination: { storageHash: 'dest' },
        operations: JSON.parse(serializeMongoOps([createCollection(collection)])),
      };
      const perSpace = {
        space,
        plan: migrationPlan,
        driver: {},
        destinationContract: contractWith(collection),
        policy: { allowedOperationClasses: ['additive'] },
        frameworkComponents: [],
        migrationEdges: [],
      } as unknown as MigrationRunnerPerSpaceOptions<'mongo', 'mongo'>;
      const error: unknown = await mongoTargetDescriptor.migrations
        .createRunner(family)
        .execute({ driver: {} as never, perSpaceOptions: [perSpace] })
        .then(
          () => undefined,
          (thrown: unknown) => thrown,
        );
      return { error, commands };
    }

    it('refuses, before any space runs, a migration that declares one in another space', async () => {
      const { error, commands } = await refusalOf('prisma_config', 'audit');

      expect(error).toMatchObject({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        meta: { spaceId: 'audit', collection: 'prisma_config' },
      });
      expect(commands).toEqual([]);
    });

    it('gives the steps for a name that holds no records yet', async () => {
      const { error, commands } = await refusalOf('prisma_locks', APP_SPACE_ID);

      expect(error).toMatchObject({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        why: RESERVED,
        fix: 'If the contract source still maps a model to this collection, map it to another collection name, and run contract emit. Plan a migration that renames collection "prisma_locks", if the project has none yet, and apply it. The documents move with the collection. If the command was given an earlier contract as its destination, give it one that has the new name.',
        nextActions: [
          { kind: 'edit-file' },
          { kind: 'run-command', command: '{bin} contract emit' },
          { kind: 'user-choice' },
          { kind: 'user-choice' },
          { kind: 'open-url', url: APP_UPGRADE_GUIDES_URL },
        ],
      });
      expect(commands).toEqual([]);
    });

    it('sends the user of an extension to its author', async () => {
      const { error } = await refusalOf('prisma_locks', 'audit');

      expect(error).toMatchObject({
        why: `${RESERVED} The contract is that of extension "audit", so only its author can change it.`,
        fix: 'Ask the author of extension "audit" for a version that stores its documents in a collection of another name. Install that version, run contract emit, and run the command again.',
        nextActions: [
          { kind: 'user-choice' },
          { kind: 'user-choice', label: 'Install that version' },
          { kind: 'run-command', command: '{bin} contract emit' },
        ],
      });
    });
  });
});

it('an enum or a value object whose name begins with prisma_ is no collection', () => {
  const base = contractWith('users');
  const { entries } = base.storage.namespaces['unbound'] ?? { entries: {} };
  const named = {
    ...base,
    storage: {
      ...base.storage,
      namespaces: {
        unbound: {
          id: 'unbound',
          entries: {
            ...entries,
            valueSet: { prisma_role: {} },
            valueObject: { prisma_address: {} },
          },
        },
      },
    },
  } as unknown as MongoContract;

  expect(reservedCollectionUses('app', named)).toEqual([]);
});

describe('a project whose documents are in a collection whose name is now reserved', () => {
  const FIELDS = ['_id', 'name'];
  const lockIn = (
    collection: string,
    { model = 'Lock', control }: { readonly model?: string; readonly control?: 'external' } = {},
  ) =>
    contract(
      `${model} in ${collection}`,
      { [model]: { collection, fields: FIELDS } },
      { [collection]: control === undefined ? {} : { control } },
    );
  const planMove = (options: {
    readonly from?: MongoContract | null;
    readonly to?: MongoContract;
    readonly live?: readonly string[];
    readonly unread?: readonly string[];
    readonly fromDatabase?: boolean;
    readonly additive?: boolean;
    readonly statements?: Parameters<MongoMigrationPlanner['plan']>[0]['statements'];
  }) =>
    new MongoMigrationPlanner().plan({
      spaceId: 'app',
      contract: options.to ?? lockIn('app_locks'),
      schema: new MongoSchemaIR(
        (options.live ?? []).map((name) => schemaCollection(name)),
        {
          fromDatabase: options.fromDatabase ?? true,
          unreadCollections: options.unread ?? ['prisma_locks'],
        },
      ),
      policy: {
        allowedOperationClasses:
          options.additive === true ? ['additive'] : ['additive', 'widening', 'destructive'],
      },
      fromContract: options.from === undefined ? lockIn('prisma_locks') : options.from,
      origin: null,
      statements: options.statements ?? [],
      frameworkComponents: [mongoTargetDescriptor],
      snapshotsImportPath: '../../snapshots',
    });
  const refused = {
    kind: 'failure',
    conflicts: [
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot rename collection "prisma_locks" to "app_locks": the old name is reserved for Prisma\'s own collections',
        why: 'Collection names that begin with "prisma_" are Prisma\'s, so this command does not read collection "prisma_locks" and cannot rename it. It would create "app_locks" empty and leave the documents behind. Stop the application\'s writes to "prisma_locks", rename it yourself with db.getCollection("prisma_locks").renameCollection("app_locks"), and run this command again.',
      },
    ],
  };
  const warned = {
    kind: 'success',
    warnings: expect.arrayContaining([
      {
        kind: 'MIGRATION.COLLECTION_NOT_READ',
        summary:
          'Collection "prisma_locks" is not read, because names that begin with "prisma_" are Prisma\'s',
        why: expect.stringMatching(
          /^A later release of Prisma may have made it .* leave it alone\. But if an earlier version of this project's contract stored a model in "prisma_locks", its documents are still there and no model reads them now\. The upgrade instructions at https:/,
        ),
      },
    ]),
  };

  it('a plan from the database refuses to leave the documents behind', () => {
    expect(planMove({})).toEqual(refused);
  });

  it('it does so too when the model is renamed with the collection by a statement', () => {
    expect(
      planMove({
        to: lockIn('app_locks', { model: 'AppLock' }),
        statements: [renameModel('Lock', 'AppLock')],
      }),
    ).toEqual(refused);
  });

  describe('when a rename would not put every document where its model reads it', () => {
    const stored = (
      name: string,
      models: Readonly<Record<string, string>>,
      external: readonly string[] = [],
    ) =>
      contract(
        name,
        Object.fromEntries(
          Object.entries(models).map(([model, collection]) => [
            model,
            { collection, fields: FIELDS },
          ]),
        ),
        Object.fromEntries(
          Object.values(models).map((collection) => [
            collection,
            external.includes(collection) ? { control: 'external' as const } : {},
          ]),
        ),
      );
    const conflictsOf = (result: ReturnType<typeof planMove>) =>
      result.kind === 'failure' ? result.conflicts : [];
    const shared = stored('shared', { Lock: 'prisma_locks', Log: 'prisma_locks' });

    it.each([
      { case: 'both are created', external: [] },
      { case: 'the first is managed outside Prisma', external: ['locks'] },
      { case: 'the second is managed outside Prisma', external: ['logs'] },
    ])('it says to copy a collection that is split, when $case', ({ external }) => {
      const conflicts = conflictsOf(
        planMove({ from: shared, to: stored('split', { Lock: 'locks', Log: 'logs' }, external) }),
      );

      expect(conflicts).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot move the documents of collection "prisma_locks" to "locks", "logs": the old name is reserved for Prisma\'s own collections',
          why: expect.stringMatching(
            /Do not rename the collection: the contract now stores its models in different collections, .* copy each model's documents into its new collection yourself/,
          ),
        },
      ]);
      expect(conflicts[0]?.why).not.toContain('renameCollection');
    });

    it('it says to copy two collections that become one', () => {
      const conflicts = conflictsOf(
        planMove({
          from: stored('apart', { Lock: 'prisma_locks', Log: 'prisma_logs' }),
          to: stored('merged', { Lock: 'items', Log: 'items' }),
          unread: ['prisma_locks', 'prisma_logs'],
        }),
      );

      expect(conflicts.map(({ summary }) => summary)).toEqual([
        'Cannot move the documents of collection "prisma_locks" to "items": the old name is reserved for Prisma\'s own collections',
        'Cannot move the documents of collection "prisma_logs" to "items": the old name is reserved for Prisma\'s own collections',
      ]);
      for (const { why } of conflicts) {
        expect(why).toContain('stores models of other collections in "items" too');
        expect(why).not.toContain('renameCollection');
      }
    });

    it('it refuses a split when only one of the new collections exists', () => {
      const conflicts = conflictsOf(
        planMove({
          from: shared,
          to: stored('split', { Lock: 'locks', Log: 'logs' }),
          live: ['locks'],
        }),
      );

      expect(conflicts.map(({ summary }) => summary)).toEqual([
        'Cannot move the documents of collection "prisma_locks" to "locks", "logs": the old name is reserved for Prisma\'s own collections',
      ]);
    });

    it('it says to copy when another collection of the project moves to the same one', () => {
      const conflicts = conflictsOf(
        planMove({
          from: stored('apart', { Lock: 'prisma_locks', Log: 'old_logs' }),
          to: stored('merged', { Lock: 'items', Log: 'items' }),
          live: ['old_logs'],
        }),
      );

      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]?.why).toContain('stores models of other collections in "items" too');
      expect(conflicts[0]?.why).not.toContain('renameCollection');
    });

    it('it renames the collection when only an embedded model changes its owner', () => {
      const withPart = (name: string, collection: string, owner: string) =>
        contract(
          name,
          {
            Lock: { collection, fields: FIELDS },
            Log: { collection: 'logs', fields: FIELDS },
            Part: { fields: ['name'], owner },
          },
          { [collection]: {}, logs: {} },
        );

      expect(
        planMove({
          from: withPart('part of Lock', 'prisma_locks', 'Lock'),
          to: withPart('part of Log', 'app_locks', 'Log'),
          live: ['logs'],
        }),
      ).toEqual(refused);
    });

    it('it prints no rename when the model becomes embedded in another', () => {
      const result = planMove({
        to: contract(
          'Lock in Log',
          { Log: { collection: 'logs', fields: FIELDS }, Lock: { fields: ['name'], owner: 'Log' } },
          { logs: {} },
        ),
      });

      expect(result).toMatchObject(warned);
      expect(JSON.stringify(result)).not.toContain('renameCollection');
    });

    it('it renames a collection whose models stay together', () => {
      const [conflict] = conflictsOf(
        planMove({ from: shared, to: stored('together', { Lock: 'items', Log: 'items' }) }),
      );

      expect(conflict?.why).toContain('.renameCollection("items")');
    });
  });

  it('a plan from the database prints names with quotes as valid strings', () => {
    const result = planMove({ to: lockIn('app_"locks') });

    expect(result.kind === 'failure' ? result.conflicts[0]?.why : undefined).toContain(
      'db.getCollection("prisma_locks").renameCollection("app_\\"locks")',
    );
  });

  it.each([
    { when: 'the signed contract is not known', options: { from: null } },
    { when: 'db init adds the collection', options: { from: null, additive: true } },
    {
      when: 'the model is renamed with no statement',
      options: { to: lockIn('app_locks', { model: 'AppLock' }) },
    },
    { when: 'the new collection exists', options: { live: ['app_locks'] } },
    {
      when: 'the new collection is managed outside Prisma',
      options: { to: lockIn('app_locks', { control: 'external' }) },
    },
  ])('a plan from the database warns when $when', ({ options }) => {
    expect(planMove(options)).toMatchObject(warned);
  });

  it.each([
    { when: 'the database no longer has the old collection', options: { unread: [] } },
    {
      when: 'the plan creates nothing and the contract is the signed one',
      options: { from: lockIn('app_locks'), live: ['app_locks'] },
    },
    {
      when: "the starting contract stored a model under a name of Prisma's records",
      options: {
        from: lockIn('prisma_config'),
        unread: ['_prisma_migrations', 'prisma_config', 'prisma_ledger', 'prisma_signatures'],
      },
    },
  ])('it neither refuses nor warns when $when', ({ options }) => {
    const result = planMove(options);

    expect(result).toMatchObject({ kind: 'success' });
    expect(result).not.toHaveProperty('warnings');
  });

  it('a plan from the contracts renames the collection', () => {
    const result = planMove({ live: ['prisma_locks'], unread: [], fromDatabase: false });

    expect(result).toMatchObject({
      kind: 'success',
      plan: { operations: [{ label: 'Rename collection prisma_locks to app_locks' }] },
    });
  });
});

describe('why a declared collection is reported as missing though the database has it', () => {
  it('says that it is there and how to rename it without losing a write', () => {
    expect(unreadCollectionWhy('prisma_locks')).toBe(
      'The database has this collection, but it is not read, because names that begin with "prisma_" are Prisma\'s. Do not create it: its documents are there. Instead map every model stored in it to one other collection name in the contract source, and run `prisma contract emit`. If an application still runs with Prisma 6, give its schema the new name too. Stop every write to the collection, because a later one would create the old collection again. Then rename the collection, before an application that uses the new name runs, because its first write would create the new collection and the rename would fail: with `prisma migration plan` and `prisma db migrate` when Prisma\'s migrations already change this database, otherwise by hand, with db.getCollection("prisma_locks").renameCollection(<new name>). Then run this command again, and deploy the application that uses the new name.',
    );
  });

  const RECORD_NAMES = [
    'prisma_signatures',
    'prisma_config',
    'prisma_ledger',
    '_prisma_migrations',
  ];

  it.each(RECORD_NAMES)('never says to rename %s', (collection) => {
    expect(unreadCollectionWhy(collection)).toBe(
      "Prisma keeps its own records in a collection of this name, so no contract may store a model in it. If the documents in it are your application's, run `prisma db sign` first: it says how to move them before it changes anything. Otherwise leave the collection as it is, map every model stored in it to one other collection name in the contract source, and run `prisma contract emit`.",
    );
  });

  const ASK_AUTHOR =
    'The contract is that of extension "audit": ask its author for a version that stores its documents in a collection of another name.';

  it('tells the user of an extension only what the user can do', () => {
    expect(unreadCollectionWhy('prisma_locks', 'audit')).toBe(
      `The database has this collection, but it is not read, because names that begin with "prisma_" are Prisma's. ${ASK_AUTHOR}`,
    );
  });

  it.each(RECORD_NAMES)('gives an extension that declares %s its own reason', (collection) => {
    expect(unreadCollectionWhy(collection, 'audit')).toBe(
      `Prisma keeps its own records in a collection of this name, so no contract may store a model in it. ${ASK_AUTHOR}`,
    );
  });
});
