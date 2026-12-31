import { MongoCollection } from '@internal/mongo-contract';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import type { NextAction } from '@internal/utils/structured-error';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { closedSchema, contract, useStatementsDatabase } from './runner-statements-fixtures';

const live = useStatementsDatabase('runner_unique_index_build_test');

function backfillSteps(steps: readonly NextAction[] | undefined): readonly string[] {
  return (steps ?? []).flatMap(({ label }) => (label.includes('--backfill') ? [label] : []));
}

describe('MongoMigrationRunner, a new unique field on a collection with documents', () => {
  const users = (
    storageHash: string,
    fields: readonly string[],
    required: readonly string[],
    sharedWith: Record<string, { collection: string; fields: string[] }> = {},
    optional: readonly string[] = [],
  ) => {
    const schema = closedSchema(fields);
    return contract(
      storageHash,
      { User: { collection: 'users', fields: ['_id', ...fields], optional }, ...sharedWith },
      {
        users: new MongoCollection({
          indexes: fields.includes('code')
            ? [{ name: 'code_1', keys: [{ field: 'code', direction: 1 as const }], unique: true }]
            : [],
          validator: {
            jsonSchema: { ...schema, required: ['_id', ...required] },
            validationLevel: 'strict',
            validationAction: 'error',
          },
        }),
      },
    );
  };
  const twoUsers = async () => {
    await live.createClosed(
      'users',
      ['email'],
      [],
      [{ email: 'ada@example.com' }, { email: 'bo@example.com' }],
    );
  };

  it(
    'fails a unique index build that meets a duplicate value with its own failure, naming the index and the value',
    async () => {
      await twoUsers();

      const { result } = await live.planAndRun(
        users('from', ['email'], ['email']),
        users('to', ['email', 'code'], ['email']),
        [],
        [mongoTargetDescriptor],
      );

      if (result.ok) throw new Error('Expected the index build to fail');
      expect({
        code: result.failure.code,
        message: result.failure.message,
        why: result.failure.why,
        backfill: backfillSteps(result.failure.nextActions),
      }).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          'Operation index.users.create(code_1) failed: the unique index code_1 cannot be built, because two documents in collection users hold the same value { code: null }',
        why: 'The documents that collide lack "code" or hold null in it, and a document without the field counts as holding null. The index can be built once no two documents hold the same value of the indexed fields. The failed apply changed nothing.',
        backfill: [expect.stringContaining('migration plan, with --backfill User.code')],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names no --backfill when the planner would refuse it, as for a field of a model that shares the collection',
    async () => {
      await twoUsers();
      const admin = { Admin: { collection: 'users', fields: ['_id', 'level'] } };

      const { result } = await live.planAndRun(
        users('from', ['email'], ['email'], admin),
        users('to', ['email', 'code'], ['email'], admin),
        [],
        [mongoTargetDescriptor],
      );

      if (result.ok) throw new Error('Expected the index build to fail');
      expect(result.failure.why).toBe(
        'The documents that collide lack "code" or hold null in it, and a document without the field counts as holding null. The index can be built once no two documents hold the same value of the indexed fields. The failed apply changed nothing.',
      );
      expect(backfillSteps(result.failure.nextActions)).toEqual([]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names no --backfill for an optional field, which the planner refuses to fill',
    async () => {
      await twoUsers();

      const { result } = await live.planAndRun(
        users('from', ['email'], ['email']),
        users('to', ['email', 'code'], ['email'], {}, ['code']),
        [],
        [mongoTargetDescriptor],
      );

      if (result.ok) throw new Error('Expected the index build to fail');
      expect(result.failure.message).toMatch(/hold the same value \{ code: null \}$/);
      expect(backfillSteps(result.failure.nextActions)).toEqual([]);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
