import { expectTypeOf, test } from 'vitest';
import type {
  DatabasePolicies,
  DatabasePoliciesSchema,
  DeclaredDatabasePolicies,
  PartialDatabasePoliciesSchema,
} from '../src/control/database-policies';

type DeepReadonly<T> = T extends readonly (infer E)[]
  ? readonly DeepReadonly<E>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

type PartialInferred = typeof PartialDatabasePoliciesSchema.infer;
type FullInferred = typeof DatabasePoliciesSchema.infer;

test('the partial schema infers what a ref declares', () => {
  expectTypeOf<DeepReadonly<PartialInferred>>().toExtend<DeclaredDatabasePolicies>();
  expectTypeOf<keyof PartialInferred>().toEqualTypeOf<keyof DeclaredDatabasePolicies>();
  expectTypeOf<keyof NonNullable<PartialInferred['dataProtection']>>().toEqualTypeOf<
    keyof NonNullable<DeclaredDatabasePolicies['dataProtection']>
  >();
});

test('the full schema infers the policies in force', () => {
  expectTypeOf<DeepReadonly<FullInferred>>().toExtend<DatabasePolicies>();
  expectTypeOf<keyof FullInferred>().toEqualTypeOf<keyof DatabasePolicies>();
  expectTypeOf<keyof FullInferred['dataProtection']>().toEqualTypeOf<
    keyof DatabasePolicies['dataProtection']
  >();
});

test('a later release may add a policy value, so a switch over one needs a default branch', () => {
  expectTypeOf<string>().toExtend<DatabasePolicies['change'][number]>();
  expectTypeOf<string>().toExtend<DatabasePolicies['dataProtection']['dataLoss']>();
  expectTypeOf<string>().toExtend<DatabasePolicies['dataProtection']['accessWidening']>();
});
