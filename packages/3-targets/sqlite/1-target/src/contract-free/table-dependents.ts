import type { SqlAnnotations } from '@internal/sql-schema-ir/types';
import { InvariantError } from '@internal/utils/invariant-error';
import { type } from 'arktype';

/**
 * A view or trigger whose SQL names a table, as introspection reads it from `sqlite_master` into the
 * table's `sqlite.dependents` annotation. `onTable` marks a trigger on the table itself. `columns`
 * lists the table's columns its SQL names outside a trigger's `UPDATE OF` list, and `updateOf` the
 * columns in that list of a trigger on the table. Both are a text match, so they may name a column
 * the SQL does not use. A schema derived from a contract has none.
 */
export const SqliteTableDependent = type({
  kind: "'view' | 'trigger'",
  name: 'string',
  onTable: 'boolean',
  columns: 'string[]',
  updateOf: 'string[]',
});

export type SqliteTableDependent = typeof SqliteTableDependent.infer;

const SqliteDependentsAnnotation = type({ dependents: SqliteTableDependent.array() });

/** A row of `sqlite_master` for a view or a trigger. */
export interface SqliteSchemaObjectRow {
  readonly type: 'view' | 'trigger';
  readonly name: string;
  readonly tbl_name: string;
  readonly sql: string;
}

/** Whether SQL text names `identifier`, bare or quoted, ignoring case as SQLite does. It may name one the SQL does not use. */
export function sqlNamesIdentifier(sql: string, identifier: string): boolean {
  const pattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = pattern(identifier);
  return new RegExp(
    `"${pattern(identifier.replace(/"/g, '""'))}"|\`${name}\`|\\[${name}\\]|(?<![\\w$])${name}(?![\\w$])`,
    'i',
  ).test(sql);
}

const UPDATE_OF_LIST = /\bUPDATE\s+OF\s+([\s\S]+?)\s+ON\s/i;

/**
 * The views and triggers whose SQL names the table, and the triggers on it, as the table's `sqlite`
 * annotations, for the planner to refuse a drop they would break; `undefined` when there are none.
 */
export function sqliteDependentsAnnotations(
  tableName: string,
  columnNames: readonly string[],
  objects: readonly SqliteSchemaObjectRow[],
): SqlAnnotations | undefined {
  const dependents = objects.flatMap((object): readonly SqliteTableDependent[] => {
    const onTable =
      object.type === 'trigger' && object.tbl_name.toLowerCase() === tableName.toLowerCase();
    if (!onTable && !sqlNamesIdentifier(object.sql, tableName)) return [];
    const updateOfList = onTable ? (UPDATE_OF_LIST.exec(object.sql)?.[1] ?? '') : '';
    const rest = updateOfList === '' ? object.sql : object.sql.replace(UPDATE_OF_LIST, ' ON ');
    return [
      {
        kind: object.type,
        name: object.name,
        onTable,
        columns: columnNames.filter((column) => sqlNamesIdentifier(rest, column)),
        updateOf: columnNames.filter((column) => sqlNamesIdentifier(updateOfList, column)),
      },
    ];
  });
  return dependents.length === 0 ? undefined : { sqlite: { dependents } };
}

function sqliteAnnotation(annotations: SqlAnnotations | undefined): SqlAnnotations | undefined {
  const sqlite = annotations?.['sqlite'];
  return typeof sqlite === 'object' && sqlite !== null && 'dependents' in sqlite
    ? { ...sqlite }
    : undefined;
}

/** The views and triggers a table's annotations list as its dependents, none when it has no such key. */
export function sqliteTableDependents(
  annotations: SqlAnnotations | undefined,
): readonly SqliteTableDependent[] {
  const sqlite = sqliteAnnotation(annotations);
  if (sqlite === undefined) return [];
  const read = SqliteDependentsAnnotation(sqlite);
  if (read instanceof type.errors) {
    throw new InvariantError(
      `A table's "sqlite.dependents" annotation does not have the shape introspection writes: ${read.summary}`,
    );
  }
  return read.dependents;
}

/** `annotations` with the columns each dependent names renamed by `columnName`, as SQLite rewrites them. */
export function withSqliteDependentColumnsRenamed(
  annotations: SqlAnnotations | undefined,
  columnName: (column: string) => string,
): SqlAnnotations | undefined {
  const dependents = sqliteTableDependents(annotations);
  if (dependents.length === 0) return annotations;
  return {
    ...annotations,
    sqlite: {
      ...sqliteAnnotation(annotations),
      dependents: dependents.map((dependent) => ({
        ...dependent,
        columns: dependent.columns.map(columnName),
        updateOf: dependent.updateOf.map(columnName),
      })),
    },
  };
}

/**
 * A check, true when `sqlite_master` holds no trigger that dropping `?2` of table `?1` would lose or
 * break. With `rebuilt`, that is any trigger on the table, which a rebuild drops. Without, it is any
 * trigger on the table or naming it whose SQL names the column: SQLite drops the column in place and
 * leaves such a trigger failing or never firing. Names are matched as text, as introspection does.
 */
export function noTriggerLostByColumnDropSql(rebuilt: boolean): string {
  return `SELECT NOT EXISTS (${triggersLostByColumnDropSql(rebuilt)}) AS "result"`;
}

/** The names of the triggers {@link noTriggerLostByColumnDropSql} finds, in order. */
export function triggersLostByColumnDropSql(rebuilt: boolean): string {
  if (rebuilt) {
    return `SELECT name FROM sqlite_master WHERE type = 'trigger' AND lower(tbl_name) = lower(?1) ORDER BY name`;
  }
  return `WITH RECURSIVE
  words(word) AS (VALUES (lower(?1)), (lower(?2))),
  hits(name, tbl, body, word, pos) AS (
    SELECT t.name, t.tbl_name, lower(t.sql), w.word, instr(lower(t.sql), w.word)
    FROM sqlite_master AS t, words AS w
    WHERE t.type = 'trigger' AND t.sql IS NOT NULL
    UNION ALL
    SELECT name, tbl, body, word, pos + instr(substr(body, pos + 1), word)
    FROM hits
    WHERE pos > 0 AND instr(substr(body, pos + 1), word) > 0
  ),
  named(name, tbl, word) AS (
    SELECT DISTINCT name, tbl, word FROM hits
    WHERE pos > 0
      AND NOT (substr(body, pos - 1, 1) GLOB '[a-z0-9_$]')
      AND NOT (substr(body, pos + length(word), 1) GLOB '[a-z0-9_$]')
  )
SELECT DISTINCT name FROM named AS column_named
WHERE word = lower(?2)
  AND (
    lower(tbl) = lower(?1)
    OR EXISTS (SELECT 1 FROM named AS table_named WHERE table_named.name = column_named.name AND table_named.word = lower(?1))
  )
ORDER BY name`;
}
