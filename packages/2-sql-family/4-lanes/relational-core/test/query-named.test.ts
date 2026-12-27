import { AsyncIterableResult, type RowSource } from '@internal/framework-components/runtime';
import { describe, expect, it, vi } from 'vitest';
import { columnNamesOf, hasOwnQuery, ownQuery, queryNamed } from '../src/query-named';
import type { RuntimeScope, SqlOrmPlan } from '../src/runtime-scope';

const plan = {} as SqlOrmPlan<{ user_id: number }>;
const names = { user_id: 'userId' };

function handle() {
  const rows = new AsyncIterableResult<never>({} as RowSource<never>);
  const query = vi.fn(() => rows) as RuntimeScope['query'];
  const scope: RuntimeScope = { query, execute: async () => ({ affectedRows: 0 }) };
  return { scope, own: { ...scope, [ownQuery]: query }, rows };
}

describe('queryNamed()', () => {
  it('sends the names in the options of a query that nothing replaced, and returns its rows', () => {
    const { own, rows } = handle();

    expect(queryNamed(own, plan, names)).toBe(rows);
    const [sent, options] = vi.mocked(own.query).mock.calls[0] ?? [];
    expect(sent).toBe(plan);
    expect(columnNamesOf(options)).toBe(names);
  });

  it('sends nothing on a queryable without a query of its own, or with another one in its place', () => {
    const { scope, own } = handle();
    const replaced = { ...own, query: vi.fn() as RuntimeScope['query'] };

    for (const target of [scope, replaced]) {
      expect(hasOwnQuery(target)).toBe(false);
      expect(queryNamed(target, plan, names)).toBeUndefined();
      expect(target.query).not.toHaveBeenCalled();
    }
  });
});

describe('columnNamesOf()', () => {
  it('finds none in the options of any other query', () => {
    expect(columnNamesOf(undefined)).toBeUndefined();
    expect(columnNamesOf({ scope: 'runtime' })).toBeUndefined();
  });
});
