import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { ModelAccessor } from '../src/types';
import type { PolyContract as HandWrittenPolyContract } from './fixtures/poly-contract';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';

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
      Extract<keyof ModelAccessor<HandWrittenPolyContract, 'Task'>['type']['returnType'], 'input'>
    >().toBeNever();
  });
});

describe('fns.eq on an enum field in a where callback', () => {
  test('refuses a string that is not a member', () => {
    // @ts-expect-error 'story' is not a member of the enum
    tasks.where((t, { fns }) => fns.eq(t.type, 'story'));
  });

  test('takes a member', () => {
    expectTypeOf(tasks.where((t, { fns }) => fns.eq(t.type, 'bug'))).not.toBeAny();
  });

  test('takes a field of another enum, because the input type is inferred from both operands', () => {
    expectTypeOf(tasks.where((t, { fns }) => fns.eq(t.type, user.kind))).not.toBeAny();
  });
});

describe('the other filters on an enum field', () => {
  test('take a member in the shorthand object', () => {
    expectTypeOf(tasks.where({ type: 'bug' })).not.toBeAny();
  });

  test('take a member in a comparison method', () => {
    expectTypeOf(tasks.where((t) => t.type.eq('bug'))).not.toBeAny();
  });

  test('refuse a string that is not a member in a comparison method', () => {
    // @ts-expect-error 'story' is not a member of the enum
    tasks.where((t) => t.type.eq('story'));
  });

  test('take a field of another enum in a comparison method', () => {
    expectTypeOf(tasks.where((t) => t.type.eq(user.kind))).not.toBeAny();
  });
});
