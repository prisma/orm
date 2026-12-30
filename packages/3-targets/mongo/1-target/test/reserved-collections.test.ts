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
  type MongoCollectionInput,
  type MongoContract,
  MongoStorage,
} from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';
import { reservedCollectionUses } from '../src/core/migrations/reserved-collections';

const RESERVED =
  'Collection names that begin with "prisma_" are Prisma\'s, so that a later release can add a collection of its own. This command has changed none of the project\'s collections.';

function contractWith(
  collection: string,
  options?: MongoCollectionInput['options'],
  defaultControlPolicy?: 'tolerated',
): MongoContract {
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'test-profile',
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    roots: {},
    ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
    domain: { namespaces: {} },
    storage: new MongoStorage({
      storageHash: coreHash('test-storage'),
      namespaces: {
        unbound: buildMongoNamespace({
          id: 'unbound',
          entries: {
            collection: {
              [collection]: new MongoCollection(options === undefined ? {} : { options }),
            },
          },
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
  contract = contractWith(collection),
  live: readonly MongoSchemaCollection[] = [],
) {
  return new MongoMigrationPlanner().plan({
    spaceId,
    contract,
    schema: new MongoSchemaIR([...live], { fromDatabase }),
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
              /changed none of the project's \w+\. If the contract a database is at maps a model to \w+ ".+", stop every write to ".+" until .*; then rename the collection through a migration planned and run with the Prisma release the project used before, as the upgrade instructions at https:.*, and not by hand.*Otherwise, map the model/,
            ),
          }),
        ],
      });
    },
  );

  const whyWithoutOrigin = (collection: string) => {
    const result = plan(collection, 'app');
    return result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
  };

  it.each(['prisma_signatures', 'prisma_config', 'prisma_ledger'])(
    'the planner says to find out whose %s is before it is renamed by hand',
    (collection) => {
      expect(whyWithoutOrigin(collection)).not.toContain('records no contract signature');
      expect(whyWithoutOrigin(collection)).toMatch(
        /that the application created itself, find out first whether this release has already started on that database: .* If it has, "\w+" there is Prisma's, so leave it as it is\. Otherwise rename it by hand/,
      );
    },
  );

  it('the planner lets a _prisma_migrations of the application be renamed by hand', () => {
    expect(whyWithoutOrigin('_prisma_migrations')).toContain(
      'a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand',
    );
    expect(whyWithoutOrigin('_prisma_migrations')).toContain(
      'that the application created itself, rename it by hand first',
    );
  });

  it('the planner sends a collection the starting contract already maps through a migration with the earlier release, and not by hand', () => {
    const result = plan('prisma_config', 'app', contractWith('prisma_config'));

    const why = result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
    expect(why).toMatch(
      /The contract the plan starts from already maps a model to collection "prisma_config".*rename the collection through a migration planned and run with the Prisma release the project used before/,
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
          `${RESERVED} ${MAP} If "prisma_locks" holds documents of the project, do not run this command again yet: without a copy of the contract the database was signed with, it does not see that the collection has a new name. It then creates the new one empty and plans to drop the old one with its documents. Stop every write to "prisma_locks" until the application that uses the new name is deployed, because a later write would create the old collection again. Then rename the collection: with \`prisma migration plan\` and \`prisma db migrate\` when Prisma's migrations already change this database (check that the plan renames it, and drops nothing, before you run it), otherwise by hand, with db.getCollection("prisma_locks").renameCollection(<new name>), unless its validator has the property "_prisma", which marks it as Prisma's own. Then run this command again, and deploy the application.`,
        ]);
      },
    );

    it('is refused in a plan from the contracts, which says to stop the writes before the migration runs', () => {
      expect(whyOf(plan('prisma_locks', APP_SPACE_ID, null, false))).toEqual([
        `${RESERVED} ${MAP} Then run the command again. For a database that holds documents in "prisma_locks": Stop every write to "prisma_locks" until the application that uses the new name is deployed, because a later write would create the old collection again. If the database is at a contract that declares "prisma_locks", a migration planned from that contract renames the collection with its documents; check that it does, and drops nothing, before you run it. If Prisma's migrations have not changed the database yet, rename the collection by hand, with db.getCollection("prisma_locks").renameCollection(<new name>), unless its validator has the property "_prisma", which marks it as Prisma's own, and then sign the database with \`prisma db sign\`, and with \`--no-advance-ref\` unless it is your development database or the project has neither migrations nor a \`db\` ref yet.`,
      ]);
    });

    it.each([
      {
        case: 'managed',
        policy: undefined,
        timeseries: false,
        move: /rename it by hand, with db\.getCollection/,
      },
      {
        case: 'tolerated',
        policy: 'tolerated' as const,
        timeseries: false,
        move: /is tolerated, so Prisma does not rename it\. .* rename it by hand/,
      },
      {
        case: 'a time-series collection that the contract declares as an ordinary one',
        policy: undefined,
        timeseries: true,
        move: /"prisma_locks" is a time-series collection, which Prisma does not rename\. .* move them by hand/,
      },
    ])(
      'is refused with what the database has when the application made the collection itself, $case',
      ({ policy, timeseries, move }) => {
        const declared = contractWith('prisma_locks', undefined, policy);

        const [why] =
          whyOf(
            plan('prisma_locks', APP_SPACE_ID, contractWith('locks'), true, declared, [
              new MongoSchemaCollection({
                name: 'prisma_locks',
                options: new MongoSchemaCollectionOptions(
                  timeseries ? { timeseries: { timeField: 'at' } } : {},
                ),
              }),
            ]),
          ) ?? [];

        expect(why).toMatch(
          /The database has a collection "prisma_locks" that is not Prisma's, although the contract the plan starts from maps no model to it\..* Do not run this command again yet, .* db update can plan to drop it\. Stop every write to "prisma_locks" .* Once nothing writes to "prisma_locks", and if it holds documents of the project, .* before you run a command that changes the database(, as the upgrade instructions at \S+ say)?\. Then run this command again\.$/,
        );
        expect(why).toMatch(move);
      },
    );

    it('says in a plan from the contracts that a database can have it although the starting contract does not map it', () => {
      const [why] = whyOf(plan('prisma_locks', APP_SPACE_ID, contractWith('locks'), false)) ?? [];

      expect(why).toMatch(
        /A database can have a collection "prisma_locks" that the application made itself, .* For such a database: Stop every write .* rename it by hand, .* If the migration creates the new collection, db migrate stops at that creation until the renamed one has the validator .* What the migration did before that creation stays in the database\.$/,
      );
    });

    it('is refused with no word on documents when neither the starting contract nor the database has it', () => {
      expect(whyOf(plan('prisma_locks', APP_SPACE_ID, contractWith('locks')))).toEqual([
        `${RESERVED} ${MAP} Then run the command again.`,
      ]);
    });

    const TIME_SERIES = { timeseries: { timeField: 'at' } } as const;
    const MOVE_BY_HAND = `"prisma_locks" is a time-series collection, which Prisma does not rename. Once nothing writes to "prisma_locks", and if it holds documents of the project, unless its validator has the property "_prisma", which marks it as Prisma's own, move them by hand before you run a command that changes the database, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say`;

    it.each([
      { from: 'the database', fromDatabase: true },
      { from: 'the contracts', fromDatabase: false },
    ])(
      'is refused in a plan from $from with no word on a rename when it is a time-series collection',
      ({ fromDatabase }) => {
        const declared = contractWith('prisma_locks', TIME_SERIES);

        const [why] =
          whyOf(plan('prisma_locks', APP_SPACE_ID, declared, fromDatabase, declared)) ?? [];

        expect(why).toContain(MOVE_BY_HAND);
        expect(why).toContain('Stop every write to "prisma_locks"');
        expect(why).not.toContain('renameCollection');
      },
    );

    it('is refused in an extension, whose author has to change it', () => {
      expect(whyOf(plan('prisma_locks', 'audit'))).toEqual([
        `${RESERVED} The contract is that of extension "audit", so only its author can change it. Ask the author of extension "audit" for a version that stores its documents in a collection of another name. Stop every write to "prisma_locks" until the application with that version is deployed, because a later write would create the old collection again. Once that version is installed, look into the ops.json of its new migration, which contract emit writes into your project. If it neither renames "prisma_locks" nor copies its documents, they would be left behind there: once nothing writes to "prisma_locks", and if it holds documents of the extension, unless its validator has the property "_prisma", which marks it as Prisma's own, rename it by hand, with db.getCollection("prisma_locks").renameCollection(<new name>). Then run the migration with db update or db migrate, and not with db init, which refuses it because it only adds.`,
      ]);
    });

    it('is refused in an extension with the move by hand before the new version when it is a time-series collection', () => {
      const [why] =
        whyOf(
          plan('prisma_locks', 'audit', null, true, contractWith('prisma_locks', TIME_SERIES)),
        ) ?? [];

      expect(why).toContain(
        `"prisma_locks" is a time-series collection, which Prisma does not rename. Once nothing writes to "prisma_locks", and if it holds documents of the extension, unless its validator has the property "_prisma", which marks it as Prisma's own, move them by hand before you install that version, into a collection with the name and the options that its author gives for it, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say. Once the documents of "prisma_locks" are in the new collection and that version is installed, run its migration`,
      );
    });

    it.each([
      {
        space: APP_SPACE_ID,
        says: /So map every model .* Stop every write to .* The control policy of "prisma_locks" is tolerated, so Prisma does not rename it\. Once nothing writes to "prisma_locks", and if it holds documents of the project, unless its validator has the property "_prisma", .*, rename it by hand, with db\.getCollection\("prisma_locks"\)\.renameCollection\(<new name>\), before you run a command that changes the database/,
      },
      {
        space: 'audit',
        says: /Stop every write to .* The control policy of "prisma_locks" is tolerated, so Prisma does not rename it\. Once nothing writes to .* documents of the extension, unless .* rename it by hand, .*, to the name that its author gives for the new version, before you install that version.* Once the documents of "prisma_locks" are in the new collection and that version is installed/,
      },
    ])(
      'is refused in space $space with a rename by hand when the control policy is not managed, since a plan then creates the new collection empty',
      ({ space, says }) => {
        const declared = contractWith('prisma_locks', undefined, 'tolerated');

        const [why] = whyOf(plan('prisma_locks', space, declared, true, declared)) ?? [];

        expect(why).toMatch(says);
        expect(why).not.toContain('migration plan');
      },
    );

    it('sends an extension that takes one of the names of today to the earlier release', () => {
      const [why] = whyOf(plan('prisma_config', 'audit')) ?? [];

      expect(why).toContain('Ask the author of extension "audit"');
      expect(why).toContain('with the Prisma release the project used before');
      expect(why).not.toContain('db update or db migrate');
    });

    it.each(['prisma_swap_users', 'prismatic', 'Prisma_locks'])('%s is a project name', (name) => {
      expect(plan(name, 'app').kind).toBe('success');
    });
  });

  it("the planner plans prisma_config in the Prisma contract space, whose contract declares Prisma's collections", () => {
    expect(plan('prisma_config', PRISMA_CONTRACT_SPACE_ID).kind).toBe('success');
  });

  describe('the runner', () => {
    async function refusalOf(
      collection: string,
      space: string,
      destinationContract = contractWith(collection),
    ) {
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
        destinationContract,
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
        nextActions: [
          { kind: 'user-choice', label: expect.stringMatching(/^Ask the author/) },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once there is such a version, and before you install it, stop every write/,
            ),
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once there is such a version and nothing writes to .* with the Prisma release the project used before/,
            ),
          },
          { kind: 'open-url', url: APP_UPGRADE_GUIDES_URL },
        ],
        meta: { spaceId: 'audit', collection: 'prisma_config' },
      });
      expect(JSON.stringify(error)).not.toContain('db update or db migrate');
      expect(commands).toEqual([]);
    });

    it('gives the steps for a name that holds no records yet', async () => {
      const { error, commands } = await refusalOf('prisma_locks', APP_SPACE_ID);

      expect(error).toMatchObject({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        why: RESERVED,
        nextActions: [
          {
            kind: 'edit-file',
            label:
              'If the contract source still stores a model in "prisma_locks", map every such model to one other collection name',
          },
          {
            kind: 'user-choice',
            label:
              'Once no model is stored in "prisma_locks" in the contract source, run contract emit, with the --config of this command if it had one',
          },
          { kind: 'user-choice', label: expect.stringMatching(/^Stop every write/) },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once the emitted contract has the new name, plan .* with migration plan, with the --config/,
            ),
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once that migration is planned, look into it\. If it does not rename "prisma_locks", .* rename it by hand/,
            ),
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once that migration is planned and drops nothing, either it renames "prisma_locks", or you have renamed it by hand, and nothing writes .* with the same --db and --config/,
            ),
          },
          { kind: 'user-choice', label: expect.stringMatching(/^If the command was given/) },
          { kind: 'open-url', url: APP_UPGRADE_GUIDES_URL },
        ],
      });
      expect(commands).toEqual([]);
    });

    it.each([
      { collection: 'prisma_signatures', byHand: [] },
      { collection: 'prisma_config', byHand: [] },
      { collection: 'prisma_ledger', byHand: [] },
      {
        collection: '_prisma_migrations',
        byHand: [
          {
            kind: 'user-choice',
            label: expect.stringContaining(
              'db.getCollection("_prisma_migrations").renameCollection(<new name>)',
            ),
          },
        ],
      },
    ])(
      "gives the steps for $collection, and says to rename by hand only what can't be Prisma's of today",
      async ({ collection, byHand }) => {
        const { error } = await refusalOf(collection, APP_SPACE_ID);

        expect(error).toMatchObject({
          code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
          why: expect.stringMatching(
            /^Prisma keeps its own records in .* This command has changed none of the project's collections\.$/,
          ),
          nextActions: [
            {
              kind: 'user-choice',
              label: expect.stringMatching(
                /^If the contract a database is at maps a model .* stop every write to it/,
              ),
            },
            {
              kind: 'user-choice',
              label: expect.stringMatching(
                /^If the contract a database is at maps a model to .*, and once nothing writes to it, rename .* with the Prisma release the project used before/,
              ),
            },
            { kind: 'open-url', url: APP_UPGRADE_GUIDES_URL },
            { kind: 'edit-file', label: expect.stringMatching(/^If no database is at such/) },
            {
              kind: 'user-choice',
              label: expect.stringContaining(`Once no model is stored in "${collection}"`),
            },
            ...byHand,
          ],
        });
      },
    );

    it('says to rename a collection by hand when its control policy is not managed', async () => {
      const declared = contractWith('prisma_locks', undefined, 'tolerated');

      const labelsOf = async (space: string) => {
        const { error } = await refusalOf('prisma_locks', space, declared);
        return (error as { nextActions: { label: string }[] }).nextActions.map(
          ({ label }) => label,
        );
      };

      const app = await labelsOf(APP_SPACE_ID);
      expect(app[3]).toMatch(
        /^The control policy of "prisma_locks" is tolerated.* rename it by hand/,
      );
      expect(app.join()).not.toContain('plan a migration that renames');
      const extension = await labelsOf('audit');
      expect(extension[2]).toMatch(
        /^The control policy of "prisma_locks" is tolerated.* before you install that version/,
      );
    });

    it('says to move the documents of a time-series collection by hand', async () => {
      const { error } = await refusalOf(
        'prisma_locks',
        APP_SPACE_ID,
        contractWith('prisma_locks', { timeseries: { timeField: 'at' } }),
      );

      expect(error).toMatchObject({
        fix: expect.stringMatching(
          /run contract emit, with the --config of this command if it had one\. .*The upgrade instructions .*: https:\S+\. Once the documents/,
        ),
        nextActions: [
          { kind: 'edit-file' },
          { kind: 'user-choice', label: expect.stringContaining('run contract emit') },
          { kind: 'user-choice', label: expect.stringMatching(/^Stop every write/) },
          {
            kind: 'user-choice',
            label: expect.stringMatching(/^"prisma_locks" is a time-series collection/),
          },
          { kind: 'open-url', url: APP_UPGRADE_GUIDES_URL },
          {
            kind: 'user-choice',
            label: expect.stringMatching(/^Once the documents are .* with migration plan/),
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once the documents are in the new collection, .* run it with db migrate, or otherwise run db update, with the same --db and --config/,
            ),
          },
          { kind: 'user-choice', label: expect.stringMatching(/^If the command was given/) },
        ],
      });
      expect(JSON.stringify(error)).not.toContain('renames collection');
    });

    it('sends the user of an extension to its author', async () => {
      const { error } = await refusalOf('prisma_locks', 'audit');

      expect(error).toMatchObject({
        why: `${RESERVED} The contract is that of extension "audit", so only its author can change it.`,
        nextActions: [
          { kind: 'user-choice', label: expect.stringMatching(/^Ask the author/) },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once there is such a version, and before you install it, stop every write/,
            ),
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(/^Once that version is installed/),
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once its new migration is in your project, look into its ops\.json\. If it neither renames "prisma_locks" nor copies its documents: .* unless .* rename it by hand/,
            ),
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once its new migration is in your project and nothing writes to .* and not with db init/,
            ),
          },
        ],
      });
    });

    it('sends the user of an extension to move the documents of a time-series collection by hand before the new version is installed', async () => {
      const { error } = await refusalOf(
        'prisma_locks',
        'audit',
        contractWith('prisma_locks', { timeseries: { timeField: 'at' } }),
      );

      expect(error).toMatchObject({
        nextActions: [
          { kind: 'user-choice', label: expect.stringMatching(/^Ask the author/) },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once there is such a version, and before you install it, stop every write/,
            ),
          },
          {
            kind: 'user-choice',
            label: `"prisma_locks" is a time-series collection, which Prisma does not rename. Once nothing writes to "prisma_locks", and if it holds documents of the extension, unless its validator has the property "_prisma", which marks it as Prisma's own, move them by hand before you install that version, into a collection with the name and the options that its author gives for it`,
          },
          { kind: 'open-url', url: APP_UPGRADE_GUIDES_URL },
          { kind: 'user-choice', label: expect.stringContaining('run contract emit') },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^Once the documents of "prisma_locks" are in the new collection, its new migration is in your project/,
            ),
          },
        ],
      });
      expect(JSON.stringify(error)).not.toContain('db init');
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
