import type { CodecRef } from '@internal/framework-components/codec';
import type { AnyExpression as AstExpression } from '@internal/sql-relational-core/ast';
import { PreparedParamRef } from '@internal/sql-relational-core/ast';
import type {
  Expression,
  ListScopeField,
  ScopeField,
} from '@internal/sql-relational-core/expression';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { BindSiteParams, Declaration, ParamSpec } from './types';

type NormalizedSpec = Pick<ListScopeField, 'nullable' | 'elementNullable'> & {
  readonly codec: CodecRef;
};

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
type ListParameterReturnType = ListScopeField & { readonly codec: CodecRef };

type BindSiteReturnType = ScopeField | ListParameterReturnType;

function returnTypeOf({ codec, nullable, elementNullable }: NormalizedSpec): BindSiteReturnType {
  if (codec.many !== true) return { codecId: codec.codecId, nullable };
  const list: ListParameterReturnType = {
    codecId: codec.codecId,
    nullable,
    many: true,
    elementNullable,
    codec,
  };
  return list;
}

/** Whether `expression` is a list expression whose elements may be `null`; a list that does not say reads as one whose elements may be. */
export function listParameterElementsMayBeNull(expression: Expression<ScopeField>): boolean {
  const returnType = expression.returnType;
  if (returnType.many !== true) return false;
  return !('elementNullable' in returnType && returnType.elementNullable === false);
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
