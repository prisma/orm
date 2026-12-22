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
    ? `Either have a role that has that privilege run CREATE SCHEMA ${schema} AUTHORIZATION <migrating role>; that role must be a member of <migrating role>, which the owner of the database becomes with GRANT <migrating role> TO <owner>. Or grant the privilege with ${grant}. Then run the command again.`
    : `Grant it with ${grant}, or run the command as a role that has it, such as the owner of the database, then run the command again.`;
  return `${failure.message}. Creating schema ${schema} needs the CREATE privilege on the database, which the role that runs this command does not have. ${fix}`;
}

interface SqlStep {
  readonly sql: string;
  readonly params?: readonly unknown[];
}

const SCHEMA_EXISTS = 'SELECT to_regnamespace($1) IS NOT NULL AS "result"';

/** A name `to_regnamespace` reads as it is written: it folds the case of any other unquoted name. */
const PLAIN_NAME = /^[a-z_][a-z0-9_]*$/;

/**
 * Whether creating the schema by hand makes the runner skip the operation, with nothing left undone: the operation only creates that schema, and its only postcheck is the one Prisma's own migration uses to say the schema exists. Any other postcheck may need more than the schema, so it does not count.
 */
export function skippedOnceSchemaExists(
  operation: { readonly execute: readonly SqlStep[]; readonly postcheck: readonly SqlStep[] },
  skipsOperationsWhosePostcheckHolds: boolean,
): boolean {
  const [create, ...otherSteps] = operation.execute;
  const [check, ...otherChecks] = operation.postcheck;
  if (create === undefined || check === undefined) return false;
  const [name, ...otherParams] = check.params ?? [];
  return (
    skipsOperationsWhosePostcheckHolds &&
    otherSteps.length === 0 &&
    otherChecks.length === 0 &&
    otherParams.length === 0 &&
    check.sql === SCHEMA_EXISTS &&
    typeof name === 'string' &&
    PLAIN_NAME.test(name) &&
    CREATE_SCHEMA.exec(create.sql)?.[1] === `"${name}"`
  );
}
