import { type AnyExpression, BinaryExpr, type BinaryOp } from '@internal/sql-relational-core/ast';
import { ormError } from './orm-errors';

export function predicateComparison(
  op: BinaryOp,
  left: AnyExpression,
  right: AnyExpression,
): BinaryExpr {
  if (right.kind === 'prepared-param-ref' && right.codec.many === true) {
    if (op !== 'in' && op !== 'notIn') {
      throw ormError(
        'ORM.FILTER_UNSUPPORTED',
        `ORM ${op} compares one value and does not take list parameter "${right.name}"; a list parameter is the right operand of in and notIn only`,
        { meta: { parameter: right.name, op } },
      );
    }
    if (right.nullable) {
      throw ormError(
        'ORM.FILTER_UNSUPPORTED',
        `ORM ${op} does not take list parameter "${right.name}", which may be null: a null list makes the comparison match no row`,
        { meta: { parameter: right.name } },
      );
    }
    return new BinaryExpr(op, left, right);
  }
  const listItem = right.kind === 'list' ? right.values.find(isListParameter) : undefined;
  if (listItem?.kind === 'prepared-param-ref') {
    throw ormError(
      'ORM.FILTER_UNSUPPORTED',
      `ORM ${op} takes list parameter "${listItem.name}" as its whole right operand, not as one item of a fixed list: write ${op}(params.${listItem.name})`,
      { meta: { parameter: listItem.name, op } },
    );
  }
  const operands = right.kind === 'list' ? [left, ...right.values] : [left, right];
  const nullable = operands.find(
    (operand) => operand.kind === 'prepared-param-ref' && operand.nullable,
  );
  if (nullable?.kind !== 'prepared-param-ref') return new BinaryExpr(op, left, right);
  if (op === 'eq' || op === 'neq') {
    return new BinaryExpr(op === 'eq' ? 'isNotDistinctFrom' : 'isDistinctFrom', left, right);
  }
  throw ormError(
    'ORM.FILTER_UNSUPPORTED',
    `Structured ORM ${op} comparisons do not support nullable prepared parameter "${nullable.name}"`,
    { meta: { parameter: nullable.name } },
  );
}

function isListParameter(operand: AnyExpression): boolean {
  return operand.kind === 'prepared-param-ref' && operand.codec.many === true;
}
