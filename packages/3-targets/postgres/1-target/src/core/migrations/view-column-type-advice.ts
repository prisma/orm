import { type PslTypeCall, pslTypeOfReported } from '@internal/family-sql/psl-build';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import { dataTypeParams } from '@internal/framework-components/codec';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type { DiffableNode, SchemaDiffIssue } from '@internal/framework-components/control';
import {
  assembleAuthoringContributions,
  extractCodecLookup,
} from '@internal/framework-components/control';
import { isSqlDataType, renderSqlTypeName } from '@internal/sql-contract/data-type';
import { printSqlExpressionLiteral } from '@internal/sql-contract/sql-expression';
import {
  type ReportedSqlType,
  type SqlSchemaIRNode,
  SqlViewColumnIR,
} from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { pgBit, pgChar } from '../data-types';
import { dataTypeWithoutLength } from '../native-type-normalizer';
import { prisma7FieldTypeOf } from '../prisma7-field-type';

/** What writing a field type in PSL takes. */
type FieldTypeContext = Parameters<typeof pslTypeOfReported>[1];

/**
 * Adds to each issue about a view column's type the two ways to settle it: the field type that states what the view returns, in a Prisma 8 and in a Prisma 7 schema, because a contract doesn't say which of them it came from, and the declared type the view's SQL has to return. The cast is an example: PostgreSQL has none between some types, and none between a list and a single value.
 */
export function withViewColumnTypeAdvice<Node extends DiffableNode>(
  issues: readonly SchemaDiffIssue<Node>[],
  pslContext: FieldTypeContext | undefined,
): readonly SchemaDiffIssue<Node>[] {
  if (pslContext === undefined) return issues;
  return issues.map((issue) => {
    const expected = viewColumnOf(issue.expected);
    const actual = viewColumnOf(issue.actual);
    const { explanation } = issue;
    if (expected === undefined || actual?.reportedType === undefined || !explanation) return issue;
    const advice = typeAdvice(
      expected,
      actual,
      { reported: actual.reportedType, viewSchema: issue.path[1] ?? '' },
      pslContext,
    );
    return { ...issue, explanation: { ...explanation, text: `${explanation.text} ${advice}` } };
  });
}

/** {@link withViewColumnTypeAdvice} for a planner, which has the components of the stack and not the stack. */
export function withViewTypeAdvice<Node extends DiffableNode>(
  issues: readonly SchemaDiffIssue<Node>[],
  components: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>,
): readonly SchemaDiffIssue<Node>[] {
  if (!issues.some(({ actual }) => viewColumnOf(actual)?.reportedType !== undefined)) return issues;
  const codecLookup = extractCodecLookup(components);
  const { support } = assembleDataTypeSupport(
    components,
    (codecId) => codecLookup.descriptorFor(codecId)?.dataType,
  );
  return withViewColumnTypeAdvice(issues, {
    codecLookup,
    dataTypes: support,
    authoringContributions: assembleAuthoringContributions(components, support.entries),
  });
}

function viewColumnOf(node: SchemaDiffIssue['expected']): SqlViewColumnIR | undefined {
  if (node === undefined) return undefined;
  const schemaNode = blindCast<
    SqlSchemaIRNode,
    'every Postgres diff-tree node is a SqlSchemaIRNode'
  >(node);
  return SqlViewColumnIR.is(schemaNode) ? schemaNode : undefined;
}

function typeAdvice(
  expected: SqlViewColumnIR,
  actual: SqlViewColumnIR,
  { reported, viewSchema }: { readonly reported: ReportedSqlType; readonly viewSchema: string },
  pslContext: FieldTypeContext,
): string {
  const list = actual.many === true;
  const prisma8 = prisma8FieldType(reported, list, pslContext);
  const prisma7 = prisma7FieldTypeOf(reported, list, viewSchema);
  const fieldType =
    prisma8 === prisma7
      ? prisma8
      : prisma7 === undefined
        ? `${prisma8} in a Prisma 8 schema (a Prisma 7 schema can't use an enum of another schema than the view's)`
        : `${prisma8} in a Prisma 8 schema or ${prisma7} in a Prisma 7 schema`;
  const declared = castType(expected);
  const otherSql =
    list === (expected.many === true)
      ? `return the declared type, for example with a cast: (<expression>)::${declared}`
      : `return the declared type, ${declared}`;
  return `Either give the field the type the view returns, ${fieldType}, which can change the values your code gets, or change the view's SQL to ${otherSql}. \`db update\` doesn't change views.`;
}

function prisma8FieldType(
  reported: ReportedSqlType,
  list: boolean,
  pslContext: FieldTypeContext,
): string {
  const suffix = list ? '[]' : '';
  const withoutLength = dataTypeWithoutLength(reported);
  if (reported.kind === 'enum') {
    return `pg.enum(...)${suffix} of the native_enum that maps to ${reported.text}`;
  }
  if (withoutLength !== undefined) return `${withoutLength === pgChar ? 'Char' : 'Bit'}${suffix}`;
  const call = pslTypeOfReported(reported, pslContext);
  return call === undefined
    ? `Raw(${printSqlExpressionLiteral(reported.text)})${suffix}`
    : `${typeCallText(call)}${suffix}`;
}

function typeCallText({ path, args }: PslTypeCall): string {
  const name = path.join('.');
  if (args.length === 0) return name;
  const written = args.map(({ name: argument, text }) =>
    argument === undefined ? text : `${argument}: ${text}`,
  );
  return `${name}(${written.join(', ')})`;
}

/** The casts to `character` and `bit` when the author states no length. A cast to the bare name means a length of 1 and would cut the values. */
const CASTS_WITHOUT_LENGTH: ReadonlyMap<string, string> = new Map([
  [pgChar.id, 'bpchar'],
  [pgBit.id, 'bit(<length>)'],
]);

/** The declared type as a cast in SQL writes it. */
function castType(column: SqlViewColumnIR): string {
  const { storedType, storedTypeParams, codecRef } = column;
  const withoutLength =
    storedType !== undefined && storedTypeParams === undefined
      ? CASTS_WITHOUT_LENGTH.get(storedType.id)
      : undefined;
  if (withoutLength !== undefined) return `${withoutLength}${column.many === true ? '[]' : ''}`;
  const named =
    storedType !== undefined && isSqlDataType(storedType) && storedType.sql.claimsKind !== undefined
      ? renderSqlTypeName(
          storedType,
          dataTypeParams(
            storedType,
            blindCast<
              Record<string, unknown> | undefined,
              'a contract column holds its type parameters as an object'
            >(codecRef?.typeParams),
          ),
        )
      : column.typeText;
  return column.many === true ? `${named}[]` : named;
}
