# Postgres extensions: plan

Spec: [spec.md](spec.md), approved by Will on 2026-12-21. Coordinator: portia-56.

## Where work runs

Implementers and reviewers run as Orca workers on this machine (madden-agents). Will, 2026-12-21: start as many in parallel as useful. The contrib slices edit the same shared lists, so whichever merges second merges main and keeps both sets of entries.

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

S1, S3 and S5 have no dependencies on each other and run in parallel. S6 and S7 were stacked on S5; S8, S9 and S10 start together from S7.

## Rules for every slice

- **Validation:** the test files the slice adds or touches, typecheck and lint for the packages it touches, `pnpm lint:deps`. One `pnpm build` through the heavy-command lock when exports are final, to regenerate the committed `api.txt`; CI's `api-lists` artifact covers the case where that is not enough. No whole suites, no builds in a loop. Database proof lives in the package's own tests, because tests under `test/integration/` run only in the merge queue.
- **The implementer owns its pull request until it merges** (Will, 2026-12-22): it watches checks with the drive skill's `wait-for-pr.sh`, fixes failures, answers and resolves every review thread (main requires all conversations resolved before a pull request joins the merge queue, and CodeRabbit opens new ones on each push), and reports when merged. Before pushing anything except a merge of main, it converts the pull request to draft and asks the coordinator, so no unreviewed commit merges; it leaves Will's threads for him, and restarts the watcher whenever it stops (at most two hours). `wait-for-pr.sh` exits when a pull request enters the merge queue (GitHub then reports auto-merge as off), so the owner keeps watching the queue until it merges. A pull request that changes a published `api.txt` needs an `## API changes` section in its description naming each changed export, or the "API changes named" check fails. A change in `packages/3-extensions/` needs an upgrade-instructions declaration under `upgrade-instructions/pending/<name>/` (`changes: []` when nothing changes for users), or `lint:publishability` fails. The coordinator writes the description and opens the pull request, and asks Will for review.
- **Operation types are a named object type** that the pack's `/pack` entry exports, with no `SqlQueryOperationTypes` wrapper, no private aliases over `CodecExpression` or `Expression`, and never an interface (which silently drops the operations). Otherwise TypeScript writes every signature out in full, and an exported contract that composes several packs exceeds the compiler's limit (TS7056). A declaration-emit source composes all the packs and reads an operation of each back.
- **Every operation is tested against the database with a null and an empty value**, and a README example is copied from its test with every condition the test has. ltree's `lca` failed the whole query on one null path, and its README example failed on any tree with a root row. A result that can be null when no input is null is typed nullable.
- **Work that builds or changes something runs in the workspace it belongs to,** as a worker started there. A review pass may be a subagent of the coordinator, but it only reads: it does not copy, link or edit the project to try something; it marks the finding open and the implementer runs the experiment. An agent that meets a permission it does not need skips the step and tells the coordinator; Will should not see the prompt.
- **Infix operations parenthesize** each operand and the whole expression, `(({{self}}) <-> ({{arg0}}))`, with a database test that passes a raw expression as each operand. Without it, a raw operand such as `body || ' x'` regroups and returns the wrong type (found on #31543).
- **`EXPLAIN` tests** turn sequential scans off with `SET LOCAL` inside the test's transaction, so the setting doesn't leak to later queries,, so a small table still shows the index.
- **Each contrib slice** (S5 to S10) meets the same checklist as S5: an entrypoint group of `@prisma/orm-postgres-contrib` with `shells.ts`, the facade's `package.json`, `publish-surface/test/shells.test.ts`, `architecture.config.json`, `ourExtensionOperationNames` and `api.txt`; the names from `wip/drive/postgres-extensions/names.md`; spec criteria 1 to 6, 9 and 10 as they apply; a README, plus its section in the `@prisma/orm-postgres-contrib` README and its line in the `prisma-8` skill.
- **The published README is what users read.** An application has only the published package's README in `node_modules`, so each published package carries the user content of its module README, kept equal by a test (as `contrib-readmes.test.ts` does for the contrib package), and examples use published names and today's config. The `prisma-8` skill stays short and points to the installed README's section. A skill change gets an agent-guidance trial (a fresh agent doing realistic tasks with only the skill and the installed READMEs) before its pull request; the first one, on 2026-12-22, is in `wip/drive/postgres-extensions/skill-trial.md`.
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
- **Status:** merged in #31542; the assumption holds (no change outside pgvector, apart from a docs-only CLI README sentence).
- **Notes:** the riskiest assumption of the spec. If the planner, the differ or the verifier rejects the form, stop and report: the index parts come back to Will.

### S2. pgvector distances, functions and nearest

- **Outcome:** every pgvector distance and function on `vector` is typed in the SQL query builder and the ORM client, and `_nearest` takes a distance.
- **Depends on:** S1 (the `EXPLAIN` tests use its indexes).
- **Acceptance criteria:** `l2Distance`, `negativeInnerProduct`, `innerProduct`, `l1Distance`, `vectorDims`, `vectorNorm`, `l2Normalize`, `subvector`, `binaryQuantize`, aggregates `avg` and `sum`; the half-precision option if the operation can read the column's dimension, otherwise recorded as follow-up in this plan; `_nearest(vector, number | { distance, maxDistance, precision })` with existing calls unchanged; spec criteria 2, 3 and 7; names on pgvector's `ourExtensionOperationNames` list if merged before 8.0.
- **Validation:** the package's touched tests, typecheck, lint; the `examples/prisma-8-demo` type test for collection methods.
- **Status:** merged in #31549.

### S3. PostGIS against a real database, and subtypes

- **Outcome:** PostGIS tests run in CI against a real PostGIS database. (Subtypes moved to follow-up; see Revisions.)
- **Depends on:** nothing.
- **Acceptance criteria:** the shared `test-packages` CI job runs on `postgis/postgis:15-3.5` and runs the package's integration tests, which fail rather than skip when the database is missing in CI (spec criterion 8); the existing seven operations, the codec and `contract infer` of the existing forms are tested against it.
- **Validation:** the package's touched tests locally against `docker compose` PostGIS, typecheck, lint; CI for the job itself.
- **Status:** merged in #31531.
- **Notes:** the only CI change in the project; the spec records it.

### S4. PostGIS functions, metres and nearest

- **Outcome:** the PostGIS functions an application query uses are typed, including distance in metres, and `_nearest` orders by `<->`.
- **Depends on:** S3.
- **Acceptance criteria:** the functions, metre functions and aggregates in the spec, each pinned by a unit test and checked against the database; `<field>_nearest(point, { maxDistance })` uses a GiST index, shown with `EXPLAIN`; README with the GiST, SP-GiST and BRIN indexes and the `geography` cast index.
- **Status:** Merged in #31546.

### S11. PostGIS operations take the `st` prefix

- **Why:** the PostGIS package gave geometry fields plain names such as `equals` (beside the built-in `eq`), `length` and `contains`, which read as built-ins and would be fixed once 8.0.1 shipped. Every PostGIS operation and aggregate is now `st` plus its old name (`stContains`, `stDwithin`, `stMakePoint`, `stExtent`); `<field>_nearest` is unchanged. Upgrade instructions cover the seven names rc.29 had.
- **Status:** Merged in #31571, in rc.30 and 8.0.1.

### S12. What an existing application meets, from a user review

- **Why:** a review from the users' side (2026-12-23) found that a Prisma 7 application with a vector column and an HNSW index made by hand is not told that `db update` drops that index, that the PostGIS quick-start orders "nearest" by degrees, and that a `geometry(Point, 4326)` column has no documented way through.
- **Acceptance criteria:** pgvector's README has a "Prisma 7 projects" section and an integration test for criterion 9's pgvector case; a filtered `_nearest` example with `SET LOCAL hnsw.iterative_scan`, tested; PostGIS's quick-start orders by metres or says it orders by degrees, and its README gives both routes for a subtype column (a `Raw` field, or `ALTER` to `geometry(Geometry, 4326)`) and a line for Prisma Postgres users; pgvector's README says the later per-column index form renames, and so rebuilds, the index.
- **Status:** Merged in #31588; schema names and adoption wording in #31589.

### S5. pg_trgm

- **Outcome:** text fields gain trigram similarity, and a trigram index can be declared.
- **Status:** merged in #31543.
- **Depends on:** nothing.
- **Acceptance criteria:** the first new entrypoint group of `@prisma/orm-postgres-contrib` after citext, with every list entry the Boundary names; the prefixed operations in the spec on every text field; GIN and GiST trigram expression indexes created and used by `ilike` and `%` (`EXPLAIN`); a test pinning what a Prisma 7 schema listing `pg_trgm` produces (no map entry: the map only links Prisma 7 native types to packages); spec criteria 2 to 5 and 10.
- **Notes:** sets the pattern for the contrib packages that follow; the reviewer checks it as the model for them.

### S6. unaccent and fuzzystrmatch

- **Outcome:** accent-insensitive and fuzzy matching on text fields.
- **Status:** merged in #31551.
- **Depends on:** S5.
- **Acceptance criteria:** `unaccent` used as `fns.ilike(fns.unaccent(p.name), pattern)` in the ORM and the SQL query builder, tested; the `fuzzy*` operations; the `unaccent` index: the wrapper function created with raw SQL (a `rawSql` step in a planned migration, or by hand before `db init`), and the trigram index over it declared in the contract.

### S7. ltree

- **Outcome:** a tree-path column type with its hierarchy queries and GiST index.
- **Depends on:** S5 (pattern), S6 merged or rebased (shared lists).
- **Acceptance criteria:** `ltree` type and codec, `lquery` and `ltxtquery` argument types, the operations in the spec, GiST index; spec criteria 1 to 6, 9 and 10; README section on replacing a Prisma 7 `Unsupported("ltree")` field.
- **Status:** merged in #31554.

### S8. pgcrypto

- **Outcome:** hashing and encryption functions in queries, and in writes if the ORM accepts expressions there.
- **Depends on:** S7.
- **Acceptance criteria:** the `pgcrypto*` operations; a test that shows whether they work in `create` and `update` values, with the README saying which.
- **Status:** Merged in #31584; ships in 8.1. `update` takes the operations in the SQL query builder and the ORM client; `create`, `createAll`, `insert` and `upsert` refuse them in the types, and the README shows how to create a row with a hash.

### S9. hstore, btree_gin and btree_gist

- **Outcome:** a key-value column type, and docs proving GIN and GiST work on ordinary columns.
- **Depends on:** S8.
- **Acceptance criteria:** `hstore` type, codec, operations and GIN and GiST indexes; for btree_gin and btree_gist, an integration test each that declares the extension and creates a multi-column GIN or GiST index over ordinary columns, and a docs section.
- **Status:** Merged in #31581; ships in 8.1.

### S10. cube (intarray was cut; see Revisions)

- **Outcome:** the last contrib package.
- **Depends on:** S9.
- **Acceptance criteria:** as the spec lists for cube.
- **Status:** Merged in #31586; ships in 8.1.

### W1 and W2 are on hold

Will, 2026-12-21: hold the listings, docs pages and issue replies. He will test the extension submission page with the new extensions once they are released on npm. W1 and W2 start only when he says so. On 2026-12-23, after QA of the live directory, he had the site's problems sent to its owner and W2 go ahead.

### W1. prisma/web: pgvector and PostGIS pages

- **Outcome:** `using-extensions.mdx` and `postgis.mdx` show the new surface.
- **Depends on:** S2 and S4 merged and released.
- **Notes:** a pull request in `prisma/web`.

### W2. prisma/web: contrib listings

- **Outcome:** citext and every new contrib module are listed at prisma.io/extensions and in the docs catalog; ParadeDB's stale entry fixed.
- **Depends on:** S10 (or the last contrib slice that ships) merged and released.
- **Status:** the five 8.0.1 modules (citext, pg_trgm, unaccent, fuzzystrmatch, ltree) merged in prisma/web#9258, after prisma/web#9255 let one package have several listings; hstore, pgcrypto and cube are listed once 8.1 is released.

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

Manual QA across the packages; replies on the `prisma/orm` issues the spec lists, as each package ships; the follow-up list (the prisma-8 skill's description says not to use it for Prisma 7, so it may not load for an app moving its extension columns (found by S12; check with the migration evals before changing it), PostGIS nearest-first in metres, through `<->` on the `geography` cast, as an option on `_nearest`; PostGIS subtypes, the first SQL family follow-up; a note in `db verify`'s output that an expression was not compared; a `<field>_nearest` method for cube, as PostGIS has (additive; the ORM orders by `cubeDistance` meanwhile), list results in the ORM, which get the methods of a single element (found by S9; ORM client), one name on several codecs, operator classes per column, operator classes in introspection, `geography`, `halfvec` and `sparsevec`, 3D geometry, geometry subtypes, `geometry[]` lists, PostGIS nearest in metres, earthdistance, operation results typed never-null on nullable columns (now a required GA item, stream 6 row 36, owned by the nullable-op-results session, which will ask our open pull requests to adopt its pattern; no README warnings meanwhile), the Prisma 7 `ops:` refusal message, which tells users to remove `ops:` although a trigram index then fails to create (SQL family), a shared type for text operands so packages don't copy it (SQL family), a way for a contract to declare a function, or for a pack to render an operation as the user's wrapper, so the `unaccent` index needs no raw SQL; three documentation gaps from the ltree trial (the `prisma-8` skill's `debug.md` points to a repository path for SQL driver errors and does not say which error carries `sqlState`; the contrib README's setup example has no `db` connection); the same named type for the Postgres target's own operations, which are now the largest part of an emitted contract; the Postgres renderer grouping an operation's operands itself, so no package has to (the target's own full-text `@@` template has the ungrouped form today); a select alias that matches a column name taking the column's type in the SQL query builder (found by S6; SQL family), the `spatial_ref_sys` replan (GA plan stream 6 row 33, owned by the GA coordinator), and whether PSL and TypeScript write different storage JSON for the same index (`options` left out versus `{}`); `create`, `insert`, `upsert` and the query builder's object-form `update` store the JSON of a query expression forced past their types instead of refusing it (found by S8; SQL family and ORM client); a column default with a string argument, such as `encode(gen_random_bytes(16), 'hex')`, fails the schema check of `db init` because PostgreSQL reads it back with a `::text` cast (found by S8 on Prisma 8 and Prisma 7 schemas; Postgres target); the doc comment on `ourExtensionOperationNames` describing the empty entry of a module first released after 8.0 (SQL family)) moved to Linear or the GA plan; this folder deleted.

## Revisions

- 2026-12-22: a result that is null when an operand is null follows prisma/orm#31557: two overloads, first operands that cannot be null with `nullable: false`, then operands of any nullability with `nullable: true` (last, because ORM field methods read the last overload), and `returns: returnsNullOnNullInput(codecId, operands)` from `@internal/sql-relational-core/expression`, given the operands before `toExpr`. An operation that can be null with no null operand keeps one signature with `nullable: true`. pgcrypto, hstore and cube switch once #31557 is on `main`, before they merge.
- 2026-12-22: packages that ship in 8.1 (pgcrypto, hstore, cube) have an empty entry in `ourExtensionOperationNames` from the start, because that list records the names our extensions have in 8.0 (ADR 342). Their `operation-names.test.ts` requires that none of their operations is on it. They do not merge before 8.0 is cut.

- 2026-12-22: the final 8.0 release candidate is cut today. pgcrypto, hstore and cube ship in 8.1 and do not merge before the cut. The clean-up of duplicate exports in pgvector, PostGIS and citext's `/runtime` was considered and dropped: carrying them through 8.x harms no user.

- 2026-12-22: intarray is cut (S10's implementer, with evidence in `wip/drive/postgres-extensions/S10/intarray-findings.md`). The ORM client types a list field as a single value, so none of its operations type-check there. And once the extension is installed, a normal GIN index on an `Int[]` column stops serving `@>` and `&&`, and `@>` fails on arrays with nulls. The built-in array operators cover most of what it offers. S10 is now cube alone.

- 2026-12-22: S8 (pgcrypto), S9 (hstore, btree_gin, btree_gist) and S10 (intarray, cube) are built in parallel from the ltree branch, not one after another: their conflicts are entries in the same lists, which a merge resolves in minutes, and waiting cost more. T1 (the template) started beside them, on the released packages; creating its repository still waits for Will.

- 2026-12-22: Will decided to ship the expression form for operator classes in 8.0 and add a structured operator class on index columns (like `sort()`) later in 8.x (GA plan stream 6 row 31). Moving an index from one form to the other rebuilds it once, because the hash in its name changes. The READMEs already call the expression form the current one.
- 2026-12-24: The contract, migrations and `db verify` carry an operator class per index column (`opclasses`, a record beside `columns`), and the Prisma 7 source reads `ops:` into it (TML-3274). Still to come: syntax in Prisma 8's schema and TypeScript contracts, and `contract infer` (TML-4417).

- 2026-12-21: first version.
- 2026-12-21: the Prisma 7 map gets no entries for the new packages: it only maps Prisma 7 native types to packages (S5's implementer). `geometry[]` columns added to follow-up (S3). S2 and S4 started, stacked on S1 and S3.
- 2026-12-21: principal engineer review. PostGIS tests run in the shared `test-packages` CI job with its image switched to `postgis/postgis:15-3.5`, so no pull request fails for lack of PostGIS. Added the rules for every slice. S4 starts by listing its final function set, and splits into two pull requests if the list is long. T1's check that the published packages are enough runs early, beside S1.
- 2026-12-21: PostGIS subtypes moved to follow-up: data type texts take integer placeholders only (S3's implementer). S3 is now the CI job and real-database tests. The devrel and open-source review added README notes, a single name table settled in S5 (`wip/drive/postgres-extensions/names.md`), and the template's contribution path, licence and development-build CI job.
- 2026-12-21: W1, W2 and the issue replies held until the packages are released, at Will's request. Slices may run in parallel without the two-at-a-time limit.
- 2026-12-23: S12 added after a review from the users' side (Primer's trial of a user reviewer), checked against the code in `wip/drive/postgres-extensions/primer-review-check.md`.
- 2026-12-22: S11 added after Serhii pointed out PostGIS's plain names. Every operation in the packages we add now takes its module's prefix (hstore and cube renamed on their branches); pgvector and ltree keep theirs.
