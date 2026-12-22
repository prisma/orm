import { describe, expectTypeOf, test } from 'vitest';
import type { FutureCase, NonExhaustive, Simplify, UnionToIntersection } from '../src/types';

test('Simplify flattens an intersection into a single object type', () => {
  type Input = { a: number } & { b: string };
  expectTypeOf<Simplify<Input>>().toEqualTypeOf<{ a: number; b: string }>();
});

test('Simplify preserves optional modifiers', () => {
  type Input = { a: number } & { b?: string };
  expectTypeOf<Simplify<Input>>().toEqualTypeOf<{ a: number; b?: string }>();
});

test('UnionToIntersection collapses a union of objects into their intersection', () => {
  type Input = { a: number } | { b: string };
  expectTypeOf<UnionToIntersection<Input>>().toEqualTypeOf<{ a: number } & { b: string }>();
});

describe('NonExhaustive', () => {
  type Change = {
    readonly setting: 'change';
    readonly declared: readonly string[];
    readonly extra: number;
  };
  type DataLoss = { readonly setting: 'dataLoss'; readonly declared: string; note?: string };
  type Difference = NonExhaustive<Change | DataLoss, 'setting'>;

  test('a union of strings also takes any other string', () => {
    expectTypeOf<NonExhaustive<'a' | 'b'>>().toEqualTypeOf<'a' | 'b' | (string & {})>();
  });

  test('the member for a later value carries the properties every member has, with their modifiers', () => {
    expectTypeOf<Exclude<Difference, Change | DataLoss>>().toEqualTypeOf<{
      readonly setting: FutureCase;
      readonly declared: string | readonly string[];
    }>();
  });

  test('a switch narrows on the discriminant and leaves the later value to the default branch', () => {
    function label(difference: Difference): string | number {
      switch (difference.setting) {
        case 'change':
          return difference.extra;
        case 'dataLoss':
          return difference.declared;
        default:
          expectTypeOf(difference.setting).toEqualTypeOf<FutureCase>();
          return String(difference.declared);
      }
    }
    expectTypeOf(label).returns.toEqualTypeOf<string | number>();
  });

  test('an exhaustiveness check over the named values does not compile', () => {
    function exhaustive(difference: Difference): never | undefined {
      switch (difference.setting) {
        case 'change':
        case 'dataLoss':
          return undefined;
        default: {
          // @ts-expect-error a later release may add a setting
          const unhandled: never = difference;
          return unhandled;
        }
      }
    }
    expectTypeOf(exhaustive).toBeFunction();
  });

  test('the member for a later value carries only the shared properties named', () => {
    expectTypeOf<
      Exclude<NonExhaustive<Change | DataLoss, 'setting', never>, Change | DataLoss>
    >().toEqualTypeOf<{ readonly setting: FutureCase }>();
  });

  test('a user cannot write a later value', () => {
    // @ts-expect-error the member for a later value cannot be built
    const forged: Difference = { setting: 'other', declared: '' };
    expectTypeOf(forged).not.toBeAny();
  });

  test('the form without a discriminant takes only a union of strings', () => {
    // @ts-expect-error a union of objects names the property that tells its members apart
    type Objects = NonExhaustive<Change | DataLoss>;
    // @ts-expect-error a union of numbers writes its catch-all member itself
    type Numbers = NonExhaustive<1 | 2>;
    expectTypeOf<Objects | Numbers>().not.toBeAny();
  });

  test('two discriminants compose, each with its own later value and its own shared properties', () => {
    type RenameField = {
      readonly kind: 'rename';
      readonly entity: 'field';
      readonly from: string;
      readonly to: string;
      readonly field: string;
    };
    type RenameModel = {
      readonly kind: 'rename';
      readonly entity: 'model';
      readonly from: string;
      readonly to: string;
      readonly model: string;
    };
    type Backfill = { readonly kind: 'backfill'; readonly entity: 'field'; readonly field: string };
    type Statement = NonExhaustive<
      NonExhaustive<RenameField | RenameModel, 'entity', 'kind'> | Backfill,
      'kind',
      'entity'
    >;
    expectTypeOf<Extract<Statement, { readonly kind: 'rename' }>['entity']>().toEqualTypeOf<
      'field' | 'model' | FutureCase
    >();
    expectTypeOf<
      Extract<Statement, { readonly kind: 'rename'; readonly entity: FutureCase }>
    >().toEqualTypeOf<{ readonly kind: 'rename'; readonly entity: FutureCase }>();
    expectTypeOf<Extract<Statement, { readonly kind: FutureCase }>>().toEqualTypeOf<{
      readonly kind: FutureCase;
      readonly entity: 'field' | 'model' | FutureCase;
    }>();
  });
});

test('a later value is still a string', () => {
  expectTypeOf<FutureCase>().toExtend<string>();
  expectTypeOf<'a case a later 8.x release adds'>().not.toExtend<FutureCase>();
});
