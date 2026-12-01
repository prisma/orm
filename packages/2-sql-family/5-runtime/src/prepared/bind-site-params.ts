import type { AnyExpression as AstExpression, CodecRef } from '@internal/sql-relational-core/ast';
import { PreparedParamRef } from '@internal/sql-relational-core/ast';
import type { Expression, ScopeField } from '@internal/sql-relational-core/expression';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { BindSiteParams, Declaration, ParamSpec } from './types';

interface NormalizedSpec {
  readonly codec: CodecRef;
  readonly nullable: boolean;
  readonly elementNullable: boolean | undefined;
}

function normalizeSpec(spec: ParamSpec): NormalizedSpec {
  if (typeof spec === 'string') {
    return { codec: { codecId: spec }, nullable: false, elementNullable: undefined };
  }
  const codec: CodecRef = {
    codecId: spec.codecId,
    ...ifDefined('typeParams', spec.typeParams),
    ...ifDefined('many', spec.many === undefined ? undefined : true),
  };
  return {
    codec,
    nullable: spec.nullable === true,
    elementNullable: spec.many?.elementNullable,
  };
}

function returnTypeOf({ codec, nullable, elementNullable }: NormalizedSpec): ScopeField {
  if (elementNullable === undefined) return { codecId: codec.codecId, nullable };
  return { codecId: codec.codecId, nullable, many: true, elementNullable };
}

class BindSiteExpression implements Expression<ScopeField> {
  readonly returnType: ScopeField;
  readonly #ast: AstExpression;
  constructor(ref: PreparedParamRef, returnType: ScopeField) {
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
    const { codec, nullable, elementNullable } = normalized;
    const ref = PreparedParamRef.of(name, codec, nullable, elementNullable === true);
    params[name] = new BindSiteExpression(ref, returnTypeOf(normalized));
  }
  return blindCast<
    BindSiteParams<D>,
    'Each declaration key is mapped to its declared codec identity and nullability above'
  >(Object.freeze(params));
}
