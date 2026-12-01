import { expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { UniqueConstraintCriterion } from '../src/types';
import type { TestContract } from './helpers';

type Public = TestContract['storage']['namespaces']['public'];
type Tables = Public['entries']['table'];
type IndexedUsers = Omit<Tables['users'], 'uniques' | 'indexes' | 'columns'> & {
  readonly columns: Tables['users']['columns'] & {
    readonly hidden: Tables['users']['columns']['id'];
  };
  readonly uniques: readonly [];
  readonly indexes: readonly [
    {
      readonly name: 'users_email_name';
      readonly columns: readonly ['email', 'name'];
      readonly unique: true;
    },
    {
      readonly name: 'users_name_partial';
      readonly columns: readonly ['name'];
      readonly unique: true;
      readonly where: string;
    },
    { readonly name: 'users_email_expression'; readonly expression: string; readonly unique: true },
    {
      readonly name: 'users_name_plain';
      readonly columns: readonly ['name'];
      readonly unique: false;
    },
    {
      readonly name: 'users_hidden';
      readonly columns: readonly ['email', 'hidden'];
      readonly unique: true;
    },
  ];
};
type IndexedContract = Omit<TestContract, 'storage'> & {
  readonly storage: Omit<TestContract['storage'], 'namespaces'> & {
    readonly namespaces: {
      readonly public: Omit<Public, 'entries'> & {
        readonly entries: Omit<Public['entries'], 'table'> & {
          readonly table: Omit<Tables, 'users'> & { readonly users: IndexedUsers };
        };
      };
    };
  };
};

declare const users: Collection<IndexedContract, 'User'>;

test('full unique index fields join the primary-key criterion union', () => {
  expectTypeOf<UniqueConstraintCriterion<IndexedContract, 'User'>>().toEqualTypeOf<
    { id: number } | { email: string; name: string }
  >();
  users.whereUnique({ id: 1 });
  users.whereUnique({ email: 'a@example.com', name: 'A' });
  // @ts-expect-error A partial or nonunique index is not an unconditional key.
  users.whereUnique({ name: 'A' });
  // @ts-expect-error Expression indexes and keys containing unmapped columns do not identify this client row.
  users.whereUnique({ email: 'a@example.com' });
  // @ts-expect-error A null member does not identify one row under ordinary SQL unique semantics.
  users.whereUnique({ email: 'a@example.com', name: null });
  // @ts-expect-error Every column in the full unique index needs a defined value.
  users.whereUnique({ email: 'a@example.com', name: undefined });
});
