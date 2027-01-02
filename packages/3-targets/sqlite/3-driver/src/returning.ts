const QUOTED_COMMENTED_OR_PLACEHOLDER =
  /'[^']*'|"[^"]*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\?\d*/g;
const RETURNING_KEYWORD = /(?<![\w$:@#\u0080-\uffff])returning(?![\w$\u0080-\uffff])/i;

/**
 * Whether the statement is a write that returns rows. SQLite counts such a write as running until its last row is read, and refuses `SAVEPOINT`, `RELEASE` and `COMMIT` until then, so its rows are read at once. It holds all of them in memory anyway, because it makes every change before it returns the first row. A write returns rows only through the keyword `RETURNING`, and SQLite accepts that word as nothing else unless it is quoted.
 */
export function returnsRowsOfWrite(sql: string): boolean {
  return (
    /returning/i.test(sql) &&
    RETURNING_KEYWORD.test(sql.replace(QUOTED_COMMENTED_OR_PLACEHOLDER, ' '))
  );
}
