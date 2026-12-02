# Review spec for prisma/orm#29956 (inferred)

> **Inferred spec.** Written by the reviewing agent, not the author. Sources: the pull request title and body (prisma/orm#29956, base `v7`, head `c369464344`), issue prisma/orm#29897, and the diff. Expectations are inferred, not from an in-repo spec.

## Intent

`@prisma/adapter-pg` on Prisma 7 should use a pool the user passes in when that pool comes from a `pg`-compatible package other than the adapter's own copy of `pg` (for example `@yugabytedb/pg`, or a second copy of `pg` at another version). Today `PrismaPgAdapterFactory` checks `instanceof pg.Pool` against its own bundled class, so such a pool is treated as a `PoolConfig`, thrown away, and replaced by a new bundled pool.

## Functional requirements

1. A pool object that has the members the adapter uses is used as the external pool (`underlyingDriver()` returns that same object).
2. A real `pg.Pool` is still accepted as before, including error-listener add/remove and `disposeExternalPool`.
3. A `PoolConfig` object and a connection string are still treated as configuration.

## Non-goals

- Prisma 8 (`main`), which uses a different driver binding.
- Using the fork for the migration shadow database.

## Constraints

- Stable line: no breaking change to the public types of `@prisma/adapter-pg`.
- No new dependency.

## Acceptance criteria

- AC1: A pool that is not `instanceof` the bundled `pg.Pool` but has the required members is used as-is.
- AC2: A real bundled `pg.Pool` is still used as-is, with the error listener added and removed.
- AC3: A config object (including one whose `options` is a string) or a connection string still produces a new internal pool.
- AC4: The public types callers already rely on do not get narrower.

## Risks

- A too-loose runtime check could adopt a config object as a pool.
- Narrowing public types breaks user code at compile time.
