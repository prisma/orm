import { describe, expect, it } from 'vitest';
import { ColumnRef, OperationExpr, ParamRef } from '../src/ast/types';
import type { Expression, ScopeField } from '../src/expression';
import { ExpressionImpl } from '../src/expression-impl';
import { numericOperationEntry, sqlFamilyQueryOperations } from '../src/numeric-operations';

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

const operations = sqlFamilyQueryOperations();
const call = (name: keyof typeof operations, self: Expression<ScopeField>, other: unknown) =>
  operations[name].impl(self, other);

describe('the SQL family operations', () => {
  it.each([
    ['add', '({{self}} + {{arg0}})'],
    ['subtract', '({{self}} - {{arg0}})'],
    ['multiply', '({{self}} * {{arg0}})'],
  ] as const)('%s builds a parenthesized operation on two expressions', (name, template) => {
    const result = call(name, views(), bonus());

    expect(result.buildAst()).toEqual(
      new OperationExpr({
        method: name,
        self: ColumnRef.of('post', 'views'),
        args: [ColumnRef.of('post', 'bonus')],
        returns: int4(false),
        lowering: { targetFamily: 'sql', template },
      }),
    );
    expect(result.returnType).toEqual(int4(false));
  });

  it('binds a plain argument with the type parameters of a parameterized codec', () => {
    const price = new ExpressionImpl(ColumnRef.of('item', 'price'), numeric);
    const result = call('multiply', price, '1.5');

    expect((result.buildAst() as OperationExpr).args).toEqual([
      ParamRef.of('1.5', {
        codec: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
      }),
    ]);
    expect(result.returnType).toEqual({
      codecId: 'pg/numeric@1',
      nullable: false,
      codec: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
    });
  });

  it('returns the result codec a target gives, binding a plain argument with the first argument codec', () => {
    const result = numericOperationEntry('q', 'q', (id) => `${id}/real`).impl(views(true), 3);

    expect(result.returnType).toEqual({
      codecId: 'pg/int4@1/real',
      nullable: true,
      codec: { codecId: 'pg/int4@1/real' },
    });
    expect((result.buildAst() as OperationExpr).args).toEqual([
      ParamRef.of(3, { codec: { codecId: 'pg/int4@1' } }),
    ]);
  });

  it('returns the codec id of a first argument that carries no codec reference', () => {
    const self = new ExpressionImpl(ColumnRef.of('post', 'views'), {
      codecId: 'pg/int8@1',
      nullable: false,
    });
    const result = call('subtract', self, 2n);

    expect(result.returnType).toEqual({ codecId: 'pg/int8@1', nullable: false });
    expect((result.buildAst() as OperationExpr).args).toEqual([
      ParamRef.of(2n, { codec: { codecId: 'pg/int8@1' } }),
    ]);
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
      const result = call('add', views(selfNullable), other);

      expect(result.returnType.nullable).toBe(nullable);
      expect((result.buildAst() as OperationExpr).returns.nullable).toBe(nullable);
    },
  );
});
