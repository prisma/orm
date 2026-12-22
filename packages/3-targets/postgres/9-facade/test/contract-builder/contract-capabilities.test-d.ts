import { expectTypeOf, test } from 'vitest';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  type RequiredCapabilities,
} from '../../src/exports/contract-builder';
import postgres from '../../src/exports/runtime';

const User = model('User', {
  fields: { id: field.column({ codecId: 'pg/int4@1' } as const).id() },
}).sql({ table: 'users' });

test('a list spread from the version’s and the driver’s keeps each capability in the type', () => {
  const contract = defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] });
  expectTypeOf(contract.requiredCapabilities).toEqualTypeOf<
    readonly string[] & readonly ((typeof postgres18)[number] | (typeof postgresDriver)[number])[]
  >();
  type Keys = (typeof contract.requiredCapabilities)[number];
  expectTypeOf<'conn.interactiveTransactions'>().toExtend<Keys>();
  expectTypeOf<'db.returning'>().toExtend<Keys>();
  expectTypeOf<'db.forNoKeyUpdate'>().toExtend<Keys>();
  expectTypeOf<'db.orderBy'>().not.toExtend<Keys>();
});

test('the list is the type, so a feature it leaves out is not offered', () => {
  expectTypeOf<
    ReturnType<typeof defineContract<readonly ['conn.pipelining']>>['requiredCapabilities']
  >().toEqualTypeOf<readonly string[] & readonly 'conn.pipelining'[]>();
  const contract = defineContract({
    requiredCapabilities: postgres18.filter((capability) => capability !== 'db.forNoKeyUpdate'),
    models: { User },
  });
  const db = postgres({ contract, url: 'postgres://localhost/db' });
  db.orm.public.User.forUpdate();
  // @ts-expect-error the list leaves out db.forNoKeyUpdate
  db.orm.public.User.forNoKeyUpdate();
});

test('a list filtered by a comparison leaves what it filters out of the type too', () => {
  const contract = defineContract({
    requiredCapabilities: postgres18.filter((capability) => capability !== 'db.returning'),
  });
  type Keys = (typeof contract.requiredCapabilities)[number];
  expectTypeOf<'db.returning'>().not.toExtend<Keys>();
  expectTypeOf<'db.lateral'>().toExtend<Keys>();
});

test('a list typed as RequiredCapabilities names no capability in the type, and the client is still created', () => {
  const required: RequiredCapabilities = [...postgres18];
  const contract = defineContract({ requiredCapabilities: required, models: { User } });
  postgres({ contract, url: 'postgres://localhost/db' });
});

test('the list is required, and its entries are strings', () => {
  // @ts-expect-error the list of required capabilities is required
  defineContract({});
  defineContract({ requiredCapabilities: ['returning'] });
  // @ts-expect-error a capability is a key, a string
  defineContract({ requiredCapabilities: [42] });
  // @ts-expect-error the database version is not an option
  defineContract({ databaseVersion: 18 });
  // @ts-expect-error the capability sets option is gone
  defineContract({ requiredCapabilities: postgres18, capabilities: [] });
});
