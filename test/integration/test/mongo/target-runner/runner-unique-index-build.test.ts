import { MongoCollection } from '@internal/mongo-contract';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { closedSchema, contract, useStatementsDatabase } from './runner-statements-fixtures';

const live = useStatementsDatabase('runner_unique_index_build_test');

describe('MongoMigrationRunner, a new unique field on a collection with documents', () => {
  const users = (
    storageHash: string,
    fields: readonly string[],
    required: readonly string[],
    indexed: readonly string[] = ['code'],
  ) => {
    const schema = closedSchema(fields);
    return contract(
      storageHash,
      { User: { collection: 'users', fields: ['_id', ...fields] } },
      {
        users: new MongoCollection({
          indexes: fields.includes('code')
            ? [
                {
                  name: indexed.map((field) => `${field}_1`).join('_'),
                  keys: indexed.map((field) => ({ field, direction: 1 as const })),
                  unique: true,
                },
              ]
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
      }).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          'Operation index.users.create(code_1) failed: the unique index code_1 cannot be built, because two documents in collection users hold the same value { code: null }',
        why: 'The documents that collide lack "code" or hold null in it, and a document without the field counts as holding null. MongoDB can build the index only when each document has its own value of "code". After a change, run the command again; operations that already ran are skipped. The failed apply changed nothing.',
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'asks for a combination of values when the unique index has several fields',
    async () => {
      await twoUsers();

      const { result } = await live.planAndRun(
        users('from', ['email'], ['email']),
        users('to', ['email', 'code', 'area'], ['email'], ['code', 'area']),
        [],
        [mongoTargetDescriptor],
      );

      if (result.ok) throw new Error('Expected the index build to fail');
      expect(result.failure.why).toContain(
        'only when each document has its own combination of values of "code" and "area".',
      );
      expect(result.failure.nextActions?.map(({ label }) => label)).toEqual([
        'Give each document in collection users its own combination of values of "code" and "area", or remove the duplicates',
        'Once no two documents in collection users hold the same combination of values of "code" and "area", run the command again with all the flags you gave it',
      ]);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
