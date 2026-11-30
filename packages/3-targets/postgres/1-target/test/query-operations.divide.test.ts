import { ColumnRef, OperationExpr } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { postgresQueryOperations } from '../src/core/query-operations';

const int4 = { codecId: 'pg/int4@1', nullable: false, codec: { codecId: 'pg/int4@1' } };
const column = (name: string) => new ExpressionImpl(ColumnRef.of('post', name), int4);

describe('the Postgres divide operation', () => {
  it('builds a parenthesized division of the first argument codec, with no self', () => {
    const { divide } = postgresQueryOperations();

    expect(divide).not.toHaveProperty('self');
    expect(divide.impl(column('views'), column('bonus')).buildAst()).toEqual(
      new OperationExpr({
        method: 'divide',
        self: ColumnRef.of('post', 'views'),
        args: [ColumnRef.of('post', 'bonus')],
        returns: int4,
        lowering: { targetFamily: 'sql', template: '({{self}} / {{arg0}})' },
      }),
    );
  });
});
