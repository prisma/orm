import { describe, expect, it } from 'vitest';
import { BinaryExpr, CastExpr, ColumnRef, ParamRef } from '../src/ast/types';
import type { ScopeField } from '../src/expression';
import { ExpressionImpl } from '../src/expression-impl';
import { numericOperationEntry } from '../src/numeric-operations';

const int4 = (nullable: boolean): ScopeField => ({
  codecId: 'pg/int4@1',
  nullable,
  codec: { codecId: 'pg/int4@1' },
});
const numeric: ScopeField = {
  codecId: 'pg/numeric@1',
  nullable: false,
  codec: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
};

const views = (nullable = false) =>
  new ExpressionImpl(ColumnRef.of('post', 'views'), int4(nullable));
const bonus = (nullable = false) =>
  new ExpressionImpl(ColumnRef.of('post', 'bonus'), int4(nullable));

const add = numericOperationEntry((self, other) => new BinaryExpr('add', self, other));

describe('numericOperationEntry', () => {
  it('builds the node the entry states over the two arguments', () => {
    const result = add.impl(views(), bonus());

    expect(result.buildAst()).toEqual(
      new BinaryExpr('add', ColumnRef.of('post', 'views'), ColumnRef.of('post', 'bonus')),
    );
    expect(result.returnType).toEqual(int4(false));
  });

  it('hands the entry the arguments, so it can build a cast around one of them', () => {
    const divide = numericOperationEntry(
      (self, other) => new BinaryExpr('divide', self, CastExpr.as(other, 'INTEGER')),
    );

    expect(divide.impl(views(), bonus()).buildAst()).toEqual(
      new BinaryExpr(
        'divide',
        ColumnRef.of('post', 'views'),
        CastExpr.as(ColumnRef.of('post', 'bonus'), 'INTEGER'),
      ),
    );
  });

  it('binds a plain argument with the type parameters of a parameterized codec', () => {
    const price = new ExpressionImpl(ColumnRef.of('item', 'price'), numeric);
    const result = add.impl(price, '1.5');

    expect(result.buildAst()).toEqual(
      new BinaryExpr(
        'add',
        ColumnRef.of('item', 'price'),
        ParamRef.of('1.5', {
          codec: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
        }),
      ),
    );
    expect(result.returnType).toEqual(numeric);
  });

  it('returns the result codec a target gives, binding a plain argument with the first argument codec', () => {
    const quotient = numericOperationEntry(
      (self, other) => new BinaryExpr('divide', self, other),
      (id) => `${id}/real`,
    );
    const result = quotient.impl(views(true), 3);

    expect(result.returnType).toEqual({
      codecId: 'pg/int4@1/real',
      nullable: true,
      codec: { codecId: 'pg/int4@1/real' },
    });
    expect(result.buildAst()).toEqual(
      new BinaryExpr(
        'divide',
        ColumnRef.of('post', 'views'),
        ParamRef.of(3, { codec: { codecId: 'pg/int4@1' } }),
      ),
    );
  });

  it('returns the codec id of a first argument that carries no codec reference', () => {
    const self = new ExpressionImpl(ColumnRef.of('post', 'views'), {
      codecId: 'pg/int8@1',
      nullable: false,
    });
    const result = add.impl(self, 2n);

    expect(result.returnType).toEqual({ codecId: 'pg/int8@1', nullable: false });
    expect(result.buildAst()).toEqual(
      new BinaryExpr(
        'add',
        ColumnRef.of('post', 'views'),
        ParamRef.of(2n, { codec: { codecId: 'pg/int8@1' } }),
      ),
    );
  });

  it.each([
    [false, 'a non-null expression', false, bonus(false)],
    [true, 'a non-null expression', true, bonus(false)],
    [false, 'a nullable expression', true, bonus(true)],
    [true, 'a nullable expression', true, bonus(true)],
    [false, 'a plain value', false, 2],
    [true, 'a plain value', true, 2],
  ])(
    'with a first argument nullable %s and %s, the result is nullable %s',
    (selfNullable, _other, nullable, other) => {
      expect(add.impl(views(selfNullable), other).returnType.nullable).toBe(nullable);
    },
  );
});
