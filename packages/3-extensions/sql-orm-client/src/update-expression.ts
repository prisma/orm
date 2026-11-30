import type { AnyExpression } from '@internal/sql-relational-core/ast';
import {
  type Expression,
  isExpression,
  type ScopeField,
} from '@internal/sql-relational-core/expression';

export class UpdateExpression {
  readonly #expression: Expression<ScopeField>;

  constructor(expression: Expression<ScopeField>) {
    this.#expression = expression;
    Object.freeze(this);
  }

  ast(): AnyExpression {
    return this.#expression.buildAst();
  }
}

export function withMarkedExpressions(
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field,
      isExpression(value) ? new UpdateExpression(value) : value,
    ]),
  );
}
