import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type MigrationRunnerPerSpaceOptions,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import {
  createIndex,
  dataTransform,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
} from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { ensureNoOperationOnPrismaCollections } from '../src/core/migrations/prisma-collection-operations';

const MARKED = {
  name: 'prisma_locks',
  options: { validator: { $jsonSchema: { properties: { _id: {}, _prisma: {} } } } },
};
const PROJECT_OWN = {
  name: 'prisma_locks',
  options: { validator: { $jsonSchema: { properties: { _id: {} } } } },
};
const OLD_MIGRATION = '20260101T0000_index_locks';
const indexLocks = () => createIndex('prisma_locks', [{ field: 'name', direction: 1 }]);

async function check(
  operations: readonly AnyMongoMigrationOperation[],
  {
    listed = [MARKED],
    space = APP_SPACE_ID,
  }: { readonly listed?: readonly Record<string, unknown>[]; readonly space?: string } = {},
) {
  let listings = 0;
  const options = {
    space,
    plan: {
      targetId: 'mongo',
      spaceId: space,
      operations: JSON.parse(serializeMongoOps(operations)),
    },
    migrationEdges: [{ dirName: OLD_MIGRATION, operationCount: operations.length }],
  } as unknown as MigrationRunnerPerSpaceOptions & { readonly space: string };
  const dependencies = {
    inspectionExecutor: {
      listCollections: async () => {
        listings += 1;
        return [...listed];
      },
    },
  } as unknown as MongoRunnerDependencies;
  const error: unknown = await ensureNoOperationOnPrismaCollections(
    [options],
    () => dependencies,
  ).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  return { error, listings };
}

describe('an operation on a collection a later release added for Prisma', () => {
  it('is refused in the application, with how to go around the migration', async () => {
    const { error } = await check([
      createIndex('users', [{ field: 'name', direction: 1 }]),
      indexLocks(),
    ]);

    expect(error).toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      message:
        'Op index.prisma_locks.create(name_1) is on collection "prisma_locks", in which Prisma keeps its own records in this database.',
      why: `In migration "${OLD_MIGRATION}" of space "app": The op is for a collection of the project's own that had this name. In this database, a later release of Prisma has created the collection for itself, which the property "_prisma" in its validator shows. The op would change Prisma's records. This command has changed none of the project's collections.`,
      fix: 'If no database has finished this migration, correct it: in migration.ts, give the collection another name in each op. Then run the file again. If a database has finished the migration, leave its files as they are, and write a new migration that goes around it.',
      nextActions: [
        { kind: 'edit-file' },
        { kind: 'run-command' },
        { kind: 'user-choice' },
        { kind: 'open-url' },
      ],
      meta: { spaceId: 'app', collection: 'prisma_locks', dirName: OLD_MIGRATION },
    });
  });

  it("gives today's collections of Prisma as the reason for one of their names", async () => {
    const { error } = await check([renameCollection('prisma_config', 'app_config')], {
      listed: [{ name: 'prisma_config', options: {} }],
    });

    expect(error).toMatchObject({
      why: `In migration "${OLD_MIGRATION}" of space "app": The op is for a collection of the project's own that had this name. In this database, the collection is one of those in which every release of Prisma 8 keeps its records. The op would change Prisma's records. This command has changed none of the project's collections.`,
    });
  });

  it('names the release candidates as the reason for _prisma_migrations', async () => {
    const { error } = await check([renameCollection('_prisma_migrations', 'app_migrations')], {
      listed: [{ name: '_prisma_migrations', options: {} }],
    });

    expect(error).toMatchObject({
      why: expect.stringContaining(
        'In this database, the collection is the one in which the release candidates of Prisma 8 kept its records.',
      ),
    });
  });

  it('is refused in an extension, whose author has to change it', async () => {
    const { error } = await check([indexLocks()], { space: 'audit' });

    expect(error).toMatchObject({
      why: expect.stringContaining("The op is for a collection of the extension's own"),
      fix: expect.stringContaining('Ask the author of the extension'),
      meta: { spaceId: 'audit' },
    });
  });

  const copy = (stage: Record<string, unknown>) =>
    dataTransform('copy', {
      invariantId: 'copy',
      check: { source: () => rawAggregate('users', []), expect: 'notExists' },
      run: () => rawAggregate('users', [stage]),
    });

  it.each([
    ['a rename away from it', renameCollection('prisma_locks', 'app_locks')],
    ['a rename to it', renameCollection('locks', 'prisma_locks')],
    [
      'a change of its documents',
      dataTransform('fill', {
        invariantId: 'fill',
        check: { source: () => rawAggregate('users', []), expect: 'notExists' },
        run: () => rawUpdateMany('prisma_locks', {}, { $set: { a: 1 } }),
      }),
    ],
    [
      'a change of its documents by a command whose plan names another collection',
      dataTransform('fill', {
        invariantId: 'fill',
        check: { source: () => rawAggregate('users', []), expect: 'notExists' },
        run: () => ({
          ...rawUpdateMany('prisma_locks', {}, { $set: { a: 1 } }),
          collection: 'users',
        }),
      }),
    ],
    ['a copy into it with $merge', copy({ $merge: { into: 'prisma_locks' } })],
    ['a copy into it with $out', copy({ $out: 'prisma_locks' })],
    [
      'a copy into it with $merge that names a database',
      copy({ $merge: { into: { db: 'app', coll: 'prisma_locks' } } }),
    ],
    [
      'a copy into it with $out that names a database',
      copy({ $out: { db: 'app', coll: 'prisma_locks' } }),
    ],
  ])('is refused when it is %s', async (_name, operation) => {
    const { error } = await check([await operation]);

    expect(error).toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      meta: { collection: 'prisma_locks' },
    });
  });

  it("is allowed in Prisma's own contract space, which does not look at the database for it", async () => {
    expect(await check([indexLocks()], { space: PRISMA_CONTRACT_SPACE_ID })).toEqual({
      error: undefined,
      listings: 0,
    });
  });

  it("is allowed while the collection is the project's own, or is not there yet", async () => {
    expect((await check([indexLocks()], { listed: [PROJECT_OWN] })).error).toBeUndefined();
    expect((await check([indexLocks()], { listed: [] })).error).toBeUndefined();
  });

  it('does not list the collections for a plan that names none of these', async () => {
    const swap = renameCollection('prisma_swap_users', 'users');

    expect(await check([swap])).toEqual({ error: undefined, listings: 0 });
  });
});
