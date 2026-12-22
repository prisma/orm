import { expectTypeOf, test } from 'vitest';
import type { LockWaitOptions } from '../../src/ast/locking';

type Neither = { readonly nowait?: never; readonly skipLocked?: never };
type Nowait = { readonly nowait?: true; readonly skipLocked?: never };
type SkipLocked = { readonly skipLocked?: true; readonly nowait?: never };

test('each wait option exists only when its key is in the list', () => {
  expectTypeOf<LockWaitOptions<readonly ['db.forUpdate']>>().toEqualTypeOf<Neither>();
  expectTypeOf<LockWaitOptions<readonly ['db.lockNowait']>>().toEqualTypeOf<Nowait | Neither>();
  expectTypeOf<LockWaitOptions<readonly ['db.lockSkipLocked']>>().toEqualTypeOf<
    SkipLocked | Neither
  >();
  expectTypeOf<LockWaitOptions<readonly ['db.lockNowait', 'db.lockSkipLocked']>>().toEqualTypeOf<
    Nowait | SkipLocked | Neither
  >();
});

test('a list whose keys the type does not know offers neither option', () => {
  expectTypeOf<LockWaitOptions<readonly string[]>>().toEqualTypeOf<Neither>();
});
