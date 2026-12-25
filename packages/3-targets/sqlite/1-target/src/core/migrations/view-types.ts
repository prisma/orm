import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { printSqlExpressionLiteral } from '@internal/sql-contract/sql-expression';
import {
  SqlSchemaIR,
  type SqlSchemaIRNode,
  SqlViewColumnIR,
  SqlViewIR,
} from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { sqliteBlob, sqliteInteger, sqliteReal, sqliteText } from '../data-types';

function schemaNode(node: SchemaDiffIssue['expected']): SqlSchemaIRNode | undefined {
  return node === undefined
    ? undefined
    : blindCast<SqlSchemaIRNode, 'every SQLite diff-tree node is a SqlSchemaIRNode'>(node);
}

export function isViewIssue(issue: SchemaDiffIssue): boolean {
  const node = schemaNode(issue.expected ?? issue.actual);
  return node !== undefined && (SqlViewIR.is(node) || SqlViewColumnIR.is(node));
}

function viewColumnOf(node: SchemaDiffIssue['expected']): SqlViewColumnIR | undefined {
  const found = schemaNode(node);
  return found !== undefined && SqlViewColumnIR.is(found) ? found : undefined;
}

/** The types a cast in a view's SQL makes SQLite report, by their data type. */
const CAST_TYPES: ReadonlyMap<string, string> = new Map([
  [sqliteInteger.id, 'integer'],
  [sqliteReal.id, 'real'],
  [sqliteText.id, 'text'],
  [sqliteBlob.id, 'blob'],
]);

/** A field type that a schema can give a column of each type. SQLite stores several in one type, such as `DateTime` and `Decimal` as text. */
const FIELD_TYPES: ReadonlyMap<string, string> = new Map([
  [sqliteInteger.id, 'Int or BigInt'],
  [sqliteReal.id, 'Float'],
  [sqliteText.id, 'String'],
  [sqliteBlob.id, 'Bytes'],
]);

function castTo(column: SqlViewColumnIR): string | undefined {
  const type = column.storedType && CAST_TYPES.get(column.storedType.id);
  return type === undefined ? undefined : `cast(<expression> as ${type})`;
}

/**
 * The live tree with the types of view columns that SQLite really reports, and a notice for each view with a column that has none and whose type a cast would settle. SQLite reports `BLOB` for a column declared as one, and also for a view's column that has no type, such as one that a `UNION` of two types gives. So `BLOB` counts as a type only against a declared one.
 */
export function sqliteViewTypes(
  expected: SqlSchemaIR,
  actual: SqlSchemaIR,
): { readonly actual: SqlSchemaIR; readonly notices: readonly SchemaDiffIssue[] } {
  if (expected.views === undefined || actual.views === undefined) return { actual, notices: [] };
  const declaredViews = expected.views;
  const views = Object.fromEntries(
    Object.entries(actual.views).map(([name, view]) => {
      const declared = Object.hasOwn(declaredViews, name) ? declaredViews[name] : undefined;
      return [name, declared === undefined ? view : withKnownTypes(declared, view)];
    }),
  );
  return {
    actual: new SqlSchemaIR({
      tables: actual.tables,
      views,
      ...ifDefined('annotations', actual.annotations),
      databaseVersionText: actual.databaseVersionText,
      ...ifDefined('derivedFrom', actual.derivedFrom),
    }),
    notices: Object.entries(declaredViews).flatMap(([name, declared]) => {
      const live = Object.hasOwn(views, name) ? views[name] : undefined;
      return live === undefined ? [] : untypedColumnsNotice(declared, live);
    }),
  };
}

function withKnownTypes(declared: SqlViewIR, live: SqlViewIR): SqlViewIR {
  const unknown = Object.values(live.columns).filter(
    (column) =>
      column.storedType?.id === sqliteBlob.id &&
      Object.hasOwn(declared.columns, column.name) &&
      declared.columns[column.name]?.typeText.toLowerCase() !== column.typeText,
  );
  if (unknown.length === 0) return live;
  return new SqlViewIR({
    name: live.name,
    columns: {
      ...live.columns,
      ...Object.fromEntries(
        unknown.map(({ name }) => [name, new SqlViewColumnIR({ name, typeText: '' })]),
      ),
    },
    ...ifDefined('occupiedBy', live.occupiedBy),
    ...ifDefined('unreadable', live.unreadable),
  });
}

function untypedColumnsNotice(declared: SqlViewIR, live: SqlViewIR): readonly SchemaDiffIssue[] {
  const casts = Object.values(declared.columns).flatMap((column) => {
    const cast = castTo(column);
    const reported = Object.hasOwn(live.columns, column.name)
      ? live.columns[column.name]
      : undefined;
    return cast === undefined || reported?.typeText !== ''
      ? []
      : [{ column: `"${column.name}"`, cast }];
  });
  if (casts.length === 0) return [];
  const [it, them] = casts.length === 1 ? ['it exists', 'its type'] : ['they exist', 'their types'];
  return [
    {
      path: ['database', live.id],
      expected: declared,
      actual: live,
      explanation: {
        text: `SQLite reports no type for ${casts.map(({ column }) => column).join(', ')}, so Prisma checked only that ${it}. To have ${them} checked, write a cast in the view's SQL: ${casts.map(({ column, cast }) => `${cast} for ${column}`).join(', ')}.`,
        cause: 'differs',
      },
    },
  ];
}

const ONE_STATEMENT =
  'If a migration has that SQL already, check that each string of the step holds one statement: on SQLite, Prisma runs only the first statement of a string.';

/** Adds to each issue about a view what SQLite needs to settle it: for a type, a field type that matches what the view returns and the SQL that returns the declared one; for a missing view, how a migration writes several statements. */
export function withSqliteViewAdvice(
  issues: readonly SchemaDiffIssue[],
): readonly SchemaDiffIssue[] {
  return issues.map((issue) => {
    const { explanation } = issue;
    const advice = adviceFor(issue);
    return explanation === undefined || advice === undefined
      ? issue
      : { ...issue, explanation: { ...explanation, text: `${explanation.text} ${advice}` } };
  });
}

function adviceFor(issue: SchemaDiffIssue): string | undefined {
  const expected = schemaNode(issue.expected);
  if (expected === undefined) return undefined;
  if (SqlViewIR.is(expected)) return issue.actual === undefined ? ONE_STATEMENT : undefined;
  if (!SqlViewColumnIR.is(expected)) return undefined;
  const actual = viewColumnOf(issue.actual);
  return actual?.reportedType === undefined
    ? undefined
    : typeAdvice(expected, actual, actual.reportedType.text);
}

function typeAdvice(declared: SqlViewColumnIR, actual: SqlViewColumnIR, reported: string): string {
  const cast = castTo(declared);
  const example = cast === undefined ? '' : `, for example with a cast: ${cast}`;
  const fieldType =
    (actual.storedType && FIELD_TYPES.get(actual.storedType.id)) ??
    `Raw(${printSqlExpressionLiteral(reported)})`;
  return `Either give the field a type that matches what the view returns, such as ${fieldType}, which can change the values your code gets, or change the view's SQL to return the declared type${example}. \`db update\` doesn't change views.`;
}
