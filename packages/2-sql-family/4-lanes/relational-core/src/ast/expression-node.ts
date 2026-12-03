import type { AnyExpression } from './types';

const expressionNodeKinds: Readonly<Record<AnyExpression['kind'], true>> = {
  'column-ref': true,
  'identifier-ref': true,
  'param-ref': true,
  'prepared-param-ref': true,
  literal: true,
  subquery: true,
  operation: true,
  aggregate: true,
  'window-func': true,
  'function-call': true,
  cast: true,
  case: true,
  'json-object': true,
  'json-array-agg': true,
  list: true,
  binary: true,
  and: true,
  or: true,
  exists: true,
  'null-check': true,
  not: true,
  'raw-expr': true,
};

export function isExpressionNode(value: unknown): value is AnyExpression {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof value.kind === 'string' &&
    Object.hasOwn(expressionNodeKinds, value.kind)
  );
}
