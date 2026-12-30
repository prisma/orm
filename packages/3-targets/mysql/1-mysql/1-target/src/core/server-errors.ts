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
