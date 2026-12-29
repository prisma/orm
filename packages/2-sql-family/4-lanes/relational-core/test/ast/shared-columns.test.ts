import { describe, expect, it, vi } from 'vitest';
import {
  BinaryExpr,
  ColumnRef,
  isSharedColumns,
  onceFromColumns,
  ParamRef,
  ProjectionItem,
  SelectAst,
  sharedColumns,
  TableSource,
} from '../../src/ast/types';
import { collectOrderedParamRefs } from '../../src/ast/util';

const column = (name: string) => ProjectionItem.of(name, ColumnRef.of('users', name));
const names = (columns: ReadonlyArray<ProjectionItem>) =>
  columns.map(({ alias }) => alias).join(', ');

describe('a shared list of columns', () => {
  it('has something made from it only once for each function', () => {
    const columns = sharedColumns([column('id'), column('email')]);
    const make = vi.fn(names);
    const other = vi.fn(() => undefined);

    expect([onceFromColumns(columns, make), onceFromColumns(columns, make)]).toEqual([
      'id, email',
      'id, email',
    ]);
    onceFromColumns(columns, other);
    onceFromColumns(columns, other);

    expect([make.mock.calls.length, other.mock.calls.length]).toEqual([1, 1]);
  });

  it('stays the same list in every query that selects it', () => {
    const columns = sharedColumns([column('id')]);
    const select = SelectAst.from(TableSource.named('users'))
      .withProjection(columns)
      .withWhere(new BinaryExpr('eq', ColumnRef.of('users', 'id'), ParamRef.of(1)))
      .withLimit(1);

    expect(select.projection).toBe(columns);
    expect(collectOrderedParamRefs(select)).toEqual([ParamRef.of(1)]);
  });

  it('is not changed with the list it was made from', () => {
    const given = [column('id')];
    const columns = sharedColumns(given);
    given.push(column('email'));

    expect(names(columns)).toBe('id');
    expect(Object.isFrozen(columns)).toBe(true);
  });

  it('refuses anything but plain columns, such as a parameter', () => {
    expect(() => sharedColumns([ProjectionItem.of('one', ParamRef.of(1))])).toThrow(
      'plain columns only',
    );
  });

  it('is told from any other list, for which nothing is kept', () => {
    const other = Object.freeze([column('id')]);
    const make = vi.fn(names);

    expect([isSharedColumns(sharedColumns(other)), isSharedColumns(other)]).toEqual([true, false]);
    expect(onceFromColumns(other, make)).toBeUndefined();
    expect(make).not.toHaveBeenCalled();
  });
});
