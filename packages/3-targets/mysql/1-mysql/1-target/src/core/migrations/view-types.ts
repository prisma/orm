import { pslTypeOfReported } from '@internal/family-sql/psl-build';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import {
  assembleAuthoringContributions,
  extractCodecLookup,
} from '@internal/framework-components/control';
import { printSqlExpressionLiteral } from '@internal/sql-contract/sql-expression';
import {
  type ReportedSqlType,
  type SqlSchemaIRNode,
  SqlViewColumnIR,
  SqlViewIR,
} from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { mysqlDecimal } from '../data-types';
import { isUnknownViewState } from '../server-errors';

type FieldTypeContext = Parameters<typeof pslTypeOfReported>[1];

function schemaNode(node: SchemaDiffIssue['expected']): SqlSchemaIRNode | undefined {
  return node === undefined
    ? undefined
    : blindCast<SqlSchemaIRNode, 'every MySQL diff-tree node is a SqlSchemaIRNode'>(node);
}

export function isViewIssue(issue: SchemaDiffIssue): boolean {
  const node = schemaNode(issue.expected ?? issue.actual);
  return node !== undefined && (SqlViewIR.is(node) || SqlViewColumnIR.is(node));
}

function viewColumnOf(node: SchemaDiffIssue['expected']): SqlViewColumnIR | undefined {
  const found = schemaNode(node);
  return found !== undefined && SqlViewColumnIR.is(found) ? found : undefined;
}

function viewOf(node: SchemaDiffIssue['expected']): SqlViewIR | undefined {
  const found = schemaNode(node);
  return found !== undefined && SqlViewIR.is(found) ? found : undefined;
}

/** What a view needs that the server didn't let Prisma look at. Nothing is known to be wrong with it, so nobody should drop it. */
function withUnknownStateAdvice(issue: SchemaDiffIssue): SchemaDiffIssue {
  const view = viewOf(issue.actual);
  const { explanation } = issue;
  return view?.unreadable === undefined ||
    explanation === undefined ||
    !isUnknownViewState(view.unreadable)
    ? issue
    : {
        ...issue,
        explanation: {
          ...explanation,
          text: `${view.unreadable}: "${view.name}". Prisma has the server prepare a SELECT from each declared view, without running it. Give the user that Prisma connects as the right to SELECT from the view and, if the server has reached max_prepared_stmt_count, raise that; then run the command again.`,
        },
      };
}

/** The issues with what MySQL and MariaDB need to settle those about views. */
export function withMysqlViewAdvice(
  issues: readonly SchemaDiffIssue[],
  components: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>,
): readonly SchemaDiffIssue[] {
  return withTypeAdvice(issues.map(withUnknownStateAdvice), components);
}

/**
 * Adds to each issue about the type of a view's column the field type that states what the view returns. It names no cast: on MySQL and MariaDB each one can change a value without an error.
 */
function withTypeAdvice(
  issues: readonly SchemaDiffIssue[],
  components: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>,
): readonly SchemaDiffIssue[] {
  if (!issues.some(({ actual }) => viewColumnOf(actual) !== undefined)) return issues;
  const context = fieldTypeContext(components);
  return issues.map((issue) => {
    const { explanation } = issue;
    const actual = viewColumnOf(issue.actual);
    if (
      issue.expected === undefined ||
      actual?.reportedType === undefined ||
      explanation === undefined
    ) {
      return issue;
    }
    const text = `${explanation.text} Either give the field the type the view returns, ${fieldTypeOf(actual, actual.reportedType, context)}, which can change the values your code gets, or change the view's SQL to return the declared type. Take care with a cast there: it can round or cut a value without an error. \`db update\` doesn't change views.`;
    return { ...issue, explanation: { ...explanation, text } };
  });
}

function fieldTypeContext(
  components: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>,
): FieldTypeContext {
  const codecLookup = extractCodecLookup(components);
  const { support } = assembleDataTypeSupport(
    components,
    (codecId) => codecLookup.descriptorFor(codecId)?.dataType,
  );
  return {
    codecLookup,
    dataTypes: support,
    authoringContributions: assembleAuthoringContributions(components, support.entries),
  };
}

const ENUM = /^enum\((.*)\)$/is;

function fieldTypeOf(
  { storedType }: SqlViewColumnIR,
  reported: ReportedSqlType,
  context: FieldTypeContext,
): string {
  const members = ENUM.exec(reported.text)?.[1];
  if (members !== undefined) return `an enum with the members ${members}, in this order`;
  const call = pslTypeOfReported(reported, context);
  if (call !== undefined) {
    const args = call.args.map(({ name, text }) =>
      name === undefined ? text : `${name}: ${text}`,
    );
    return `${call.path.join('.')}${args.length === 0 ? '' : `(${args.join(', ')})`}`;
  }
  // A decimal whose digits no field can state, such as MariaDB's decimal(65,34).
  return storedType?.id === mysqlDecimal.id
    ? 'NumericBigNumber'
    : `Raw(${printSqlExpressionLiteral(reported.text)})`;
}
