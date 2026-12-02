# #29956 fix(adapter-pg): accept pg-compatible pool implementations structurally

Base `v7` (moved from `7.9.x` at our request), author `SnowingFox`, opened 2026-08-10, last push 2026-10-24, signed off.

**What it changes.** `PrismaPg` checks for a pool by its shape (`query`, `connect`, `end`, `on`, `removeListener` and an `options` object) instead of `instanceof pg.Pool`. The adapter's internal pool type becomes a structural interface. Tests cover a pool-like class that is not the bundled `pg.Pool`, and a config object that looks a bit like a pool.

**Safety.** Source and unit tests. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29897 is open, filed by someone else: YugabyteDB's fork of `pg`.
2. Bug present, and wider than forks. `pg` is a dependency of `@prisma/adapter-pg`, not a peer dependency (`packages/adapter-pg/package.json` on `v7`). So an app whose own `pg` resolves to a different copy fails `poolOrConfig instanceof pg.Pool` (`pg.ts:334`). The adapter then treats the user's pool as a config object and quietly creates a new pool from it.
3. Right layer: yes. `adapter-mariadb` already checks structurally (`isPool`, `mariadb.ts:319`).
4. Tests: present, written to fail on the old check. Not executed; CI never approved.
5. Same mistake elsewhere: `adapter-planetscale` uses `arg instanceof planetScale.Client` (`planetscale.ts:264`). It should be fixed here or listed.

**Review points.** `underlyingDriver()` now returns the structural type instead of `pg.Pool`. Code that reads pool members outside that type (for example `totalCount`) through it would stop compiling. Typing the factory generically over the pool, or keeping `pg.Pool` as the return type, would avoid that. CodeRabbit's remaining type-hygiene notes (`any` in the type, a bare `as`) are minor.

**Verdict: Approve CI and review.** Waiting on us since 2026-08-11. The author did everything we asked that day.

**Next step.** Approve CI, then review the `underlyingDriver()` type change and the planetscale case.
