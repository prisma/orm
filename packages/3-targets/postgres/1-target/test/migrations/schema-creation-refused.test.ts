import { describe, expect, it } from 'vitest';
import {
  schemaCreationRefusedWhy,
  skippedOnceSchemaExists,
} from '../../src/core/migrations/schema-creation-refused';

const refused = {
  sql: 'CREATE SCHEMA IF NOT EXISTS "prisma"',
  sqlState: '42501',
  message: 'permission denied for database postgres',
};

describe('the explanation of a refused CREATE SCHEMA', () => {
  it('offers creating the schema for the role when the runner skips the operation once the schema exists', () => {
    expect(schemaCreationRefusedWhy({ ...refused, skippedOnceSchemaExists: true })).toBe(
      'permission denied for database postgres. Creating schema "prisma" needs the CREATE privilege on the database, which the role that runs this command does not have. Have a role that has it and is a member of the role that runs this command, such as the owner of the database after GRANT <migrating role> TO <owner>, create the schema for that role with CREATE SCHEMA "prisma" AUTHORIZATION <migrating role>, or grant the privilege with GRANT CREATE ON DATABASE <database> TO <migrating role>, then run the command again.',
    );
  });

  it('offers only the grant when the operation runs again once the schema exists', () => {
    expect(
      schemaCreationRefusedWhy({
        ...refused,
        sql: 'CREATE SCHEMA IF NOT EXISTS "billing"',
        skippedOnceSchemaExists: false,
      }),
    ).toBe(
      'permission denied for database postgres. Creating schema "billing" needs the CREATE privilege on the database, which the role that runs this command does not have. Grant it with GRANT CREATE ON DATABASE <database> TO <migrating role>, or run the command as a role that has it, such as the owner of the database, then run the command again.',
    );
  });

  it('leaves any other failure to the database message', () => {
    expect(
      schemaCreationRefusedWhy({ ...refused, sqlState: '42P06', skippedOnceSchemaExists: true }),
    ).toBeUndefined();
    expect(
      schemaCreationRefusedWhy({
        ...refused,
        sql: 'CREATE TABLE "prisma"."config" ()',
        skippedOnceSchemaExists: true,
      }),
    ).toBeUndefined();
  });
});

describe('whether the runner skips a CREATE SCHEMA operation once the schema exists', () => {
  const createSchema = { execute: ['CREATE SCHEMA'], postcheck: ['schema exists'] };

  it('does when its only step creates the schema and it has a postcheck the runner checks first', () => {
    expect(skippedOnceSchemaExists(createSchema, true)).toBe(true);
  });

  it('does not when the operation has other steps, whose postcheck checks more than the schema', () => {
    expect(
      skippedOnceSchemaExists(
        { ...createSchema, execute: ['CREATE SCHEMA', 'CREATE TABLE'] },
        true,
      ),
    ).toBe(false);
  });

  it('does not without a postcheck, or when the run does not skip operations whose postcheck holds', () => {
    expect(skippedOnceSchemaExists({ ...createSchema, postcheck: [] }, true)).toBe(false);
    expect(skippedOnceSchemaExists(createSchema, false)).toBe(false);
  });
});
