import { describe, expect, it } from 'vitest';
import {
  declaredViewsAmong,
  dependentsOf,
  dependentsSummary,
} from '../../src/core/migrations/dependent-objects';
import { contractOf, viewOf } from './view-planner-fixtures';

describe('objects that depend on what an operation removes', () => {
  it('reads each dependent object from the error detail, and skips other lines', () => {
    expect(
      dependentsOf(
        'view billing.v_paid depends on table billing.audit_log\nmaterialized view billing.totals depends on table billing.audit_log\nand 2 other objects (see server log for list)',
      ),
    ).toEqual([
      { kind: 'view', name: 'billing.v_paid' },
      { kind: 'materialized view', name: 'billing.totals' },
    ]);
    expect(dependentsOf(undefined)).toEqual([]);
  });

  it('names the operation by its label when it does not drop a table', () => {
    expect(
      dependentsSummary(
        { schema: 'billing', objectType: 'column', name: 'total', table: 'invoice' },
        'Drop column "total" from "invoice"',
        [
          { kind: 'view', name: 'billing.a' },
          { kind: 'view', name: 'billing.b' },
        ],
      ),
    ).toBe(
      'Drop column "total" from "invoice" cannot run while view billing.a and view billing.b depend on what it changes.',
    );
  });
});

describe('a declared view that depends on what an operation changes', () => {
  const contract = contractOf({
    public: { view: { totals: viewOf(), 'My "view"': viewOf() } },
    billing: { view: { totals: viewOf() } },
  });

  it('is read from the detail of a drop and of a type change, whatever its name', () => {
    expect(
      dependentsOf(
        [
          'view "My ""view""" depends on column price of table "order"',
          'rule _RETURN on materialized view billing.totals depends on column "price"',
          'policy p on table audit depends on column "price"',
          'function f("Mood") depends on type "Mood"',
        ].join('\n'),
      ),
    ).toEqual([
      { kind: 'view', name: '"My ""view"""' },
      { kind: 'materialized view', name: 'billing.totals' },
      { kind: 'policy p on table', name: 'audit' },
      { kind: 'function', name: 'f("Mood")' },
    ]);
  });

  it('is told from an object the contract does not declare', () => {
    const { views, others } = declaredViewsAmong(
      [
        { kind: 'view', name: '"My ""view"""' },
        { kind: 'view', name: 'billing.totals' },
        { kind: 'view', name: 'billing.other' },
        { kind: 'function', name: 'totals()' },
      ],
      [contract],
      [{ schema: 'public', name: 'My "view"' }],
    );

    expect(views.map(({ sqlName }) => sqlName)).toEqual([
      '"public"."My ""view"""',
      '"billing"."totals"',
    ]);
    expect(others).toEqual([
      { kind: 'view', name: 'billing.other' },
      { kind: 'function', name: 'totals()' },
    ]);
  });

  it('is the visible one when its name has no schema, and none when that one is not declared', () => {
    const found = (schema: string) =>
      declaredViewsAmong(
        [{ kind: 'view', name: 'totals' }],
        [contract],
        [{ schema, name: 'totals' }],
      ).views.map(({ sqlName }) => sqlName);

    expect(found('billing')).toEqual(['"billing"."totals"']);
    expect(found('public')).toEqual(['"public"."totals"']);
    expect(found('other')).toEqual([]);
  });

  it('is not one that is observed, and may be declared by an earlier contract alone', () => {
    const found = (contracts: Parameters<typeof declaredViewsAmong>[1]) =>
      declaredViewsAmong([{ kind: 'view', name: 'public.totals' }], contracts, []).views.length;

    expect(
      found([contractOf({ public: { view: { totals: viewOf(undefined, 'observed') } } })]),
    ).toBe(0);
    expect(found([contractOf({}), contract])).toBe(1);
  });
});
