import { expectTypeOf, test } from 'vitest';
import type { Db } from '../../src/exports/types';
import type { Contract } from '../fixtures/generated/contract';

type WithCapabilities<Capabilities> = Omit<Contract, 'requiredCapabilities'> & {
  readonly requiredCapabilities: Capabilities;
};

declare const db: Db<Contract>;
declare const noCapabilities: Db<WithCapabilities<readonly []>>;
declare const unknownCapabilities: Db<WithCapabilities<readonly string[]>>;

const row = [{ id: 1, name: 'Ada', email: 'ada@example.com' }];

test('each gated method is a function on a contract that lists its key', () => {
  expectTypeOf(db.public.users.select('id').distinctOn).toBeFunction();
  expectTypeOf(db.public.users.select('id').groupBy('id').distinctOn).toBeFunction();
  expectTypeOf(db.public.users.insert(row).returning).toBeFunction();
  expectTypeOf(db.public.users.update({ name: 'Ada' }).returning).toBeFunction();
  expectTypeOf(db.public.users.delete().returning).toBeFunction();
  expectTypeOf(db.public.users.lateralJoin).toBeFunction();
  expectTypeOf(db.public.users.outerLateralJoin).toBeFunction();
});

test('each gated method is never on a contract that lists no capability', () => {
  expectTypeOf(noCapabilities.public.users.select('id').distinctOn).toBeNever();
  expectTypeOf(noCapabilities.public.users.select('id').groupBy('id').distinctOn).toBeNever();
  expectTypeOf(noCapabilities.public.users.insert(row).returning).toBeNever();
  expectTypeOf(noCapabilities.public.users.update({ name: 'Ada' }).returning).toBeNever();
  expectTypeOf(noCapabilities.public.users.delete().returning).toBeNever();
  expectTypeOf(noCapabilities.public.users.lateralJoin).toBeNever();
  expectTypeOf(noCapabilities.public.users.outerLateralJoin).toBeNever();
});

test('each gated method is never on a contract whose list of keys the type does not know', () => {
  expectTypeOf(unknownCapabilities.public.users.select('id').distinctOn).toBeNever();
  expectTypeOf(unknownCapabilities.public.users.insert(row).returning).toBeNever();
  expectTypeOf(unknownCapabilities.public.users.lateralJoin).toBeNever();
});
