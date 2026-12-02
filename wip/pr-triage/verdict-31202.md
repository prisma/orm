# 31202 — fix(adapter-neon, adapter-ppg): use ?schema= from the connection URL for model queries (v7, Asadshah7950)

**What it changes.** `PrismaNeon` and `PrismaPostgresAdapter` read `?schema=` from their connection string when no `schema` option is given, so model queries use the same schema that migrate used. `adapter-ppg` gains a `schema` config option (it always reported `public`). `PrismaNeon` also accepts a bare string. READMEs updated.

**Safety.** Adapter source, unit tests (PPG client is mocked; Neon pools are not connected), READMEs. Clean.

**Checks.**
1. #31195 is open and filed by our team account. It asks for exactly this, "the same rule as adapter-pg", and states the done criteria (unit tests for fallback and precedence, README rule). It is a follow-up to the team's own #31197 for adapter-pg, which is **still open**.
2. Bug is in v7: `adapter-neon/src/neon.ts:272-274` reports `this.options?.schema` only; `adapter-ppg/src/ppg.ts` hard-codes `schemaName: 'public'`.
3. Right layer (the adapter reports the schema the client puts in queries).
4. Tests would fail without the change. Not executed; needs CI.
6. Partial. `PrismaNeonHttp` (the HTTP factory, `neon.ts:357-370`) also takes a connection string and still ignores `?schema=`. And the parsing differs from #31197: that one parses with `pg-connection-string`, takes the **last** of repeated `schema` parameters as `pg` does, and handles socket URLs; this one uses `URLSearchParams.get`, which takes the first. The three Postgres adapters should agree.
7. Not applicable.

**Direction.** Aligned: the team asked for it in #31195. Adding the `schema` option to `adapter-ppg` is a small new option, but it is the symmetry the issue requests and matches the other two adapters ([ADR 295](../../docs/architecture%20docs/adrs/ADR%20295%20-%20New%20features%20do%20not%20land%20on%20Prisma%207.md) allows a contributed change in line with Prisma 7's design). The behaviour change for users with a mismatched `?schema=` was decided and explained in #31197.

**Mechanical.** DCO passes. CI never approved.

**Verdict: Blocked on us.** It should follow #31197's final parsing rules, so #31197 lands first. Waiting on us since 2026-11-24.

**Draft reply (after #31197 merges).**

> Thank you, this is what #31195 asked for. Two changes so all three Postgres adapters behave the same: please parse `?schema=` the way #31197 now does for adapter-pg (it takes the last of repeated `schema` parameters, as `pg` does, and handles socket URLs), and give `PrismaNeonHttp` the same fallback, since it is also built from a connection string.
