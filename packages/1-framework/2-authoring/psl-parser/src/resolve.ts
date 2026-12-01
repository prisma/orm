import type { PslSpan } from '@internal/framework-components/psl-ast';
import type { NonExhaustive } from '@internal/utils/types';
import type { PslSources } from './source-file';
import type {
  AttributeArgListAst,
  FieldAttributeAst,
  ModelAttributeAst,
} from './syntax/ast/attributes';
import type { AttributeArgAst, ExpressionAst } from './syntax/ast/expressions';
import type { QualifiedNameAst } from './syntax/ast/qualified-name';
import type { TypeAnnotationAst } from './syntax/ast/type-annotation';
import { printSyntax } from './syntax/ast-helpers';
import type { SyntaxNode } from './syntax/red';

export interface ResolvedAttributeArg {
  readonly kind: NonExhaustive<'positional' | 'named'>;
  readonly name?: string;
  readonly value: string;
  readonly expression?: ExpressionAst;
  readonly span: PslSpan;
  /** The argument as the schema writes it; absent for an argument a reader builds. */
  readonly node?: AttributeArgAst;
}

export interface ResolvedAttribute<
  TNode extends FieldAttributeAst | ModelAttributeAst = FieldAttributeAst | ModelAttributeAst,
> {
  readonly name: string;
  readonly args: readonly ResolvedAttributeArg[];
  readonly span: PslSpan;
  readonly node: TNode;
}

export interface ResolvedTypeConstructorCall {
  readonly path: readonly string[];
  readonly args: readonly ResolvedAttributeArg[];
  readonly span: PslSpan;
}

export function readResolvedAttribute<TNode extends FieldAttributeAst | ModelAttributeAst>(
  attribute: TNode,
  sources: PslSources,
): ResolvedAttribute<TNode> {
  return {
    name: attributeName(attribute.name()),
    args: readResolvedArgList(attribute.argList(), sources),
    span: nodePslSpan(attribute.syntax, sources),
    node: attribute,
  };
}

export function readResolvedAttributes<TNode extends FieldAttributeAst | ModelAttributeAst>(
  attributes: Iterable<TNode>,
  sources: PslSources,
): readonly ResolvedAttribute<TNode>[] {
  return Array.from(attributes, (attribute) => readResolvedAttribute(attribute, sources));
}

export function readResolvedConstructorCall(
  annotation: TypeAnnotationAst | undefined,
  sources: PslSources,
): ResolvedTypeConstructorCall | undefined {
  const argList = annotation?.argList();
  if (annotation === undefined || argList === undefined) return undefined;
  return {
    path: annotation.name()?.path() ?? [],
    args: readResolvedArgList(argList, sources),
    span: nodePslSpan(annotation.syntax, sources),
  };
}

function readResolvedArgList(
  argList: AttributeArgListAst | undefined,
  sources: PslSources,
): readonly ResolvedAttributeArg[] {
  if (argList === undefined) return [];
  const args: ResolvedAttributeArg[] = [];
  for (const arg of argList.args()) {
    const name = arg.name()?.name();
    const expression = arg.value();
    args.push({
      kind: name !== undefined ? 'named' : 'positional',
      ...(name !== undefined ? { name } : {}),
      value: renderExpression(expression),
      ...(expression !== undefined ? { expression } : {}),
      span: nodePslSpan(arg.syntax, sources),
      node: arg,
    });
  }
  return args;
}

function attributeName(name: QualifiedNameAst | undefined): string {
  return name?.path().join('.') ?? '';
}

function renderExpression(expression: ExpressionAst | undefined): string {
  if (expression === undefined) return '';
  return printSyntax(expression.syntax).trim();
}

export function nodePslSpan(node: SyntaxNode, sources: PslSources): PslSpan {
  const sourceFile = sources.sourceFileFor(node);
  const start = node.offset;
  const end = start + node.green.textLength;
  return {
    start: sourceFile.offsetToPslPosition(start),
    end: sourceFile.offsetToPslPosition(end),
  };
}

/** Unsupported-top-level-block diagnostics are anchored to the keyword token. */
export function keywordPslSpan(node: SyntaxNode, keyword: string, sources: PslSources): PslSpan {
  const sourceFile = sources.sourceFileFor(node);
  const start = node.offset;
  const end = start + keyword.length;
  return {
    start: sourceFile.offsetToPslPosition(start),
    end: sourceFile.offsetToPslPosition(end),
  };
}
