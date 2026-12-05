import type {
  ContractWithTypeMaps,
  ExtractCodecTypes,
  TypeMapsPhantomKey,
} from '@internal/sql-contract/types';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { ModelAccessor } from '../src/types';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';

type PolyContractWithoutFieldInputTypes = ContractWithTypeMaps<
  Omit<PolyContract, TypeMapsPhantomKey>,
  { codecTypes: ExtractCodecTypes<PolyContract> }
>;

declare const tasks: Collection<PolyContract, 'Task'>;
declare const user: ModelAccessor<PolyContract, 'User'>;

describe('a field of the model accessor', () => {
  test('carries the input type of its FieldInputTypes entry', () => {
    expectTypeOf<ModelAccessor<PolyContract, 'Task'>['type']['returnType']>().branded.toEqualTypeOf<
      { codecId: 'pg/text@1'; nullable: false } & { input?: 'bug' | 'epic' | 'feature' }
    >();
  });

  test('has no input type when the contract has no FieldInputTypes entry', () => {
    expectTypeOf<
      ModelAccessor<PolyContractWithoutFieldInputTypes, 'Task'>['type']['returnType']
    >().branded.toEqualTypeOf<{ codecId: 'pg/text@1'; nullable: false }>();
  });
});

describe('fns.eq on a field whose input type is a union of values, in a where callback', () => {
  test('refuses a string that is not one of the values', () => {
    // @ts-expect-error 'story' is not one of the field's values
    tasks.where((t, { fns }) => fns.eq(t.type, 'story'));
  });

  test('takes one of the values', () => {
    tasks.where((t, { fns }) => fns.eq(t.type, 'bug'));
  });

  test('takes a field with other values, because the input type is inferred from both operands', () => {
    tasks.where((t, { fns }) => fns.eq(t.type, user.kind));
  });
});

describe('the other filters on a field whose input type is a union of values', () => {
  test('take one of the values in the shorthand object', () => {
    tasks.where({ type: 'bug' });
  });

  test('take exactly the values in a comparison method', () => {
    expectTypeOf<ModelAccessor<PolyContract, 'Task'>['type']['eq']>()
      .parameter(0)
      .extract<string>()
      .toEqualTypeOf<'bug' | 'epic' | 'feature'>();
  });

  test('take a field with other values in a comparison method', () => {
    tasks.where((t) => t.type.eq(user.kind));
  });
});
