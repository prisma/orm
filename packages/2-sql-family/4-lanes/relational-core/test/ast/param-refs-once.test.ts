import { describe, expect, it, vi } from 'vitest';
import {
  type AnyQueryAst,
  BinaryExpr,
  ColumnRef,
  ParamRef,
  SelectAst,
  TableSource,
} from '../../src/ast/types';
import { collectOrderedParamRefs } from '../../src/ast/util';

const select = (value: number) =>
  SelectAst.from(TableSource.named('users')).withWhere(
    new BinaryExpr('eq', ColumnRef.of('users', 'id'), ParamRef.of(value)),
  );

describe('the parameters of a query tree', () => {
  it('are collected once from a frozen tree', () => {
    const ast = select(1);
    const refs = collectOrderedParamRefs(ast);
    const walk = vi.spyOn(SelectAst.prototype, 'collectParamRefs');
    try {
      expect(collectOrderedParamRefs(ast)).toBe(refs);
      expect(walk).not.toHaveBeenCalled();
      expect(Object.isFrozen(refs)).toBe(true);
      expect(collectOrderedParamRefs(select(2))).toEqual([ParamRef.of(2)]);
    } finally {
      walk.mockRestore();
    }
  });

  it('are collected again from a tree that can change', () => {
    const refs = [ParamRef.of(1)];
    const ast = { kind: 'select', collectParamRefs: () => refs } as unknown as AnyQueryAst;
    expect(collectOrderedParamRefs(ast)).toEqual([ParamRef.of(1)]);

    refs.push(ParamRef.of(2));

    expect(collectOrderedParamRefs(ast)).toEqual([ParamRef.of(1), ParamRef.of(2)]);
  });
});
