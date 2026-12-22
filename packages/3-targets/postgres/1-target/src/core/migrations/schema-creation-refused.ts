/** Postgres's error code for a statement the role lacks a privilege for. */
const INSUFFICIENT_PRIVILEGE = '42501';

const CREATE_SCHEMA = /^CREATE SCHEMA (?:IF NOT EXISTS )?("(?:[^"]|"")+")$/;

/**
 * The explanation of a failed step that creates a schema the role may not create, which needs the CREATE privilege on the database; undefined for any other failure. PostgreSQL checks that privilege even when the schema exists, so a schema created for the role helps only when the runner skips the operation once the schema exists.
 */
export function schemaCreationRefusedWhy(failure: {
  readonly sql: string;
  readonly sqlState: string | undefined;
  readonly message: string;
  readonly skippedOnceSchemaExists: boolean;
}): string | undefined {
  const schema = CREATE_SCHEMA.exec(failure.sql)?.[1];
  if (failure.sqlState !== INSUFFICIENT_PRIVILEGE || schema === undefined) return undefined;
  const grant = 'GRANT CREATE ON DATABASE <database> TO <migrating role>';
  const fix = failure.skippedOnceSchemaExists
    ? `Have a role that has it and is a member of the role that runs this command, such as the owner of the database after GRANT <migrating role> TO <owner>, create the schema for that role with CREATE SCHEMA ${schema} AUTHORIZATION <migrating role>, or grant the privilege with ${grant}, then run the command again.`
    : `Grant it with ${grant}, or run the command as a role that has it, such as the owner of the database, then run the command again.`;
  return `${failure.message}. Creating schema ${schema} needs the CREATE privilege on the database, which the role that runs this command does not have. ${fix}`;
}

/**
 * Whether the runner skips the operation once the schema its `CREATE SCHEMA` step creates exists: it skips an operation whose postcheck already holds, and an operation whose only step creates a schema has a postcheck only to say the schema exists.
 */
export function skippedOnceSchemaExists(
  operation: { readonly execute: readonly unknown[]; readonly postcheck: readonly unknown[] },
  skipsOperationsWhosePostcheckHolds: boolean,
): boolean {
  return (
    skipsOperationsWhosePostcheckHolds &&
    operation.execute.length === 1 &&
    operation.postcheck.length > 0
  );
}
