import { type StructuredError, structuredError } from '@internal/utils/structured-error';
import type { Scope } from '../scope';

function tablesWithColumn(scope: Scope, column: string): string[] {
  return Object.entries(scope.namespaces)
    .filter(([, fields]) => Object.hasOwn(fields, column))
    .map(([table]) => table);
}

export function columnScopeError(
  scope: Scope,
  column: string,
  method: string | undefined,
): StructuredError {
  const tables = tablesWithColumn(scope, column);
  if (tables.length < 2) {
    const where = method === undefined ? '' : ` for ${method}`;
    return structuredError('ORM.COLUMN_UNKNOWN', `Column "${column}" not found in scope${where}`, {
      meta: { column },
    });
  }
  const where = method === undefined ? '' : ` in ${method}`;
  const tablePlaceholder = tables.every(isIdentifier) ? '.<table>' : "['<table>']";
  const tableRead = `(f) => f${tablePlaceholder}${propertyAccess(column)}`;
  const suggestion =
    method === undefined
      ? `select(${stringLiteral(column)}, ${tableRead})`
      : `${method}(${tableRead})`;
  const restOfCall =
    method === 'orderBy'
      ? 'keep its options'
      : `name any other columns in a separate ${method ?? 'select'} call`;
  return structuredError(
    'ORM.COLUMN_AMBIGUOUS',
    `Column "${column}"${where} is in more than one joined table (${tables.join(', ')})`,
    {
      nextActions: [
        {
          kind: 'user-choice',
          label: `Name the table the column comes from (${listOfAlternatives(tables)}); ${restOfCall}: ${suggestion}`,
        },
      ],
      meta: { column, candidates: tables },
    },
  );
}

function isIdentifier(name: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(name);
}

function stringLiteral(value: string): string {
  return `'${value.replace(/['\\]/g, '\\$&').replace(/[\n\r\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}'`;
}

function propertyAccess(name: string): string {
  return isIdentifier(name) ? `.${name}` : `[${stringLiteral(name)}]`;
}

function listOfAlternatives(names: readonly string[]): string {
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/** The error for `f.<column>` in a callback when no table in scope, or more than one, has the column. */
export function fieldReadError(scope: Scope, column: string): StructuredError {
  const candidates = tablesWithColumn(scope, column);
  if (candidates.length < 2) {
    return structuredError(
      'ORM.COLUMN_UNKNOWN',
      `Column "${column}" not found in scope (tables: ${Object.keys(scope.namespaces).join(', ')})`,
      { meta: { column } },
    );
  }
  const reads = candidates.map((table) => `f${propertyAccess(table)}${propertyAccess(column)}`);
  return structuredError(
    'ORM.COLUMN_AMBIGUOUS',
    `Column "${column}" is in more than one joined table (${candidates.join(', ')})`,
    {
      nextActions: [
        {
          kind: 'user-choice',
          label: `Name the table the column comes from: ${listOfAlternatives(reads)}`,
        },
      ],
      meta: { column, candidates },
    },
  );
}

/** The error for `f.<table>.<column>` in a callback when the table has no such column. */
export function tableFieldReadError(table: string, column: string): StructuredError {
  return structuredError('ORM.COLUMN_UNKNOWN', `Column "${column}" not found in table "${table}"`, {
    meta: { column },
  });
}
