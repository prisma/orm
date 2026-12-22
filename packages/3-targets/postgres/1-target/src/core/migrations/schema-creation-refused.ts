/** Postgres's error code for a statement the role lacks a privilege for. */
const INSUFFICIENT_PRIVILEGE = '42501';

const CREATE_SCHEMA = /^CREATE SCHEMA (?:IF NOT EXISTS )?("(?:[^"]|"")+")$/;

/**
 * The explanation of a failed step that creates a schema the role may not create; undefined for any other failure. It does not suggest creating the schema by hand: PostgreSQL checks the CREATE privilege on the database even when the schema exists, and a migration planned from an empty contract creates every schema it names, `public` included.
 */
export function schemaCreationRefusedWhy(failure: {
  readonly sql: string;
  readonly sqlState: string | undefined;
  readonly message: string;
}): string | undefined {
  const schema = CREATE_SCHEMA.exec(failure.sql)?.[1];
  if (failure.sqlState !== INSUFFICIENT_PRIVILEGE || schema === undefined) return undefined;
  return `${failure.message}. Creating schema ${schema} needs the CREATE privilege on the database, which the role that runs this command does not have. Grant it with GRANT CREATE ON DATABASE <database> TO <migrating role>, or run this command and every later one as a role that has it, such as the owner of the database. Then run the command again.`;
}
