import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { projectTableColumn } from '../src/column-projection';
import { createTableScope } from '../src/table-scope';
import { getTestContract } from './helpers';

const contract: Contract<SqlStorage> = getTestContract();
const users = { namespaceId: 'public', tableName: 'users' };
const tableAs = (alias?: string, storage = users) => {
  const scope = createTableScope();
  if (alias !== undefined) scope.alias(storage.tableName);
  return scope.aliasTable(storage);
};

/** The contract with one object for the `id` of both tables, as a contract that TypeScript builds may have. */
function withSharedColumn(freeze: boolean): Contract<SqlStorage> {
  const namespace = contract.storage.namespaces['public'];
  const tables = namespace?.entries.table ?? {};
  const shared = { ...tables['users']?.columns['id'] };
  if (freeze) Object.freeze(shared);
  const withId = (name: string) => ({
    ...tables[name],
    columns: { ...tables[name]?.columns, id: shared, other_id: shared },
  });
  return {
    ...contract,
    storage: {
      ...contract.storage,
      namespaces: {
        ...contract.storage.namespaces,
        public: {
          ...namespace,
          entries: {
            ...namespace?.entries,
            table: { ...tables, users: withId('users'), posts: withId('posts') },
          },
        },
      },
    },
  } as unknown as Contract<SqlStorage>;
}

describe('projectTableColumn', () => {
  it('gives every query the same projection of a column', () => {
    const first = projectTableColumn(contract, tableAs(), 'email');

    expect(first).toMatchObject({ alias: 'email', expr: { table: 'users', column: 'email' } });
    expect(projectTableColumn(contract, tableAs(), 'email')).toBe(first);
  });

  it('makes one of its own for a table that goes by another name', () => {
    projectTableColumn(contract, tableAs(), 'email');

    expect(projectTableColumn(contract, tableAs('taken'), 'email')).toMatchObject({
      alias: 'email',
      expr: { table: 'users_2', column: 'email' },
    });
  });

  it.each([true, false])(
    'does not mix up columns that a contract describes with one object, frozen: %s',
    (freeze) => {
      const shared = withSharedColumn(freeze);
      const posts = { namespaceId: 'public', tableName: 'posts' };
      const projected = [1, 2].flatMap(() => [
        projectTableColumn(shared, tableAs(), 'id'),
        projectTableColumn(shared, tableAs(undefined, posts), 'id'),
        projectTableColumn(shared, tableAs(), 'other_id'),
      ]);

      const expected = [
        { alias: 'id', expr: { table: 'users', column: 'id' } },
        { alias: 'id', expr: { table: 'posts', column: 'id' } },
        { alias: 'other_id', expr: { table: 'users', column: 'other_id' } },
      ];
      expect(projected).toMatchObject([...expected, ...expected]);
    },
  );
});
