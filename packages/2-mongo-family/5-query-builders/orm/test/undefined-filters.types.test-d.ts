import { MongoFieldFilter, type MongoFilterExpr } from '@internal/mongo-query-ast/execution';
import { expectTypeOf, test } from 'vitest';
import type { Contract } from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import { all } from '../src/all';
import type { MongoCollection } from '../src/collection';

declare const users: MongoCollection<Contract, 'User'>;
declare const tasks: MongoCollection<Contract, 'Task'>;
declare const name: string | undefined;
declare const definedName: string;
declare const city: string | undefined;
declare const maybeFilter: { name: string } | undefined;
declare const optionalFields: { name?: string };

test('where refuses a value that may be undefined', () => {
  // @ts-expect-error name may be undefined
  users.where({ name });
  // @ts-expect-error name may be undefined, next to a value that is set
  users.where({ email: 'a@example.com', name });
  // @ts-expect-error the value is undefined
  users.where({ name: undefined });
  // @ts-expect-error a value object field may be undefined too
  users.where({ homeAddress: city === undefined ? undefined : { city } });
  // @ts-expect-error the filter itself may be undefined
  users.where(maybeFilter);
  // @ts-expect-error the variant's fields are checked as well
  tasks.variant('bug').where({ title: name });
});

test('where accepts values that are set, null, optional properties and filter expressions', () => {
  expectTypeOf(users.where({ name: definedName })).toEqualTypeOf<typeof users>();
  if (name !== undefined) users.where({ name });
  users.where({ homeAddress: null });
  users.where({});
  users.where(optionalFields);
  users.where(MongoFieldFilter.eq('name', 'Alice'));
  function filterBy<Filter extends MongoFilterExpr>(filter: Filter) {
    return users.where(filter);
  }
  filterBy(MongoFieldFilter.eq('name', 'Alice'));
  // A value object's fields are typed unknown, so an undefined inside one is refused at run time only.
  users.where({ homeAddress: { city } });
});

test('where keeps refusing wrong value types and unknown fields', () => {
  // @ts-expect-error wrong value type
  users.where({ name: 1 });
  // @ts-expect-error unknown field
  users.where({ nmae: 'Alice' });
  // @ts-expect-error not a filter
  users.where(1);
  // @ts-expect-error a list of filters
  users.where([{ name: 'Alice' }, { name: 'Bob' }]);
});

declare const loginCount: number | undefined;
declare const onlyAlice: boolean | undefined;

test('with leaves the collection type for a skipped filter', () => {
  expectTypeOf(users.with((q) => name && q.where({ name }))).toEqualTypeOf<typeof users>();
  expectTypeOf(
    users.with((q) => loginCount !== undefined && q.where({ loginCount })),
  ).toEqualTypeOf<typeof users>();
  expectTypeOf(users.with((q) => q.where({ name: 'a' }))).toEqualTypeOf<typeof users>();
  expectTypeOf(users.with((q) => q.first())).toEqualTypeOf<ReturnType<typeof users.first>>();
  expectTypeOf(users.with((q) => (name !== undefined ? q.where({ name }) : null))).toEqualTypeOf<
    typeof users
  >();
});

test('with refuses a number, an optional boolean and a function that returns nothing', () => {
  // @ts-expect-error 0 would drop the filter
  users.with((q) => loginCount && q.where({ loginCount }));
  // @ts-expect-error 0n would drop the filter
  users.with((q) => 0n && q);
  // @ts-expect-error an optional boolean gives false or undefined, which together are refused
  users.with((q) => onlyAlice && q.where({ name: 'Alice' }));
  // @ts-expect-error the function returns nothing
  users.with((q) => {
    q.where({ name: 'Alice' });
  });
});

test('all() is a filter expression', () => {
  expectTypeOf(users.where(all())).toEqualTypeOf<typeof users>();
});
