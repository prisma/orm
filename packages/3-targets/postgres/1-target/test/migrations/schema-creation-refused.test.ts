import { describe, expect, it } from 'vitest';
import ops from '../../migrations/20261126T1200_create_prisma_tables/ops.json' with {
  type: 'json',
};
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
      'permission denied for database postgres. Creating schema "prisma" needs the CREATE privilege on the database, which the role that runs this command does not have. Either have a role that has that privilege run CREATE SCHEMA "prisma" AUTHORIZATION <migrating role>; that role must be a member of <migrating role>, which the owner of the database becomes with GRANT <migrating role> TO <owner>. Or grant the privilege with GRANT CREATE ON DATABASE <database> TO <migrating role>. Then run the command again.',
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

describe('whether creating the schema by hand makes the runner skip the operation', () => {
  const schemaExists = {
    sql: 'SELECT to_regnamespace($1) IS NOT NULL AS "result"',
    params: ['billing'],
  };
  const createSchema = {
    execute: [{ sql: 'CREATE SCHEMA IF NOT EXISTS "billing"' }],
    postcheck: [schemaExists],
  };

  it("does for the operation of Prisma's own migration that creates schema prisma", () => {
    const operation = ops.find(({ id }) => id === '_prisma.create-schema');

    expect(operation && skippedOnceSchemaExists(operation, true)).toBe(true);
  });

  it('does not when the run does not skip operations whose postcheck holds', () => {
    expect(skippedOnceSchemaExists(createSchema, true)).toBe(true);
    expect(skippedOnceSchemaExists(createSchema, false)).toBe(false);
  });

  it.each([
    ['no postcheck', []],
    [
      'a postcheck of something else',
      [{ sql: "SELECT has_database_privilege(current_database(), 'CREATE')" }],
    ],
    ['a second postcheck', [schemaExists, { sql: 'SELECT false' }]],
    ['a postcheck of another schema', [{ ...schemaExists, params: ['sales'] }]],
  ])('does not with %s', (_, postcheck) => {
    expect(skippedOnceSchemaExists({ ...createSchema, postcheck }, true)).toBe(false);
  });

  it('does not when the operation has another step, which the skip would leave out', () => {
    const execute = [...createSchema.execute, { sql: 'CREATE TABLE "billing"."invoice" ()' }];

    expect(skippedOnceSchemaExists({ ...createSchema, execute }, true)).toBe(false);
  });

  it('does not for a name PostgreSQL reads as another when it is not quoted', () => {
    expect(
      skippedOnceSchemaExists(
        {
          execute: [{ sql: 'CREATE SCHEMA "Billing"' }],
          postcheck: [{ ...schemaExists, params: ['Billing'] }],
        },
        true,
      ),
    ).toBe(false);
  });
});
