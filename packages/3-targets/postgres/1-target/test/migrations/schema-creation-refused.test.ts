import { describe, expect, it } from 'vitest';
import { schemaCreationRefusedWhy } from '../../src/core/migrations/schema-creation-refused';

const refused = {
  sql: 'CREATE SCHEMA IF NOT EXISTS "prisma"',
  sqlState: '42501',
  message: 'permission denied for database postgres',
};

describe('the explanation of a refused CREATE SCHEMA', () => {
  it('names the schema, the privilege it needs and how to get it', () => {
    expect(schemaCreationRefusedWhy(refused)).toBe(
      'permission denied for database postgres. Creating schema "prisma" needs the CREATE privilege on the database, which the role that runs this command does not have. Grant it with GRANT CREATE ON DATABASE <database> TO <migrating role>, or run this command and every later one as a role that has it, such as the owner of the database. Then run the command again.',
    );
  });

  it('leaves any other failure to the database message', () => {
    expect(schemaCreationRefusedWhy({ ...refused, sqlState: '42P06' })).toBeUndefined();
    expect(
      schemaCreationRefusedWhy({ ...refused, sql: 'CREATE TABLE "prisma"."config" ()' }),
    ).toBeUndefined();
  });
});
