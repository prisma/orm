# Postgres extensions: plan

Spec: [spec.md](spec.md), approved by Will on 2026-12-21. Coordinator: portia-56.

## Where work runs

Implementers and reviewers run as Orca workers on this machine (madden-agents). Will, 2026-12-21: start as many in parallel as useful. The limit is conflicts, not machine load: the contrib slices edit the same shared lists, so they still run in sequence.

## Merge policy

Will approves each slice's pull request. Each goes through the implementer and reviewer loop and both `/drive-review` passes before it is marked ready.

## Order

```text
S1 pgvector indexes ──► S2 pgvector operations ──────────────────────┐
S3 PostGIS CI and subtypes ──► S4 PostGIS operations ────────────────┼──► W1 prisma/web: pgvector and PostGIS pages
S5 pg_trgm ──► S6 unaccent and fuzzystrmatch                         │
S5 ──► S7 ltree ──► S8 pgcrypto ──► S9 hstore, btree_gin, btree_gist ──► S10 intarray and cube ──► W2 prisma/web: contrib listings
S1 + S5 + S7 ──► T1 template ──► T2 template trial and ParadeDB
```

S1, S3 and S5 have no dependencies on each other and run in parallel. Contrib slices after S5 run one after another, because each adds an entrypoint group to `@prisma/orm-postgres-contrib` and an entry to the same shared lists, so parallel branches would conflict on every merge.

## Rules for every slice

- **Validation:** the test files the slice adds or touches, typecheck and lint for the packages it touches, `pnpm lint:deps`. One `pnpm build` through the heavy-command lock when exports are final, to regenerate the committed `api.txt`; CI's `api-lists` artifact covers the case where that is not enough. No whole suites, no builds in a loop. Database proof lives in the package's own tests, because tests under `test/integration/` run only in the merge queue.
- **The implementer owns its pull request until it merges** (Will, 2026-12-22): it watches checks with the drive skill's `wait-for-pr.sh`, fixes failures, answers and resolves every review thread (main requires all conversations resolved before a pull request joins the merge queue, and CodeRabbit opens new ones on each push), and reports when merged. Before pushing anything except a merge of main, it converts the pull request to draft and asks the coordinator, so no unreviewed commit merges; it leaves Will's threads for him, and restarts the watcher whenever it stops (at most two hours). A change in `packages/3-extensions/` needs an upgrade-instructions declaration under `upgrade-instructions/pending/<name>/` (`changes: []` when nothing changes for users), or `lint:publishability` fails. The coordinator writes the description and opens the pull request, and asks Will for review.
- **`EXPLAIN` tests** turn sequential scans off in the test's transaction, so a small table still shows the index.
- **Each contrib slice** (S5 to S10) meets the same checklist as S5: an entrypoint group of `@prisma/orm-postgres-contrib` with `shells.ts`, the facade's `package.json`, `publish-surface/test/shells.test.ts`, `architecture.config.json`, `ourExtensionOperationNames` and `api.txt`; the names from `wip/drive/postgres-extensions/names.md`; spec criteria 1 to 6, 9 and 10 as they apply; a README, plus its section in the `@prisma/orm-postgres-contrib` README and its line in the `prisma-8` skill.
- **Local PostGIS** runs with `docker run` (podman); `docker compose` does not work on this machine.
- **PGlite** in `@prisma/dev@0.27.0` bundles every contrib module the slices need, and `isn` and `seg`; only PostGIS needs a container.

## Slices

### S1. pgvector HNSW and IVFFlat indexes

- **Outcome:** a contract can declare an HNSW or IVFFlat index on a vector column with an operator class, and migrations create it.
- **Depends on:** nothing. Carries `spec.md` and this plan.
- **Acceptance criteria:**
  - `hnsw` (`m`, `ef_construction`) and `ivfflat` (`lists`) index types, with validators that refuse unknown keys and accept numbers or numeric strings.
  - Against PGlite with `vector`: an expression index for each of `vector_l2_ops`, `vector_ip_ops`, `vector_cosine_ops` and `vector_l1_ops` is planned, applied, and a second plan is empty (spec criterion 4).
  - `EXPLAIN` shows the index used for a cosine `ORDER BY ... LIMIT` (the existing `_nearest`).
  - Tests pin today's behaviour of a `map:` form and of `contract infer` on such an index, so the follow-up (GA plan row 32) can see the change.
  - The README section on indexes, with the notes the spec lists; the `db verify` docs line on expression indexes; ADR 313's last consequence corrected; notes on ADR 105 and ADR 116.
- **Validation:** the pgvector package's tests it adds or touches, `pnpm typecheck` and `pnpm lint` in the package, `pnpm lint:deps`.
- **Status:** Merged in #31542. The assumption holds (no change outside pgvector, apart from a docs-only CLI README sentence).
- **Notes:** the riskiest assumption of the spec. If the planner, the differ or the verifier rejects the form, stop and report: the index parts come back to Will.

### S2. pgvector distances, functions and nearest

- **Outcome:** every pgvector distance and function on `vector` is typed in the SQL query builder and the ORM client, and `_nearest` takes a distance.
- **Depends on:** S1 (the `EXPLAIN` tests use its indexes).
- **Acceptance criteria:** `l2Distance`, `negativeInnerProduct`, `innerProduct`, `l1Distance`, `vectorDims`, `vectorNorm`, `l2Normalize`, `subvector`, `binaryQuantize`, aggregates `avg` and `sum`; the half-precision option if the operation can read the column's dimension, otherwise recorded as follow-up in this plan; `_nearest(vector, number | { distance, maxDistance, precision })` with existing calls unchanged; spec criteria 2, 3 and 7; names on pgvector's `ourExtensionOperationNames` list if merged before 8.0.
- **Validation:** the package's touched tests, typecheck, lint; the `examples/prisma-8-demo` type test for collection methods.

### S3. PostGIS against a real database, and subtypes

- **Outcome:** PostGIS tests run in CI against a real PostGIS database. (Subtypes moved to follow-up; see Revisions.)
- **Depends on:** nothing.
- **Acceptance criteria:** the shared `test-packages` CI job runs on `postgis/postgis:15-3.5` and runs the package's integration tests, which fail rather than skip when the database is missing in CI (spec criterion 8); the existing seven operations, the codec and `contract infer` of the existing forms are tested against it.
- **Validation:** the package's touched tests locally against `docker compose` PostGIS, typecheck, lint; CI for the job itself.
- **Notes:** the only CI change in the project; the spec records it. Built: commits 232f21714c and c74558ca6b.

### S4. PostGIS functions, metres and nearest

- **Outcome:** the PostGIS functions an application query uses are typed, including distance in metres, and `_nearest` orders by `<->`.
- **Depends on:** S3.
- **Acceptance criteria:** the functions, metre functions and aggregates in the spec, each pinned by a unit test and checked against the database; `<field>_nearest(point, { maxDistance })` uses a GiST index, shown with `EXPLAIN`; README with the GiST, SP-GiST and BRIN indexes and the `geography` cast index.

### S5. pg_trgm

- **Outcome:** text fields gain trigram similarity, and a trigram index can be declared.
- **Depends on:** nothing.
- **Acceptance criteria:** the first new entrypoint group of `@prisma/orm-postgres-contrib` after citext, with every list entry the Boundary names; the prefixed operations in the spec on every text field; GIN and GiST trigram expression indexes created and used by `ilike` and `%` (`EXPLAIN`); a test pinning what a Prisma 7 schema listing `pg_trgm` produces (no map entry: the map only links Prisma 7 native types to packages); spec criteria 2 to 5 and 10.
- **Notes:** sets the pattern for the contrib packages that follow; the reviewer checks it as the model for them.

### S6. unaccent and fuzzystrmatch

- **Outcome:** accent-insensitive and fuzzy matching on text fields.
- **Depends on:** S5.
- **Acceptance criteria:** `unaccent` used as `fns.ilike(fns.unaccent(p.name), pattern)` in the ORM and the SQL query builder, tested; the `fuzzy*` operations; the README raw SQL for an `unaccent` index.

### S7. ltree

- **Outcome:** a tree-path column type with its hierarchy queries and GiST index.
- **Depends on:** S5 (pattern), S6 merged or rebased (shared lists).
- **Acceptance criteria:** `ltree` type and codec, `lquery` and `ltxtquery` argument types, the operations in the spec, GiST index; spec criteria 1 to 6, 9 and 10; README section on replacing a Prisma 7 `Unsupported("ltree")` field.

### S8. pgcrypto

- **Outcome:** hashing and encryption functions in queries, and in writes if the ORM accepts expressions there.
- **Depends on:** S7.
- **Acceptance criteria:** the `pgcrypto*` operations; a test that shows whether they work in `create` and `update` values, with the README saying which.

### S9. hstore, btree_gin and btree_gist

- **Outcome:** a key-value column type, and docs proving GIN and GiST work on ordinary columns.
- **Depends on:** S8.
- **Acceptance criteria:** `hstore` type, codec, operations and GIN and GiST indexes; for btree_gin and btree_gist, an integration test each that declares the extension and creates a multi-column GIN or GiST index over ordinary columns, and a docs section.

### S10. intarray and cube

- **Outcome:** the last two contrib packages. First to cut if time runs short.
- **Depends on:** S9.
- **Acceptance criteria:** as the spec lists for each; intarray's README states that its operations are typed for every list and valid on `Int[]` only.

### W1 and W2 are on hold

Will, 2026-12-21: hold the listings, docs pages and issue replies. He will test the extension submission page with the new extensions once they are released on npm. W1 and W2 start only when he says so.

### W1. prisma/web: pgvector and PostGIS pages

- **Outcome:** `using-extensions.mdx` and `postgis.mdx` show the new surface.
- **Depends on:** S2 and S4 merged and released.
- **Notes:** a pull request in `prisma/web`.

### W2. prisma/web: contrib listings

- **Outcome:** citext and every new contrib module are listed at prisma.io/extensions and in the docs catalog; ParadeDB's stale entry fixed.
- **Depends on:** S10 (or the last contrib slice that ships) merged and released.

### T1. Starter template

- **Outcome:** a template repository with a working example extension built on published packages only, its test harness, agent instructions and CI.
- **Depends on:** S1, S5 and S7 merged; Will's decision on the repository's name and home (spec open question), asked when S7 merges.
- **Checked early (2026-12-21, `wip/drive/postgres-extensions/published-surface.md`):** every name the pgvector, citext and PostGIS sources import is published. Only test support is not: the codec conformance testkit and the data-type checks are internal. So the template's codec tests fall back to round-trips against a real database unless we publish a conformance check, which is the test-kit decision T1 makes. ParadeDB's `DEVELOPING.md` records three more gaps for outside authors (the CLI's own toolchain copy needs `overrides`; a declared extension cannot install the extensions it requires; codec and data type checks are internal), which T1's agent instructions address.
- **Acceptance criteria:** first step, repeat the published-surface check for pg_trgm and ltree; anything missing comes back to Will before building. Then the template contents in the spec; spec criterion 12's first half; "Publish your own" in `prisma/web` points at it.

### T2. Template trial and ParadeDB

- **Outcome:** the template is proven by a fresh agent and by a real extension.
- **Depends on:** T1.
- **Acceptance criteria:** a fresh agent with only the template builds an extension for `isn` or `seg`; each place it got stuck is fixed; ParadeDB's repository moved onto the template; inviting the listed community authors is asked of Will.

## Close-out

Manual QA across the packages; replies on the `prisma/orm` issues the spec lists, as each package ships; the follow-up list (one name on several codecs, operator classes per column, operator classes in introspection, `geography`, `halfvec` and `sparsevec`, 3D geometry, geometry subtypes, `geometry[]` lists, PostGIS nearest in metres, earthdistance, operation results typed never-null on nullable columns (a pattern across the target and every package), and whether PSL and TypeScript write different storage JSON for the same index (`options` left out versus `{}`)) moved to Linear or the GA plan; this folder deleted.

## Revisions

- 2026-12-21: first version.
- 2026-12-21: the Prisma 7 map gets no entries for the new packages: it only maps Prisma 7 native types to packages (S5's implementer). `geometry[]` columns added to follow-up (S3). S2 and S4 started, stacked on S1 and S3.
- 2026-12-21: principal engineer review. PostGIS tests run in the shared `test-packages` CI job with its image switched to `postgis/postgis:15-3.5`, so no pull request fails for lack of PostGIS. Added the rules for every slice. S4 starts by listing its final function set, and splits into two pull requests if the list is long. T1's check that the published packages are enough runs early, beside S1.
- 2026-12-21: PostGIS subtypes moved to follow-up: data type texts take integer placeholders only (S3's implementer). S3 is now the CI job and real-database tests. The devrel and open-source review added README notes, a single name table settled in S5 (`wip/drive/postgres-extensions/names.md`), and the template's contribution path, licence and development-build CI job.
- 2026-12-21: W1, W2 and the issue replies held until the packages are released, at Will's request. Slices may run in parallel without the two-at-a-time limit.
