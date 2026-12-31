import { describe, expect, it } from 'vitest';
import {
  BinaryExpr,
  ColumnRef,
  ParamRef,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '../../src/ast/types';

const id = (table: string) => ColumnRef.of(table, 'id');
const paid = SelectAst.from(TableSource.named('orders'))
  .withProjection([ProjectionItem.of('id', id('orders'))])
  .withWhere(BinaryExpr.eq(id('orders'), ParamRef.of(1)));
const outer = SelectAst.from(TableSource.named('paid'))
  .withProjection([ProjectionItem.of('id', id('paid'))])
  .withWhere(BinaryExpr.eq(id('paid'), ParamRef.of(2)))
  .withNamedQueries([{ name: 'paid', query: paid }]);

describe('the named queries of a select', () => {
  it('are frozen and kept by the methods that change another part', () => {
    expect(outer.withLimit(1).with).toEqual([{ name: 'paid', query: paid }]);
    expect(Object.isFrozen(outer.with)).toBe(true);
    expect(Object.isFrozen(outer.with?.[0])).toBe(true);
    expect(outer.withNamedQueries([]).with).toBeUndefined();
  });

  it('give their columns and parameters before those of the select', () => {
    expect(outer.collectColumnRefs()).toEqual([id('orders'), id('orders'), id('paid'), id('paid')]);
    expect(outer.collectParamRefs()).toEqual([ParamRef.of(1), ParamRef.of(2)]);
  });

  it('are rewritten with the select', () => {
    const rewritten = outer.rewrite({ paramRef: () => ParamRef.of(3) });

    expect(rewritten.collectParamRefs()).toEqual([ParamRef.of(3), ParamRef.of(3)]);
    expect(rewritten.with?.[0]?.name).toBe('paid');
  });
});
