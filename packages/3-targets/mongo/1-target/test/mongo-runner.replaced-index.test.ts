import type {
  AnyMongoMigrationOperation,
  MongoMigrationPlanOperation,
} from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import {
  createIndex,
  dropIndex,
  renameCollection,
} from '../src/core/migrations/migration-factories';
import { execute, makeHarness } from './mongo-runner-harness';

const keys = [{ field: 'email', direction: 1 as const }];
const dropOld = dropIndex('users', keys, {});
const createUnique = createIndex('users', keys, { unique: true });
const uniqueIndex = { name: 'email_1', key: { email: 1 }, unique: true };

/** Runs `operations` on a database that has the unique index `email_1` and not the plain one. */
async function runWithUniqueIndex(
  operations: readonly AnyMongoMigrationOperation[],
  executionChecks?: Parameters<typeof execute>[2],
) {
  const harness = makeHarness();
  harness.inspectionExecutor.collections = [{ name: 'users' }];
  harness.inspectionExecutor.indexes = [uniqueIndex];
  const result = await execute(harness, operations, executionChecks);
  return {
    outcome: result.ok
      ? result.value.operationsExecuted
      : { code: result.failure.code, operation: result.failure.meta.failedCheck?.operationId },
    ddl: harness.ddlCalls,
  };
}

const stopsAtDrop = {
  outcome: { code: 'MIGRATION.PRECHECK_FAILED', operation: dropOld.id },
  ddl: [],
};

describe('MongoMigrationRunner, a dropIndex whose index a later createIndex has replaced', () => {
  it('is skipped, and only the wait for the new index sends a command', async () => {
    expect(await runWithUniqueIndex([dropOld, createUnique])).toEqual({
      outcome: 0,
      ddl: ['ddl:createIndex:users'],
    });
  });

  it('stops when the next createIndex of the name is another one than the one that is there', async () => {
    expect(
      await runWithUniqueIndex([
        dropOld,
        createIndex('users', keys, { sparse: true }),
        dropIndex('users', keys, { sparse: true }),
        createUnique,
      ]),
    ).toEqual(stopsAtDrop);
  });

  it.each([
    ['away', renameCollection('users', 'people')],
    ['to the name', renameCollection('people', 'users')],
  ])('stops when the migration renames the collection %s in between', async (_name, rename) => {
    expect(await runWithUniqueIndex([dropOld, rename, createUnique])).toEqual(stopsAtDrop);
  });

  const ownCheck = {
    ...(dropOld.precheck[0] ?? expect.fail()),
    description: 'the collection has an index named other',
    filter: (dropIndex('users', keys, { name: 'other' }).postcheck[0] ?? expect.fail()).filter,
  };

  it.each<[string, readonly MongoMigrationPlanOperation[]]>([
    ['the drop has no check of its own', [{ ...dropOld, precheck: [ownCheck] }, createUnique]],
    [
      'a check that the author added fails, too',
      [{ ...dropOld, precheck: [...dropOld.precheck, ownCheck] }, createUnique],
    ],
    [
      'the after-check of the create does not look at the index',
      [dropOld, { ...createUnique, postcheck: [{ ...ownCheck, expect: 'notExists' }] }],
    ],
    [
      'the create has a second command',
      [dropOld, { ...createUnique, execute: [...createUnique.execute, ...createUnique.execute] }],
    ],
    [
      'the drop has a second command',
      [{ ...dropOld, execute: [...dropOld.execute, ...dropOld.execute] }, createUnique],
    ],
  ])('stops when %s', async (_name, operations) => {
    expect(await runWithUniqueIndex(operations)).toMatchObject({
      outcome: { code: 'MIGRATION.PRECHECK_FAILED' },
      ddl: [],
    });
  });

  it.each([
    ['after-checks', { postchecks: false }],
    ['skipping', { idempotencyChecks: false }],
  ])('stops where the caller has turned off %s', async (_name, checks) => {
    expect(await runWithUniqueIndex([dropOld, createUnique], checks)).toEqual(stopsAtDrop);
  });
});
