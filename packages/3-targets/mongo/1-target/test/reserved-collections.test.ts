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

function plan(
  collection: string,
  spaceId: string,
  fromContract: MongoContract | null = null,
  fromDatabase = true,
) {
  return new MongoMigrationPlanner().plan({
    spaceId,
    contract: contractWith(collection),
    schema: new MongoSchemaIR([], { fromDatabase }),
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

    const MAP =
      'So map every model stored in "prisma_locks" to one other collection name in the contract source, and run `prisma contract emit`.';

    it.each([
      { case: 'maps it', from: contractWith('prisma_locks') },
      { case: 'is not known', from: null },
    ])(
      'is refused in a plan from the database, which says to rename before the command runs again, when the starting contract $case',
      ({ from }) => {
        expect(whyOf(plan('prisma_locks', APP_SPACE_ID, from))).toEqual([
          `${RESERVED} ${MAP} If "prisma_locks" holds documents of the project, do not run this command again yet: without a copy of the contract the database was signed with, it does not see that the collection has a new name. It then creates the new one empty and plans to drop the old one with its documents. Stop every write to "prisma_locks" until the application that uses the new name is deployed, because a later write would create the old collection again. Then rename the collection: with \`prisma migration plan\` and \`prisma db migrate\` when Prisma's migrations already change this database, otherwise by hand, with db.getCollection("prisma_locks").renameCollection(<new name>). Then run this command again, and deploy the application. MongoDB before 9.0 cannot rename a time-series collection: for that, the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} have the steps.`,
        ]);
      },
    );

    it('is refused in a plan from the contracts, which says to stop the writes before the migration is applied', () => {
      expect(whyOf(plan('prisma_locks', APP_SPACE_ID, null, false))).toEqual([
        `${RESERVED} ${MAP} Then run the command again. If a database already holds documents in "prisma_locks", a migration planned from the contract that database is at renames the collection with them. On a database that Prisma's migrations have not changed yet, a plan does not see the collection: rename it by hand before you apply one, with db.getCollection("prisma_locks").renameCollection(<new name>). Stop every write to "prisma_locks" until the application that uses the new name is deployed, because a later write would create the old collection again. Only then apply the migration.`,
      ]);
    });

    it('is refused with no word on documents when the starting contract does not map it', () => {
      expect(whyOf(plan('prisma_locks', APP_SPACE_ID, contractWith('locks')))).toEqual([
        `${RESERVED} ${MAP} Then run the command again.`,
      ]);
    });

    it('is refused in an extension, whose author has to change it', () => {
      expect(whyOf(plan('prisma_locks', 'audit'))).toEqual([
        `${RESERVED} The contract is that of extension "audit": ask its author for a version that stores its documents in a collection of another name. Stop every write to "prisma_locks" until the application with that version is deployed, because a later write would create the old collection again.`,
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
        fix: 'If the contract source still maps a model to this collection, map it to another collection name, and run contract emit. Stop every write to "prisma_locks" until the application that uses the new name is deployed, because a later write would create the old collection again. Plan a migration that renames collection "prisma_locks", if the project has none yet, and apply it. The documents move with the collection. If the command was given an earlier contract as its destination, give it one that has the new name.',
        nextActions: [
          { kind: 'edit-file' },
          { kind: 'run-command', command: '{bin} contract emit' },
          { kind: 'user-choice', label: expect.stringMatching(/^Stop every write/) },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once the emitted contract has the new name and nothing writes/,
            ),
          },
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
        fix: 'Ask the author of extension "audit" for a version that stores its documents in a collection of another name. Install that version. Stop every write to "prisma_locks" until the application with that version is deployed, because a later write would create the old collection again. Then run contract emit, and run the command again.',
        nextActions: [
          { kind: 'user-choice' },
          { kind: 'user-choice', label: 'Once there is such a version, install it' },
          { kind: 'user-choice', label: expect.stringMatching(/^Stop every write/) },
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
