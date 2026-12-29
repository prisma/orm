import type { ResolvedAttribute } from '@internal/psl-parser';
import { IdentifierAst, StringLiteralExprAst } from '@internal/psl-parser/syntax';
import { listElements } from './indexes';

export function stringArgument(attribute: ResolvedAttribute): string | undefined {
  const argument =
    attribute.args.find((arg) => arg.kind === 'positional') ??
    attribute.args.find((arg) => arg.name === 'name');
  const expression = argument?.expression;
  return expression === undefined
    ? undefined
    : StringLiteralExprAst.cast(expression.syntax)?.value();
}

export function identifierList(
  attributeArg: ResolvedAttribute['args'][number],
): readonly string[] | undefined {
  const expression = attributeArg.expression;
  if (expression === undefined) return undefined;
  const names: string[] = [];
  for (const element of listElements(expression)) {
    const name = IdentifierAst.cast(element.syntax)?.name();
    if (name === undefined) return undefined;
    names.push(name);
  }
  return names;
}
