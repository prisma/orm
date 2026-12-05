import type { FutureCase } from '@internal/utils/types';
import { expectTypeOf, test } from 'vitest';
import type { ArgType, ArgTypeKind, AttributeCtx } from '../src/attribute-spec/types';

type NamedValues<T> = T extends string ? (string extends T ? never : T) : never;

test('ArgTypeKind names exactly the kinds of argument types, and is open', () => {
  expectTypeOf<NamedValues<ArgTypeKind>>().toEqualTypeOf<
    Exclude<ArgType<unknown, AttributeCtx>['kind'], FutureCase>
  >();
  expectTypeOf<'later'>().toExtend<ArgTypeKind>();
});
