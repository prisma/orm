import {
  diagnosticSource,
  nodePslSpan,
  type PslDiagnostic,
  type ResolvedAttribute,
} from '@internal/psl-parser';
import {
  ArrayLiteralAst,
  type ExpressionAst,
  FunctionCallAst,
  type PslSources,
  printSyntax,
} from '@internal/psl-parser/syntax';

export const PSL_CONSTRAINT_SORT_UNSUPPORTED = 'PSL_CONSTRAINT_SORT_UNSUPPORTED';

const NO_COLUMN_ORDER = 'a primary key or unique constraint has no column order.';

function writtenText(expression: ExpressionAst): string {
  return printSyntax(expression.syntax).trim();
}

function sortCallOf(expression: ExpressionAst): FunctionCallAst | undefined {
  const call = FunctionCallAst.cast(expression.syntax);
  return call !== undefined && call.path().join('.') === 'sort' ? call : undefined;
}

function sortedFieldText(call: FunctionCallAst): string {
  for (const arg of call.args()) {
    const value = arg.value();
    if (arg.name() === undefined && value !== undefined) return writtenText(value);
  }
  return writtenText(call);
}

export function modelConstraintSortDiagnostics(
  attribute: ResolvedAttribute,
  sources: PslSources,
): readonly PslDiagnostic[] {
  const label = `@@${attribute.name}`;
  const fieldsArg = attribute.args.find((arg) => arg.kind === 'positional');
  const list =
    fieldsArg?.expression === undefined
      ? undefined
      : ArrayLiteralAst.cast(fieldsArg.expression.syntax);
  if (list === undefined) return [];
  const elements = [...list.elements()];
  const sortCalls = elements.flatMap((element) => {
    const call = sortCallOf(element);
    return call === undefined ? [] : [call];
  });
  if (sortCalls.length === 0) return [];
  const indexFields = `[${elements.map(writtenText).join(', ')}]`;
  const plainFields = `[${elements
    .map((element) => {
      const call = sortCallOf(element);
      return call === undefined ? writtenText(element) : sortedFieldText(call);
    })
    .join(', ')}]`;
  const advice =
    attribute.name === 'id'
      ? `Write the primary key as \`@@id(${plainFields})\`, and for an index with ordered columns add \`@@index(${indexFields}, unique: true)\`.`
      : `For a unique index with ordered columns, write \`@@index(${indexFields}, unique: true)\`.`;
  const source = diagnosticSource(sources, attribute.node.syntax);
  return sortCalls.map((call) => ({
    code: PSL_CONSTRAINT_SORT_UNSUPPORTED,
    message: `\`${writtenText(call)}\` cannot be written in \`${label}\`: ${NO_COLUMN_ORDER} ${advice}`,
    ...source.at(nodePslSpan(call.syntax, sources)),
  }));
}

export function fieldConstraintSortDiagnostics(
  attribute: ResolvedAttribute,
  fieldName: string,
  sources: PslSources,
): readonly PslDiagnostic[] {
  const sortArg = attribute.args.find((arg) => arg.kind === 'named' && arg.name === 'sort');
  if (sortArg === undefined) return [];
  const label = `@${attribute.name}`;
  const index = `@@index([sort(${fieldName}, ${sortArg.value})], unique: true)`;
  const advice =
    attribute.name === 'id'
      ? `Write the primary key as \`@id\`, and for an index with an ordered column add \`${index}\`.`
      : `For a unique index with an ordered column, write \`${index}\`.`;
  return [
    {
      code: PSL_CONSTRAINT_SORT_UNSUPPORTED,
      message: `\`sort: ${sortArg.value}\` cannot be written in \`${label}\`: ${NO_COLUMN_ORDER} ${advice}`,
      ...diagnosticSource(sources, attribute.node.syntax).at(sortArg.span),
    },
  ];
}
