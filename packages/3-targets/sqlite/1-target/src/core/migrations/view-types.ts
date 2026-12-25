import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { sqlRawDataType } from '@internal/sql-contract/data-type';
import { printSqlExpressionLiteral } from '@internal/sql-contract/sql-expression';
import {
  SqlSchemaIR,
  type SqlSchemaIRNode,
  SqlViewColumnIR,
  SqlViewIR,
} from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import {
  sqliteBlob,
  sqliteBoolean,
  sqliteDecimal,
  sqliteInteger,
  sqliteReal,
  sqliteText,
} from '../data-types';
import { sqliteCodecDescriptorRegistry } from '../registry';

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

/** The cast that makes SQLite report the declared type and keeps every value the field can read, by the data type of the field. A date, a time or a document has none: its codec also reads values that a cast to text would change, such as the milliseconds Prisma 7 stored. */
const CASTS: ReadonlyMap<string, string> = new Map([
  [sqliteInteger.id, 'integer'],
  [sqliteBoolean.id, 'integer'],
  [sqliteReal.id, 'real'],
  [sqliteText.id, 'text'],
  [sqliteBlob.id, 'blob'],
]);

const DECIMAL_ADVICE =
  'SQLite calculates with floating-point numbers, so a total or another calculation has to be a Float, with cast(<expression> as real). One that the table stores as a number, as in a DECIMAL column, is a Float too. Only where the view passes on unchanged a Decimal that is stored as text, write cast(<expression> as text)';

function dataTypeOf({ codecRef }: SqlViewColumnIR): string | undefined {
  return codecRef === undefined || codecRef.many === true
    ? undefined
    : sqliteCodecDescriptorRegistry.descriptorFor(codecRef.codecId)?.dataType;
}

/** A field type that a schema can give a column of each type. SQLite stores several in one type, such as `DateTime` and `Decimal` as text. */
const FIELD_TYPES: ReadonlyMap<string, string> = new Map([
  [sqliteInteger.id, 'Int or BigInt'],
  [sqliteReal.id, 'Float'],
  [sqliteText.id, 'String'],
  [sqliteBlob.id, 'Bytes'],
]);

function castTo(column: SqlViewColumnIR): string | undefined {
  const type = CASTS.get(dataTypeOf(column) ?? '');
  return type === undefined ? undefined : `cast(<expression> as ${type})`;
}

/**
 * The live tree with the types of view columns that SQLite really reports, and a notice for each view with a column that has none, where the author can settle that. The SQL of an `observed` view is somebody else's. SQLite reports `BLOB` for a column declared as one, and also for a view's column that has no type, such as one that a `UNION` of two types gives. So `BLOB` counts as a type only against a declared one. A tree made from a contract has every type it declares, and stays as it is.
 */
export function sqliteViewTypes(
  expected: SqlSchemaIR,
  actual: SqlSchemaIR,
  isObserved: (view: string) => boolean = () => false,
): { readonly actual: SqlSchemaIR; readonly notices: readonly SchemaDiffIssue[] } {
  if (
    expected.views === undefined ||
    actual.views === undefined ||
    actual.derivedFrom === 'contract'
  ) {
    return { actual, notices: [] };
  }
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
    }),
    notices: Object.entries(declaredViews).flatMap(([name, declared]) => {
      const live = Object.hasOwn(views, name) ? views[name] : undefined;
      return live === undefined || isObserved(name) ? [] : untypedColumnsNotice(declared, live);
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
  const untyped = Object.values(declared.columns).filter(
    ({ name }) => Object.hasOwn(live.columns, name) && live.columns[name]?.typeText === '',
  );
  const casts = untyped.flatMap((column) => {
    const cast = castTo(column);
    return cast === undefined ? [] : [{ name: column.name, cast }];
  });
  const decimals = untyped.filter((column) => dataTypeOf(column) === sqliteDecimal.id);
  const names = [...casts, ...decimals].map(({ name }) => `"${name}"`);
  if (names.length === 0) return [];
  const [exist, their] =
    names.length === 1 ? ['it exists', 'its type'] : ['they exist', 'their types'];
  const advice = [
    ...(casts.length === 0
      ? []
      : [
          `To have ${their} checked, cast in the view's SQL what already gives such values, because a cast converts others: ${casts.map(({ name, cast }) => `${cast} for "${name}"`).join(', ')}.`,
        ]),
    ...(decimals.length === 0
      ? []
      : [`For ${decimals.map(({ name }) => `"${name}"`).join(', ')}: ${DECIMAL_ADVICE}.`]),
  ];
  return [
    {
      path: ['database', live.id],
      expected: declared,
      actual: live,
      explanation: {
        text: `SQLite reports no type for ${names.join(', ')}, so Prisma checked only that ${exist}. ${advice.join(' ')}`,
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
  const fieldType =
    (actual.storedType && FIELD_TYPES.get(actual.storedType.id)) ??
    `Raw(${printSqlExpressionLiteral(reported)})`;
  return `Either give the field a type that matches what the view returns, such as ${fieldType}, which can change the values your code gets, or change the view's SQL to return the declared type${waysToReturn(declared)}. \`db update\` doesn't change views.`;
}

/** How the SQL of a view returns the type of a field, as the end of a sentence. */
function waysToReturn(declared: SqlViewColumnIR): string {
  const cast = castTo(declared);
  if (cast !== undefined) return `, for example with a cast: ${cast}`;
  const dataType = dataTypeOf(declared);
  if (dataType === sqliteDecimal.id) return `. ${DECIMAL_ADVICE}`;
  return dataType === undefined || dataType === sqlRawDataType.id
    ? ''
    : '. If the field can read the values as they are, write +<column> in the view: SQLite reports no type for an expression, and the values stay the same';
}
