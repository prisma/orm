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

test('the partial schema infers what a ref declares', () => {
  expectTypeOf<
    DeepReadonly<typeof PartialDatabasePoliciesSchema.infer>
  >().toExtend<DeclaredDatabasePolicies>();
});

test('the full schema infers the policies in force', () => {
  expectTypeOf<DeepReadonly<typeof DatabasePoliciesSchema.infer>>().toExtend<DatabasePolicies>();
});

test('a later release may add a policy value, so a switch over one needs a default branch', () => {
  expectTypeOf<string>().toExtend<DatabasePolicies['change'][number]>();
  expectTypeOf<string>().toExtend<DatabasePolicies['dataProtection']['dataLoss']>();
  expectTypeOf<string>().toExtend<DatabasePolicies['dataProtection']['accessWidening']>();
});
