import { describe, expect, it } from 'vitest';
import { ColumnRef, OperationExpr, ParamRef } from '../src/ast/types';
import type { Expression, ScopeField } from '../src/expression';
import { ExpressionImpl } from '../src/expression-impl';
import { sqlFamilyQueryOperations } from '../src/numeric-operations';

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
  it('are add, subtract, multiply and divide, with no self', () => {
    expect(Object.keys(operations)).toEqual(['add', 'subtract', 'multiply', 'divide']);
    for (const entry of Object.values(operations)) {
      expect(entry).not.toHaveProperty('self');
    }
  });

  it.each([
    ['add', '({{self}} + {{arg0}})'],
    ['subtract', '({{self}} - {{arg0}})'],
    ['multiply', '({{self}} * {{arg0}})'],
    ['divide', '({{self}} / {{arg0}})'],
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

  it('binds a plain argument as a parameter with the first argument codec', () => {
    const ast = call('add', views(), 1).buildAst();

    expect(ast).toBeInstanceOf(OperationExpr);
    expect((ast as OperationExpr).args).toEqual([
      ParamRef.of(1, { codec: { codecId: 'pg/int4@1' } }),
    ]);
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
    [false, false, false],
    [true, false, true],
    [false, true, true],
    [true, true, true],
  ])(
    'with a first argument nullable %s and an expression nullable %s, the result is nullable %s',
    (selfNullable, otherNullable, nullable) => {
      const result = call('add', views(selfNullable), bonus(otherNullable));

      expect(result.returnType.nullable).toBe(nullable);
      expect((result.buildAst() as OperationExpr).returns.nullable).toBe(nullable);
    },
  );

  it.each([
    [false, false],
    [true, true],
  ])(
    'with a first argument nullable %s and a plain argument, the result is nullable %s',
    (selfNullable, nullable) => {
      expect(call('divide', views(selfNullable), 2).returnType.nullable).toBe(nullable);
    },
  );
});
