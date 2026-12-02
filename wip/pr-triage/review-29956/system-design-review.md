# System design review: prisma/orm#29956

Range: `origin/v7...c369464344` (pull request head). Three files: `packages/adapter-pg/src/pg.ts`, `packages/adapter-pg/src/__tests__/pg.test.ts`, new `packages/adapter-pg/src/__tests__/pg-pool-compatible.test.ts`. No `.drive/CODE-REVIEW.md` on `v7`.

## What problem is solved

On `v7`, `PrismaPgAdapterFactory` decides "pool or config?" with `poolOrConfig instanceof pg.Pool` (`packages/adapter-pg/src/pg.ts:334`). Class identity is per module copy, so a pool from a fork (`@yugabytedb/pg` ships its own `Pool` class) or from a second installed copy of `pg` fails the check. It then falls to the config branch (`pg.ts:340-342`), and `connect()` builds `new pg.Pool(this.config)` from the pool object (`pg.ts:347`). The user's pool is silently discarded. The bug is real and the change fixes its cause: the identity check.

## Two separate changes in one

1. **Runtime:** replace `instanceof` with a structural check, `isPgPoolLike`. This is the actual fix.
2. **Types:** replace `type StdClient = pg.Pool` (`pg.ts:28`) with a hand-written structural type, and retype the constructor parameter, `externalPool` and `underlyingDriver()` to it.

The second change is not needed for the reported problem. `@types/pg` declares `Pool` as a class with no private or protected members (`@types/pg/index.d.ts:179`), so TypeScript already compares it structurally: a fork's pool with the same public shape is already assignable to `pg.Pool`. `@yugabytedb/pg` users typically have no separate types at all, in which case the pool is `any` and passes either way.

The type change has a cost. `underlyingDriver()` was public and returned `pg.Pool` (`pg.ts:319`); it now returns a non-exported type with eight members. A user who calls `(await adapter.connect()).underlyingDriver().totalCount`, `.emit(...)` or the callback form of `query` stops compiling. The pull request's own edit to `pg.test.ts` (adding `as pg.Pool` before `.emit`) shows exactly this. The other adapters on `v7` return their driver's own pool type from `underlyingDriver()` (`adapter-neon/src/neon.ts:286`, `adapter-mariadb/src/mariadb.ts:255`), so the change also breaks that symmetry.

## Naming and typology

`StdClient` was an alias for `pg.Pool`; it now names a structural subset. The name was internal and stays internal, so no new concept leaks except through `underlyingDriver()`'s return type, which users cannot name. `isPgPoolLike` says what it checks.

## Boundaries

Only `adapter-pg` changes. No dependency direction changes.

## Test strategy

The property to prove is "a pool that is not the bundled class is used as-is, and configs are still configs". The new test file proves the first with a class that is not `pg.Pool` and asserts identity of `underlyingDriver()`. The existing external-pool test (`pg.test.ts` "should add and remove error event listener when using an external Pool") keeps the real `pg.Pool` path covered.

## Recommendation

Keep the runtime check; drop the public type change. Keep `StdClient = pg.Pool`, have `isPgPoolLike` narrow to `pg.Pool`, and keep `underlyingDriver(): pg.Pool`. That fixes the bug with no change to public types.
