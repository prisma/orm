import type { Contract, ControlPolicy } from '@internal/contract/types';
import type { DiffableNode, SchemaDiffIssue } from '@internal/framework-components/control';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { deletedByDbUpdate } from '../../src/orm/db/deleted-by-db-update';

const node: DiffableNode = {
  id: 'node',
  nodeKind: 'example',
  isEqualTo: () => false,
  children: () => [],
};
const extra = (...path: readonly string[]): SchemaDiffIssue => ({ path, actual: node });

function contractOf(
  policies: Readonly<Record<string, Readonly<Record<string, ControlPolicy | undefined>>>>,
  defaultControlPolicy?: ControlPolicy,
): Contract {
  const namespaces = Object.fromEntries(
    Object.entries(policies).map(([namespace, entities]) => [
      namespace,
      {
        entries: {
          example: Object.fromEntries(
            Object.entries(entities).map(([name, control]) => [name, { control }]),
          ),
        },
      },
    ]),
  );
  return blindCast<Contract, 'only the storage and the default policy are read'>({
    storage: { namespaces },
    defaultControlPolicy,
  });
}

const users = (control?: ControlPolicy) => contractOf({ main: { users: control } });
const condition = extra('users', 'validator:$expr');

describe('deletedByDbUpdate', () => {
  it('has what only the database has, whether it fails the check or only warns', () => {
    const column = extra('users', 'note');
    expect(
      deletedByDbUpdate({
        contract: users(),
        issues: [column, { path: ['users', 'name'], expected: node }],
        warnings: [condition, { path: ['users', 'email'], expected: node, actual: node }],
      }),
    ).toEqual({ issues: [column], warnings: [condition] });
  });

  it.each(['observed', 'tolerated', 'external'] as const)(
    'leaves out what is in an object whose control policy is %s',
    (policy) => {
      const nothing = { issues: [], warnings: [] };
      const found = { issues: [condition], warnings: [condition] };
      expect(deletedByDbUpdate({ ...found, contract: users(policy) })).toEqual(nothing);
      expect(
        deletedByDbUpdate({
          ...found,
          contract: contractOf({ main: { users: undefined } }, policy),
        }),
      ).toEqual(nothing);
    },
  );

  it('goes by the object that holds it, not by one of the same name as what it holds or in another namespace', () => {
    const contract = contractOf({
      public: { users: 'managed', note: 'observed' },
      audit: { users: 'observed' },
    });
    const own = extra('database', 'public', 'users', 'note');
    expect(
      deletedByDbUpdate({
        contract,
        issues: [own, extra('database', 'audit', 'users', 'note')],
        warnings: [],
      }).issues,
    ).toEqual([own]);
  });

  it('leaves out a warning about a whole object that the contract does not declare', () => {
    expect(
      deletedByDbUpdate({ contract: users(), issues: [], warnings: [extra('logins')] }).warnings,
    ).toEqual([]);
  });
});
