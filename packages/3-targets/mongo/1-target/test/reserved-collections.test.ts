import { coreHash } from '@internal/contract/types';
import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import {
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
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';
import { isPrismaCollection } from '../src/core/prisma-collections';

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

  const PREFIX_WHY =
    'Collection names that begin with "prisma_" are Prisma\'s, except those that begin with "prisma_swap_", so that a later release can add a collection of its own. This command has changed none of the project\'s collections.';
  const STOP =
    /^ If a database has a collection "prisma_locks" with documents of the project, stop here, and do not run a command that changes the database before you have followed the upgrade instructions at https:\S+, which say how to rename it and keep the documents\.$/;

  it.each([
    ['app', ''],
    [
      'audit',
      ' Only the author of extension "audit" can change this contract, so ask them for a version that uses another name.',
    ],
  ])(
    'the planner refuses a name that only a later release may use, in space %s',
    (space, author) => {
      const result = plan('prisma_locks', space);

      expect(result).toMatchObject({
        kind: 'failure',
        conflicts: [
          {
            kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
            summary:
              'Collection "prisma_locks" of this contract takes a name reserved for Prisma\'s own collections.',
          },
        ],
      });
      const why = (result.kind === 'failure' && result.conflicts[0]?.why) || '';
      expect(why.startsWith(`${PREFIX_WHY}${author} If`)).toBe(true);
      expect(why.slice(`${PREFIX_WHY}${author}`.length)).toMatch(STOP);
    },
  );

  it.each(['prisma_swap_locks', 'prismaLocks', 'my_prisma_locks'])(
    'the planner accepts %s',
    (collection) => {
      expect(plan(collection, 'app').kind).toBe('success');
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

  it("the planner plans prisma_config in the Prisma contract space, whose contract declares Prisma's collections", () => {
    expect(plan('prisma_config', PRISMA_CONTRACT_SPACE_ID).kind).toBe('success');
  });

  it.each(['prisma_config', 'prisma_locks'])(
    'the runner refuses, before any space runs, a migration that declares %s in another space',
    async (collection) => {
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
        spaceId: 'audit',
        destination: { storageHash: 'dest' },
        operations: JSON.parse(serializeMongoOps([createCollection(collection)])),
      };
      const perSpace = {
        space: 'audit',
        plan: migrationPlan,
        driver: {},
        destinationContract: contractWith(collection),
        policy: { allowedOperationClasses: ['additive'] },
        frameworkComponents: [],
        migrationEdges: [],
      } as unknown as MigrationRunnerPerSpaceOptions<'mongo', 'mongo'>;

      await expect(
        mongoTargetDescriptor.migrations
          .createRunner(family)
          .execute({ driver: {} as never, perSpaceOptions: [perSpace] }),
      ).rejects.toMatchObject({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        meta: { spaceId: 'audit', collection },
      });
      expect(commands).toEqual([]);
    },
  );
});

describe("a collection of the database is Prisma's own", () => {
  const listed = (name: string, properties?: Record<string, unknown>) => ({
    name,
    options: properties === undefined ? {} : { validator: { $jsonSchema: { properties } } },
  });
  const marked = { _id: {}, _prisma: { bsonType: ['null', 'bool'] } };

  it.each([
    ['one of this release, by its name', listed('prisma_ledger'), true],
    ["the release candidates' own, by its name", listed('_prisma_migrations'), true],
    ['one of a later release, by its mark', listed('prisma_locks', marked), true],
    ["a project's own of such a name", listed('prisma_locks', { _id: {} }), false],
    ['one without a validator', listed('prisma_locks'), false],
    ['a marked one of another name', listed('locks', marked), false],
    ['a marked one with a name of the planner', listed('prisma_swap_locks', marked), false],
  ])('%s', (_name, collection, expected) => {
    expect(isPrismaCollection(collection)).toBe(expected);
  });
});
