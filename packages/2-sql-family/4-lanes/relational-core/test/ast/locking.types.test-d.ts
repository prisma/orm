import { expectTypeOf, test } from 'vitest';
import type { LockWaitOptions } from '../../src/ast/locking';

type Neither = { readonly nowait?: never; readonly skipLocked?: never };
type Nowait = { readonly nowait?: true; readonly skipLocked?: never };
type SkipLocked = { readonly skipLocked?: true; readonly nowait?: never };

test('each wait option exists only under its flag', () => {
  expectTypeOf<LockWaitOptions<{ db: { forUpdate: true } }>>().toEqualTypeOf<Neither>();
  expectTypeOf<LockWaitOptions<{ db: { lockNowait: true } }>>().toEqualTypeOf<Nowait | Neither>();
  expectTypeOf<LockWaitOptions<{ db: { lockSkipLocked: true } }>>().toEqualTypeOf<
    SkipLocked | Neither
  >();
  expectTypeOf<LockWaitOptions<{ db: { lockNowait: true; lockSkipLocked: true } }>>().toEqualTypeOf<
    Nowait | SkipLocked | Neither
  >();
});

test('a flag typed boolean offers neither option', () => {
  expectTypeOf<
    LockWaitOptions<{ sql: { lockNowait: boolean; lockSkipLocked: boolean } }>
  >().toEqualTypeOf<Neither>();
});
