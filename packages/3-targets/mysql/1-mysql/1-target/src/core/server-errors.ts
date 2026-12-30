const ER_NO_SUCH_TABLE = 1146;
const ER_TABLEACCESS_DENIED_ERROR = 1142;

/** The server's error number of a failed statement, which the MySQL driver keeps on the error it reports or on that error's cause. */
function serverErrorNumber(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined;
  const own: unknown = Reflect.get(error, 'errno');
  if (own !== undefined) return own;
  const cause: unknown = Reflect.get(error, 'cause');
  return typeof cause === 'object' && cause !== null ? Reflect.get(cause, 'errno') : undefined;
}

/** Whether `error` is the server's answer that a table a statement names does not exist. A role without a grant on a table is refused instead, whether or not it exists. */
export function isNoSuchTableError(error: unknown): boolean {
  return serverErrorNumber(error) === ER_NO_SUCH_TABLE;
}

/** Whether `error` is the server refusing the role access to a table, rather than, say, a lost connection. */
export function isTableAccessRefusal(error: unknown): boolean {
  return serverErrorNumber(error) === ER_TABLEACCESS_DENIED_ERROR;
}

/** What the server answers when a table, column, index or constraint a statement names is missing, or is there already. */
const SCHEMA_NOT_AS_EXPECTED: ReadonlySet<unknown> = new Set([
  1050, // ER_TABLE_EXISTS_ERROR
  1051, // ER_BAD_TABLE_ERROR
  1054, // ER_BAD_FIELD_ERROR
  1060, // ER_DUP_FIELDNAME
  1061, // ER_DUP_KEYNAME
  1072, // ER_KEY_COLUMN_DOES_NOT_EXITS
  1091, // ER_CANT_DROP_FIELD_OR_KEY
  ER_NO_SUCH_TABLE,
  1824, // ER_FK_CANNOT_OPEN_PARENT
  1826, // ER_FK_DUP_NAME
]);

/** Whether `error` holds the server's answer to a statement, which then changed nothing. Without one, such as after a lost connection, the statement may have run. The driver's own errors have numbers from 45000, and those of a socket are negative. */
export function isServerAnswer(error: unknown): boolean {
  const number = serverErrorNumber(error);
  return typeof number === 'number' && number > 0 && (number < 45000 || number >= 46000);
}

/** Whether `error` is the server's answer that the schema is not the one a statement was written for, rather than, say, that the rows do not fit it. */
export function isSchemaNotAsExpectedError(error: unknown): boolean {
  return SCHEMA_NOT_AS_EXPECTED.has(serverErrorNumber(error));
}
