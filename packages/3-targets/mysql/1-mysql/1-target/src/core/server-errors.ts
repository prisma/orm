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

const ER_DBACCESS_DENIED_ERROR = 1044;
const ER_COLUMNACCESS_DENIED_ERROR = 1143;
const ER_MAX_PREPARED_STMT_COUNT_REACHED = 1461;

/** The server's answers that say nothing about the view it was asked to read. */
const SAYS_NOTHING_ABOUT_THE_VIEW: ReadonlySet<unknown> = new Set([
  ER_DBACCESS_DENIED_ERROR,
  ER_TABLEACCESS_DENIED_ERROR,
  ER_COLUMNACCESS_DENIED_ERROR,
  ER_MAX_PREPARED_STMT_COUNT_REACHED,
]);

const CANNOT_TELL = ", so Prisma can't tell whether the view works";

/** Why a view can't be read, from the error of a statement that tried: the server's reason, or that the server didn't let Prisma find out. */
export function viewReadFailureReason(error: Error): string {
  const message = error.message.replace(/\.$/, '');
  return SAYS_NOTHING_ABOUT_THE_VIEW.has(serverErrorNumber(error))
    ? `${message}${CANNOT_TELL}`
    : message;
}

/** Whether {@link viewReadFailureReason} says that the server didn't let Prisma find out. */
export function isUnknownViewState(reason: string): boolean {
  return reason.endsWith(CANNOT_TELL);
}
