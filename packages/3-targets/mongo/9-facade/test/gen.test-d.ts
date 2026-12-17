import { expectTypeOf, test } from 'vitest';
import { gen } from '../src/exports/contract-builder';

test('gen holds exactly the generator functions the family and target declare', () => {
  expectTypeOf<keyof typeof gen>().toEqualTypeOf<
    'now' | 'uuid' | 'cuid' | 'ulid' | 'ksuid' | 'nanoid'
  >();
  expectTypeOf(gen.now).parameters.toEqualTypeOf<[]>();
  // @ts-expect-error now takes no argument
  gen.now(1);
});

test('the identifier functions take their arguments by position', () => {
  expectTypeOf(gen.uuid).parameters.toEqualTypeOf<[argument?: 4 | 7]>();
  expectTypeOf(gen.cuid).parameters.toEqualTypeOf<[argument: 2]>();
  expectTypeOf(gen.nanoid).parameters.toEqualTypeOf<[argument?: number]>();
  expectTypeOf(gen.ulid).parameters.toEqualTypeOf<[]>();
  // @ts-expect-error uuid takes version 4 or 7
  gen.uuid(5);
});
