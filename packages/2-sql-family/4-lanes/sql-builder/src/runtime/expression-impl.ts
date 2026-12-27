import type { AnyExpression as AstExpression } from '@internal/sql-relational-core/ast';
import type { Expression } from '@internal/sql-relational-core/expression';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { structuredError } from '@internal/utils/structured-error';
import type { ScopeField } from '../scope';

/**
 * An aggregate whose operation lies outside the SQL aggregate alphabet: the expression exists only in its descriptor-lowered form, so only the projection may consume it.
 *
 * Predicate and ordering positions build the plain form through `buildAst()` and are refused at authoring time — the lowered rendering exists to carry the value across the driver boundary, and comparing or sorting by it inside the database would change SQL semantics (a textual rendering compares lexicographically).
 */
export class ProjectionOnlyExpressionImpl<
  T extends ScopeField = ScopeField,
> extends ExpressionImpl<T> {
  private readonly operation: string;

  constructor(operation: string, lowered: AstExpression, returnType: T) {
    super(lowered, returnType, lowered);
    this.operation = operation;
  }

  override buildAst(): AstExpression {
    throw structuredError(
      'ORM.AGGREGATE_PROJECTION_ONLY',
      `Aggregate operation '${this.operation}' is projection-only: it has no plain SQL form for HAVING, ORDER BY, or comparison positions.`,
      {
        why: "An operation outside the SQL aggregate alphabet reaches SQL only through its descriptor's lowering hook — a rendering for the driver boundary. HAVING and ORDER BY compare the value inside the database, where that rendering would change SQL semantics.",
        nextActions: [
          {
            kind: 'user-choice',
            label: `Project '${this.operation}' in a select and filter or order on the projected value, or use an operation from the SQL aggregate alphabet.`,
          },
        ],
        meta: { operation: this.operation },
      },
    );
  }
}

/**
 * The AST to project for an expression: the descriptor-lowered form when the expression carries one, the plain form otherwise. `resolveSelectArgs` calls this where a lane expression becomes a `ProjectionItem` — the one place the value crosses the driver boundary.
 */
export function projectionAstOf(expr: Expression<ScopeField>): AstExpression {
  return expr instanceof ExpressionImpl ? expr.buildProjectionAst() : expr.buildAst();
}
