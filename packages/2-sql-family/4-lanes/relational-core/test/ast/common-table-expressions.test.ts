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
const from = TableSource.named('paid');
const withoutPaid = SelectAst.from(from)
  .withProjection([ProjectionItem.of('id', id('paid'))])
  .withWhere(BinaryExpr.eq(id('paid'), ParamRef.of(2)));
const outer = new SelectAst({
  ...withoutPaid,
  from,
  commonTableExpressions: [{ name: 'paid', query: paid }],
});

describe('the common table expressions of a select', () => {
  it('are frozen and kept by the methods that change another part', () => {
    expect(outer.withLimit(1).commonTableExpressions).toEqual([{ name: 'paid', query: paid }]);
    expect(Object.isFrozen(outer.commonTableExpressions)).toBe(true);
    expect(Object.isFrozen(outer.commonTableExpressions?.[0])).toBe(true);
  });

  it('are no property of a select without any', () => {
    const emptied = new SelectAst({ ...outer, from, commonTableExpressions: [] });

    expect(withoutPaid).not.toHaveProperty('commonTableExpressions');
    expect(emptied).not.toHaveProperty('commonTableExpressions');
  });

  it('give their columns and parameters before those of the select', () => {
    expect(outer.collectColumnRefs()).toEqual([id('orders'), id('orders'), id('paid'), id('paid')]);
    expect(outer.collectParamRefs()).toEqual([ParamRef.of(1), ParamRef.of(2)]);
  });

  it('are rewritten with the select', () => {
    const rewritten = outer.rewrite({ paramRef: () => ParamRef.of(3) });

    expect(rewritten.collectParamRefs()).toEqual([ParamRef.of(3), ParamRef.of(3)]);
    expect(rewritten.commonTableExpressions?.[0]?.name).toBe('paid');
  });
});
