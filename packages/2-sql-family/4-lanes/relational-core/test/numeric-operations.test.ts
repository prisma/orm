import { describe, expect, it } from 'vitest';
import { BinaryExpr, CastExpr, ColumnRef, ParamRef } from '../src/ast/types';
import { ExpressionImpl } from '../src/expression-impl';
import { numericOperationEntry } from '../src/numeric-operations';

type CT = {
  'pg/int4@1': { input: number; output: number; traits: 'equality' | 'order' | 'numeric' };
  'pg/int8@1': { input: bigint; output: bigint; traits: 'equality' | 'order' | 'numeric' };
  'pg/numeric@1': { input: string; output: string; traits: 'equality' | 'order' | 'numeric' };
};

const int4 = <Nullable extends boolean>(nullable: Nullable) => ({
  codecId: 'pg/int4@1' as const,
  nullable,
  codec: { codecId: 'pg/int4@1' },
});
const numeric = {
  codecId: 'pg/numeric@1' as const,
  nullable: false as const,
  codec: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
};

const views = <Nullable extends boolean = false>(nullable: Nullable = false as Nullable) =>
  new ExpressionImpl(ColumnRef.of('post', 'views'), int4(nullable));
const bonus = <Nullable extends boolean = false>(nullable: Nullable = false as Nullable) =>
  new ExpressionImpl(ColumnRef.of('post', 'bonus'), int4(nullable));

const add = numericOperationEntry<CT>((self, other) => new BinaryExpr('add', self, other));

describe('numericOperationEntry', () => {
  it('builds the node the entry states over the two arguments', () => {
    const result = add.impl(views(), bonus());

    expect(result.buildAst()).toEqual(
      new BinaryExpr('add', ColumnRef.of('post', 'views'), ColumnRef.of('post', 'bonus')),
    );
    expect(result.returnType).toEqual(int4(false));
  });

  it('hands the entry the arguments, so it can build a cast around one of them', () => {
    const divide = numericOperationEntry<CT>(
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
    const quotient = numericOperationEntry<CT, { readonly 'pg/int4@1': 'pg/int4@1/real' }>(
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

  it('keeps the first argument codec reference, type parameters included, where the target gives no result codec for it', () => {
    const quotient = numericOperationEntry<CT>(
      (self, other) => new BinaryExpr('divide', self, other),
      () => undefined,
    );
    const price = new ExpressionImpl(ColumnRef.of('item', 'price'), numeric);

    expect(quotient.impl(price, '3').returnType).toEqual(numeric);
  });

  it('returns the codec id of a first argument that carries no codec reference', () => {
    const self = new ExpressionImpl(ColumnRef.of('post', 'views'), {
      codecId: 'pg/int8@1' as const,
      nullable: false as const,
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

  it.each([false, true])(
    'with a first argument nullable %s, the result is nullable when either argument is',
    (selfNullable) => {
      expect(add.impl(views(selfNullable), bonus(false)).returnType.nullable).toBe(selfNullable);
      expect(add.impl(views(selfNullable), bonus(true)).returnType.nullable).toBe(true);
      expect(add.impl(views(selfNullable), 2).returnType.nullable).toBe(selfNullable);
    },
  );
});
