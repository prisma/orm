# Porting rules

The rules every test in this corpus is ported and reviewed by. [`README.md`](./README.md) describes the corpus and how to add a suite; [`inventory.md`](./inventory.md) lists which upstream suites are in scope; [`checklists/`](./checklists/README.md) is the per-test ledger.

## Surface mapping

Which Prisma 8 public surface each upstream surface ports onto. The engines' wire protocols (the query engine's JSON and GraphQL protocol, and the schema engine's JSON-RPC over stdio) are not reimplemented; engine tests are re-expressed through these surfaces.

| Upstream surface | Prisma 8 surface |
| --- | --- |
| Prisma Client queries and writes (`findMany`, `create`, `$transaction`, …) | The ORM of the public facade, such as `postgres({ contract, pg })`, with interactive transactions through its `transaction(...)` (see [`README.md`](./README.md) § Adding a suite); on MongoDB, the MongoDB ORM (`mongoOrm()`) |
| Prisma Client raw queries (`$queryRaw`, `$executeRaw`) | The facade's raw SQL lane, `raw` |
| Query engine `connector_test` (a protocol request and a JSON response snapshot) | An ORM or `sql()` query that produces the same result data, asserted with explicit `toEqual` |
| Schema engine JSON-RPC (`createMigration`, `applyMigrations`, `diff`, `schemaPush`, `evaluateDataLoss`, `introspect`, `dbExecute`, …) and `prisma migrate` and `prisma db` CLI tests | Prisma 8 CLI commands (`migration new`, `migration plan`, `migration status`, `db migrate`, `db init`, `db update`, `db verify`, `db schema`, …) and the CLI's Control API; see the patterns in `test/integration/test/cli-journeys/` |
| `prisma` CLI (validate, format, generate, init, version) | The Prisma 8 equivalent where one exists (`contract format`, `contract emit`, …); otherwise `non-ported` |
| Schema definitions (`schema.prisma` fragments) | Prisma 8 PSL, or the TypeScript contract builders where PSL cannot express the source schema; PSL is preferred when the schema translates one to one |

## Faithfulness (the porting contract)

Every ported test must satisfy all three, and the reviewer gate judges exactly these:

1. **Same database schema** — the source test's models/tables, columns, types, constraints, and relations, translated to Prisma 8 contract authoring (PSL). No simplifying the schema to dodge an unsupported construct.
2. **Logically the same query** — the same operation with the same inputs through Prisma 8's nearest public API per the surface mapping. API-shape translation (`findMany` → `.where().all()`) is expected; changing what the query does is not.
3. **The same assertions** — the same expected data, ordering, counts, and error conditions. Error-code assertions map to Prisma 8's equivalent error condition; snapshot assertions become explicit equality assertions on the equivalent payload.

## No workarounds — THE hard gate (read this before porting anything)

**A ported test must exercise the same thing the upstream test exists to verify. If it cannot, it is NOT ported — it is `non-ported` (can't be expressed) or `test.fails` (expressed faithfully but fails today). Producing a green test that verifies something *different* is strictly worse than an honest `non-ported.md` line: it is a false positive that corrupts the ledger and lies about Prisma 8's coverage.**

**The subject test.** Before porting, name the test's SUBJECT in one phrase — the specific behaviour/feature/input/mechanism it exists to prove (not "it returns some rows"). Then ask: *does Prisma 8's public API let me exercise that exact subject?*
- **Yes** → port it (passing, or `test.fails` if it runs but the result diverges).
- **No** → `non-ported.md`. Do **NOT** reach for a different mechanism that happens to produce a passing assertion.

**Allowed — API-shape translation** (syntax changes that preserve the subject):
- `findMany({ where })` → `.where().all()`; `findUnique({ where: pk })` → `.where(pk).all()` then the single row; `updateMany(data)` → `.updateAll(data)`; `count` → `.aggregate(a => ({ n: a.count() }))` on the SQL ORM. The MongoDB ORM has no read-side `aggregate()` or `count()`, so a MongoDB count test is `non-ported`.
- Snapshot/inline-snapshot → explicit `toEqual` on the same payload. Prisma error code → the equivalent Prisma 8 error *condition* on the same operation.
- Result-type shape that Prisma 8 genuinely uses (Numeric branded string vs `Prisma.Decimal`, `Uint8Array` vs `Buffer`) — assert Prisma 8's real shape of the *same value*.

**FORBIDDEN — feature substitution (this is a workaround; the test becomes `non-ported`/`test.fails` instead):**
- Swapping the **mechanism under test** for a different supported one — e.g. a `$queryRaw`/`$executeRaw` raw-SQL test rewritten as an ORM `.where().all()` query. Raw-SQL execution is the subject; the ORM is a different feature. → `non-ported`.
- Swapping the **input under test** — e.g. a "Decimal.js instance input" test rewritten to pass a string; a `Prisma.skip` sentinel test rewritten without it. The input form is the subject. → `non-ported`.
- Replacing an **unsupported operation** with a hand-rolled emulation — atomic `{ increment: 1 }` → read-modify-write; nested relation `create`/`update`/`updateMany` → manually inserting join/child rows; `_count`-in-`include` → a separate `aggregate` query. → `non-ported`, or `test.fails` if you write the faithful (unsupported) call and it throws.
- Silently accepting **different semantics** — inclusive cursor asserted against Prisma 8's exclusive cursor and "fixed" by changing the expected rows. Write the faithful cursor call and mark `test.fails`.
- **Weakening the assertion** to pass — dropping the count/ordering/exact-value the upstream test asserts, or asserting only "does not throw" when upstream checks a value. If Prisma 8 can't produce the asserted result, that's `test.fails`, not a weaker green.
- **Under-porting a matrix** — porting 4 of 63 cases and checking the rest off. Port every in-scope case, or, if the whole phenomenon doesn't exist in Prisma 8 (e.g. client-codegen name collisions), `non-ported` the suite with that reason — don't ship a green that tests nothing.
- **Dropping type-level assertions** — see below. `expectTypeOf`/`@ts-expect-error` assertions are part of what the test verifies and Prisma 8 CAN express them; silently deleting them (keeping only the runtime half) is weakening the port.
- **In-memory post-processing to satisfy an assertion** — sorting, filtering, grouping, or aggregating the ORM result in JS (`result.sort(...)`, `.filter(...)`, a hand-rolled sum/count) to reproduce what the upstream query asked the *database* to do. The database does the work through the ORM, or the test is `test.fails`/`non-ported`. (Mirroring an in-JS post-step the upstream test itself performs — e.g. upstream also calls `result.sort()` — is fine; substituting a query-level `orderBy`/`where`/aggregate with a JS one is not. A `groupBy` whose `orderBy` Prisma 8 cannot express is `non-ported`, not a JS `.sort()`.)
- **`_count: true` all-relations shorthand** — Prisma's `select: { _count: true }` returns a count of *every* relation; Prisma 8 has no all-relations-count surface → `non-ported`. (This is the ONLY `_count` case that's non-portable: a *specific* relation count — `_count: { select: { posts: true } }` — IS faithfully ported via `include('posts', p => p.count())` on the SQL ORM, which is the correct mechanism, not a substitution. The MongoDB ORM's `include` takes only a relation name, so on MongoDB a relation count is `non-ported`.)
- **Explicit `undefined` / sentinel inputs replaced by omission** — `select: undefined` / `include: undefined` / `Prisma.skip` / `Prisma.JsonNull` test how the API treats a *passed* value; *omitting* the argument tests something different → `non-ported`.
- **Prisma string operators mapped to `LIKE`** — `startsWith` / `endsWith` / `contains` / `mode: 'insensitive'` are not `.like()` / `.ilike()`: they are distinct operators with their own metacharacter escaping. Prisma 8 has no `startsWith`/`endsWith`/`contains`, so mapping them to `like`/`ilike` is feature-substitution → `non-ported`.

**Before writing a "not supported" `non-ported` reason, verify it against the public exports — a non-port that names a capability Prisma 8 actually has is a false negative that hides real coverage.** Confirmed-supported surfaces that must NOT be non-ported for "unsupported": **interactive transactions** — the high-level facade method `postgres({ contract, pg }).transaction(async tx => { … tx.orm.<ns>.<Model> … })` (this is the idiomatic API a user writes; `withTransaction` from `@internal/sql-runtime` is the low-level primitive it wraps — prefer the facade). A callback `$transaction(async tx => …)` ports to it; only the *array/batch* `$transaction([...])` form is genuinely absent, **`ilike`** (case-insensitive LIKE), **nested M:N create/connect through an explicit junction**, and **inline type assertions** (a type-only upstream test — `@ts-expect-error`/`expectTypeOf` with no runtime half — ports to an inline type assertion; "type-only" / "type-check-only" is NEVER by itself a non-port reason). Grep the package exports before asserting absence.

**Naming.** Ports use clear, descriptive names — fixtures, `with<Suite>` harness wrappers, and locals. No cutesy or opaque abbreviations (`withCMaR`); a reader should know what a helper is from its name.

**Type-level assertions are ported, not dropped, and NOT split into a separate file.** Prisma 8 has a typed public surface (the emitted `contract.d.ts` + the ORM's inferred result/where/create types) and first-class type-test infrastructure: `expectTypeOf` / `@ts-expect-error` are available (negative type tests are explicitly sanctioned by CLAUDE.md). So an upstream test's type assertions have a faithful home:
- Put the type assertions **INLINE in the same `it()`** as the runtime `expect(...)`, exactly as upstream keeps both in one `tests.ts`. `expectTypeOf(...)` / `@ts-expect-error` work in a `.test.ts` and are gated by `pnpm typecheck` (`tsc --noEmit` over `test/**/*`; vitest's esbuild silently strips type errors, so typecheck is the real gate). Do **not** create sibling `.test-d.ts` files — that splits a single upstream test across two files and drops the co-located runtime+type coupling. An upstream test asserting BOTH a type error and a runtime throw ports with both inline; if Prisma 8 type-rejects but does not throw at runtime, mark the test `it.fails`.
- `expectTypeOf(result).toMatchTypeOf<{ id: string; name: string }>()` / `.not.toBeAny()` → assert the Prisma 8 ORM's inferred row type the same way (see `test/integration/test/dsl-type-inference.test-d.ts` for the assertion vocabulary: `expectTypeOf<Row>().toHaveProperty(...)`, `.toEqualTypeOf<...>()`).
- Upstream `@ts-expect-error` on an invalid query (wrong field, wrong operator, wrong type) → `@ts-expect-error` on the equivalent invalid Prisma 8 ORM call, inline in the same `it()`. A whole `query-validation`-style suite of `@ts-expect-error` cases ports to inline `@ts-expect-error` assertions on the equivalent invalid ORM calls — it is **portable**, not "type-only → non-ported".
- **When a type assertion IS non-portable:** only when it names a *Prisma-generated* type that has no Prisma 8 equivalent (`Prisma.UuidFilter`, `Prisma.AtLeast<…>`, generated `PrismaClient` shapes) AND the underlying constraint cannot be re-expressed against a Prisma 8 type. Then that individual assertion is `non-ported` with that precise reason — but first check whether the constraint (e.g. "`contains` is not allowed on a UUID filter") can be re-expressed as `@ts-expect-error` on the Prisma 8 filter type; if it can, port it.
- Out of scope remains only the *dedicated* upstream type-test directories called out in [`inventory.md`](./inventory.md) (`packages/client/src/__tests__/types/**`), not the type assertions embedded in in-scope functional suites.

**Litmus for the reviewer (reject the port if any is "yes"):** Did the port change the *mechanism*, the *input*, or the *asserted result* relative to upstream, in order to pass? Would this test still pass if Prisma 8's missing feature were suddenly added and behaved like Prisma's? (A faithful `test.fails` would flip to green; a workaround wouldn't change.)

Faithfulness takes precedence over local test-style rules (e.g. the sql-orm-client whole-shape-assertion rule) inside `test/ports/**`; repo-wide mechanical rules (no `should` in titles, no `any`, lint) still apply. When in doubt, `non-ported` with a precise reason beats a clever green.

## Accounting

- The ledger is the checklist corpus at [`checklists/`](./checklists/README.md): one checkbox line per in-scope source test function/case (not per file), enumerated **up front, before any porting batch runs** — one checklist file per corpus segment, each line carrying the source test identifier, a one-line description, and its connector/provider applicability tags parsed from source.
- **Checkbox protocol**: boxes start `[ ]`. The reviewer, and only the reviewer, checks `[x]`, and only once satisfied that the test is (a) faithfully ported and passing, (b) faithfully ported as `test.fails` with a `failing.md` entry, or (c) covered by a justified individual `non-ported.md` entry; for the legacy secondary suites, also (d) marked `covered-by` an already-ported functional test. Implementers never check boxes. Roll-up totals are counted from the checklists; the roll-up in [`README.md`](./README.md) says how.
- `non-ported.md` — one entry per test: exact source location (file path + test name), a one-line description of what it tests, and the specific reason it cannot be ported. No grouped or generalized entries.
- `failing.md` — one entry per `test.fails` test: ported-test location and the reason for the failure (what Prisma 8 does instead / which gap it hits).
- Locations: `non-ported` entries live one file per suite at `test/integration/test/ports/prisma/non-ported/functional/<suite>/<suite>.md` (mirroring `functional/<suite>/`); `test.fails` entries live in the single `test/integration/test/ports/prisma/failing.md`. The engines corpus mirrors this under `test/integration/test/ports/engines/`.

## Corpus mechanics

- Target tree: `test/integration/test/ports/{prisma,engines}/`, mirroring source-suite structure beneath (e.g. `ports/prisma/functional/…`, `ports/prisma/issues/…`, `ports/engines/queries/…`). Each ported suite is its OWN directory `ports/prisma/functional/<suite>/` holding the `<suite>.test.ts` next to its co-located `_fixture/` (`contract.prisma` + `prisma.config.ts` + `generated/`); the test imports the contract from `./_fixture/generated/…` and the harness from `../../../_harness/…`. The `test/` path segment is what the package's vitest `include` picks up.
- Ported tests run under `pnpm test:integration`; given corpus scale, a dedicated vitest project/script (`pnpm test:ports`) may be split out for CI sharding, but the corpus must stay in CI either way.
- Databases: Postgres tests run on PGlite, Mongo tests on `MongoMemoryReplSet`. For upstream provider-matrix suites, port the postgres entry (and the mongo entry when the suite's matrix includes mongo); provider-exclusive suites for unsupported databases go to `non-ported.md`.
- Fixtures are **co-located** with their test at `ports/prisma/functional/<suite>/_fixture/` (a suite needing several schemas nests them under `_fixture/<variant>/`). A schema genuinely shared by two suites is **duplicated** into each suite's `_fixture/` so every suite directory is self-contained — cross-suite fixture imports are avoided. The one exception is listed in [`README.md`](./README.md) § Exceptions: the representative schemas shared by the suites under `engines/writes/nested_mutations/`.
