import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { CreateSchemaCall } from '@internal/target-postgres/op-factory-call';
import {
  createPostgresBuiltinDataTypeLookup,
  schemaCreationRefusedWhy,
} from '@internal/target-postgres/test';
import { describe, expect, it } from 'vitest';
import { createTestPostgresControlAdapter } from './helpers/test-control-adapter';

const adapter = createTestPostgresControlAdapter(
  createPostgresBuiltinCodecLookup(),
  createPostgresBuiltinDataTypeLookup(),
);

describe("the CREATE SCHEMA a migration's createSchema runs", () => {
  it('gets the advice for a role that may not create schemas when it is refused', async () => {
    const op = await new CreateSchemaCall('billing').toOp(adapter);
    const [step] = op.execute;

    expect(
      schemaCreationRefusedWhy({
        sql: step?.sql ?? '',
        sqlState: '42501',
        message: 'permission denied for database postgres',
        skippedOnceSchemaExists: op.postcheck.length > 0,
      }),
    ).toContain('Creating schema "billing" needs the CREATE privilege on the database');
  });
});
