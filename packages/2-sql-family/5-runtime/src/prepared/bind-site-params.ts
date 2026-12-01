import type { AnyExpression as AstExpression, CodecRef } from '@internal/sql-relational-core/ast';
import { PreparedParamRef } from '@internal/sql-relational-core/ast';
import type { Expression, ScopeField } from '@internal/sql-relational-core/expression';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { BindSiteParams, Declaration, ParamSpec } from './types';

interface NormalizedSpec {
  readonly codec: CodecRef;
  readonly nullable: boolean;
  readonly elementNullable: boolean;
}

function normalizeSpec(spec: ParamSpec): NormalizedSpec {
  if (typeof spec === 'string') {
    return { codec: { codecId: spec }, nullable: false, elementNullable: false };
  }
  const codec: CodecRef = {
    codecId: spec.codecId,
    ...ifDefined('typeParams', spec.typeParams),
    ...(spec.many !== undefined ? { many: true } : {}),
  };
  return {
    codec,
    nullable: spec.nullable === true,
    elementNullable: spec.many?.elementNullable === true,
  };
}

/** The return type of a prepared list parameter's bind-site expression. */
export type ListParameterReturnType = ScopeField & {
  readonly many: true;
  readonly elementNullable: boolean;
  readonly codec: CodecRef;
};

type BindSiteReturnType = ScopeField | ListParameterReturnType;

function returnTypeOf({ codec, nullable, elementNullable }: NormalizedSpec): BindSiteReturnType {
  if (codec.many !== true) return { codecId: codec.codecId, nullable };
  return { codecId: codec.codecId, nullable, many: true, elementNullable, codec };
}

/** Whether `expression` is a prepared list parameter declared with `many: { elementNullable: true }`. */
export function listParameterElementsMayBeNull(expression: Expression<ScopeField>): boolean {
  const returnType: ScopeField & Partial<Pick<ListParameterReturnType, 'elementNullable'>> =
    expression.returnType;
  return returnType.many === true && returnType.elementNullable === true;
}

class BindSiteExpression implements Expression<BindSiteReturnType> {
  readonly returnType: BindSiteReturnType;
  readonly #ast: AstExpression;
  constructor(ref: PreparedParamRef, returnType: BindSiteReturnType) {
    this.#ast = ref;
    this.returnType = returnType;
  }
  buildAst(): AstExpression {
    return this.#ast;
  }
}

export function buildBindSiteParams<D extends Declaration>(declaration: D): BindSiteParams<D> {
  const params: Record<string, Expression<ScopeField>> = {};
  for (const [name, spec] of Object.entries(declaration)) {
    const normalized = normalizeSpec(spec);
    const ref = PreparedParamRef.of(name, normalized.codec, normalized.nullable);
    params[name] = new BindSiteExpression(ref, returnTypeOf(normalized));
  }
  return blindCast<
    BindSiteParams<D>,
    'Each declaration key is mapped to its declared codec identity and nullability above'
  >(Object.freeze(params));
}
