import { quoteIdentifier } from '../sql-utils';

function escapedForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whether opaque SQL, such as a check's predicate or an index expression, names the column, quoted
 * or bare. It reads the text, so it may name a column the SQL does not use: dropping and adding
 * such an object again changes nothing.
 */
export function sqlMentionsColumn(sql: string, column: string): boolean {
  const quoted = escapedForPattern(quoteIdentifier(column));
  const bare = escapedForPattern(column);
  return new RegExp(`${quoted}|(?<![\\w$"])${bare}(?![\\w$"])`, 'i').test(sql);
}
