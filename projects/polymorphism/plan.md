# Polymorphism is production-ready on PostgreSQL — Plan

**Spec:** `projects/polymorphism/spec.md`. **Linear:** TML-4108. **Coordinator:** menelaus-48.

## At a glance

Nine slices, after three open pull requests from another author land. Three slices can start at once: the derived check for required variant fields (it holds the riskiest assumption, about the migration planner), a variant's own fields after `variant()`, and the contract refusals. Writes through a variant and the refusal of custom classes for variants come next, and variant collections (`db.Bug`) last among the client slices, so that `db.Bug` arrives with correct fields, inputs and refusals. Every slice changes what compiles, what a call does, or what a contract emits, so all land before 8.0.

The spec and this plan go into the first slice pull request to open. The new ADR lands with slice 3, which builds the behaviour it records.

## Status

| Slice | State |
| --- | --- |
| Step 0 | Merged (#31105, #31117, #31118) |
| 1 | Merged (#31520) |
| 2 | Merged (#31552) |
| 2b | Merged (#31553) |
| 4 | Merged (#31555) |
| 3 | Merged (#31565) |
| 3a | Merged (#31516) |
| 5 | Merged (#31521) |
| 6 | Merged (#31541) |
| 7 | Not started |
| Create keys, a bug fix after 8.0.1 | Built, in review. Must not merge until 8.0.1 is released |

## Pull requests from another author

prisma/orm#31117 (`select`, `include` and relation callbacks on creates of a variant with its own table) and #31118 (upsert refuses another variant's key) are by StevenMcClankerton, Serhii's bot. Both are stacked on #31105 (ten known client failures as `it.fails` tests), also unmerged, with #31119 in the same stack. Both fail Lint and have not moved since 2026-12-18. They overlap slices 2 to 4 in `collection-graphs.ts`, `nested-mutations.ts` and `collection.ts`.

Step 0, by the coordinator, before slices 2 and 4 branch: review #31105, #31117 and #31118 with the Drive passes, comment on each with what blocks it, and ask the author to land them, merging `main` in (no rebase). If they cannot land within two working days, the coordinator asks the author to close them, and each becomes a slice of its own built from the author's commit and credited to them: #31117's create path ahead of slice 4, #31118's upsert refusal ahead of slice 2b. Slices 1 and 5 do not wait for this.

Spec 13 is delivered by #31117, with PostgreSQL tests. Spec 12's shared-table half is #31118's, which tests it only on SQLite: slice 2 adds the PostgreSQL integration test.

## Merge policy

Will approves each slice pull request when its four checks hold on the latest commit: CI passes; both final Drive reviews (system design and code) cover that commit and are satisfied; CodeRabbit and Gizmo have reviewed it and every thread they opened is fixed or answered, then resolved; it still does what the spec says. Until then the pull request is a draft. After approval, auto-merge (squash) goes on.

## Slices

### 1. `required-variant-fields` — the database enforces required fields of shared-table variants

- **Outcome:** a required field of a variant that shares its base's table is enforced by a derived check on the base table, one per column. `migration plan` writes it, marked as rows that may lack a value for `Bug.severity`; `db migrate` and `db update` stop on null bug rows naming `Bug.severity` and `--backfill`; with `--backfill Bug.severity` the plan fills only bug rows.
- **Depends on:** nothing.
- **Acceptance criteria:** spec 15, 16, 17; ADR 309 amendment.
- **Validation:** first, capture on main the emitted `contract.json` and `contract.d.ts` for the upgrade journey's schema and commit them as its starting fixture; write the spec 17 journey before the derivation. Then: SQL contract builder tests (one check per column, values through the codec, Postgres managed tables only); a `contract print` round trip; Postgres planner tests; the journey on PGlite through `db update` and `migration plan` + `db migrate`.
- **Notes — where the work is:**
  - Derivation: build the check beside the discriminator value set in `buildSqlContractFromDefinition` (`build-contract.ts`, around the value-set code). Add the kind to `CheckKind` and its suffix in `packages/2-sql-family/1-core/schema-ir/src/naming.ts`; recognise it in `contract-ts/src/derived-checks.ts` (`derivedCheckPrefixes`, `stripDerivedChecksFromNonManagedTables`); render it in the Postgres target's `core/check-expressions.ts`; include it in `psl-print/refusals.ts` `refuseUnderivedChecks` and its help text. `CheckExpressionInput` describes one column; extend it or build this check outside it.
  - Backfill: `packages/2-sql-family/9-family/src/core/migrations/required-column.ts` records `{ table, column, reason }` in `ops.json` and counts every row; it needs a variant condition (a new key in a stored format: check ADR 331's rule on format versions) and must count only the variant's rows. `field-of-column.ts` must name `Bug.severity`, not `Chore.severity`, for a shared column. Adding a check today fails as `RowsFailingCheck`; this check needs the `RowsWithoutValue` marking `SET NOT NULL` has. Add a Postgres strategy beside `nullableTighteningCallStrategy` in `planner-strategies.ts` whose data transform is limited to the variant's rows.
  - The first test asserts the failure names `Bug.severity` and counts only bug rows. If the planner cannot do this, take the spec's fallback and record it here.
  - Regression tests for defects 6 (database half) and 7.

### 2. `variant-own-fields` — a variant's own fields work after `variant()`, a variant is not a filter, and fragments apply to variants

- **Outcome:** after `variant()`, own fields are accepted by update data (both tables of an own-table variant in one transaction; nested `r.variant(v).updateAll`/`updateFirst`; `upsert`'s update data), object-form `where`, `select`, `groupBy`, `distinct`, `distinctOn`, `cursor` and aggregates; `select` and `include` before `variant()` stay in the type; `variant()` no longer records `hasWhere` (made by prisma/orm#31517 from the undefined-filters work; this slice only tests it); fragments are keyed by model, namespace and variant value, and `db.Task.variant('bug').fragment(...)` works.
- **Depends on:** step 0.
- **Acceptance criteria:** spec 9 (after `variant()`, without own-table upsert), 12's shared-table half, 14; spec 5's `db.Task.variant('bug').deleteAll()` part; spec 8's `variant()` part; ADR 265 amendment; the ADR 259 change for fragments.
- **Validation:** integration tests per method on a shared-table and an own-table variant; a PostgreSQL test for spec 12; type tests, including that nested `r.variant('bug').deleteAll()` still compiles; type cost on `examples/prisma-8-demo` and on `test/sql-orm-client/fixtures/polymorphism` before the first edit and at the end.
- **Notes:** writing every row on purpose is `where(all())` (prisma/orm#31494 makes `where` record `all()` as "every row, on purpose"); nothing in this slice depends on it beyond a test that `db.Task.variant('bug').where(all()).deleteAll()` deletes only bug rows, added once #31494 lands. #31494's planned run-time refusal of a bulk write with no filter ignores the variant's condition, as agreed with its owner. `ORM.FIELD_UNKNOWN Model "Task" has no field …` comes from resolving fields against the base model only; the model accessor and `where`/`orderBy` callbacks already take the variant. `hasCallerFilter` in `statement-graph/collection-graphs.ts` separates the variant condition from the caller's; the fragment source check (`assertModelFragmentSource` in `fragments.ts`, `RootCollectionOnly` in `collection.ts`) must ignore the variant condition the same way, or `variant(...).fragment(...)` compiles and throws. Regression tests for defects 16 and 18. Add back a PostgreSQL test for a variant create that selects only the variant's own fields (prisma/orm#31117 left it to unit tests because `select` couldn't type it).
- **As built:** `groupBy`, `distinct` and `distinctOn` hold column references with their table, as do an aggregate selector's and an include reducer's column, and the cursor's values are keyed by table and column, so a column of a variant's own table is read from that table; the aggregate input wrap names such a column with its table's alias. Update data splits into the base table's values and the variant table's (`UpdateValues`). An update that writes a variant's own table finds its rows first, locked with `FOR UPDATE` where the contract has `db.forUpdate`; the base `UPDATE` keeps the caller's filter, and the variant table and the read-back follow the keys the base `UPDATE` returned. `where`, `first` and `firstOrThrow` take the variant's fields in an object filter through an overload of their own, beside the one for the base model's fields, so a conditional between a collection and its variant keeps its object filter. Own relations of the variant in `updateFirst` data are in this slice, because `db.Feature.updateFirst({ assignee: ... })` compiles on main and slice 3 would otherwise break it. A `db.fragment` matches a variant's own field on the field's declared nullability, not its column's, so a required field of a shared-table variant is declared required.

### 2b. `own-table-upsert` — upsert works on a variant with its own table

- **Outcome:** `variant('feature').upsert(...)` updates an existing feature in both tables, creates a new one in both, and refuses a key another variant's row holds, in one transaction.
- **Depends on:** step 0 (#31118's refusal) and slice 2.
- **Acceptance criteria:** spec 12's own-table half through `variant()`.
- **Validation:** PGlite integration tests for update, create, the refusal, and rollback when the variant write fails; statement-graph unit tests.
- **Notes:** today `upsertGraph` in `collection-graphs.ts` is one `INSERT … ON CONFLICT` on one table. The new graph upserts the base row, refuses a key another variant holds, then upserts the variant row. State the concurrency behaviour in the pull request (two concurrent upserts of the same new key; an upsert racing a create of another variant) and test what can be tested.
- **As built:** four statements in one transaction: the base row's upsert, which locks the row and returns its key; the check that the row is of the variant, which reads the base table alone; the variant row's upsert under that key; and a read of the row from both tables. With `where()`, the read of the row the conflict values match comes first, and the filter is checked after both tables are written. It needs `db.returning`, as `create()` on such a variant does. Without `where()`, a base row whose variant row is missing gets one from the `create` values; with `where()`, that row is outside the collection and the upsert is refused. Create values are split between the two tables by field, which also fixes `create()` and `createAll()`: they wrote one value to both tables when a variant's own table had a column name its base also used.

### 3a. `variant-collection-classes` — a custom collection class for a variant model is refused

- **Outcome:** `collections: { Bug: ... }` does not compile and throws `ORM.ARGUMENT_INVALID` when the client is created.
- **Depends on:** nothing; must merge before slice 3, or a registered `Bug` class would be silently ignored once `db.Bug` is the narrowed collection.
- **Acceptance criteria:** spec 7.
- **Validation:** a type test and a unit test in the client package.
- **Notes:** `CollectionClasses` and `ModelCollection` in `orm.ts`; the run-time check in `checkCollectionClasses`.

### 4. `writes-through-a-variant` — creates require a variant and the variant's required fields

- **Outcome:** create calls on a polymorphic base without `variant()` are refused in the types and with `ORM.VARIANT_REQUIRED`; a variant's required own fields are required in the types and refused with `ORM.FIELD_REQUIRED`.
- **Depends on:** step 0 (#31117's create path); slice 2 (both edit `types.ts`).
- **Acceptance criteria:** spec 10, 11; keeps spec 13 passing.
- **Validation:** integration tests for each refusal, with a discriminator default and without; type tests, including that the type error names `variant(`.
- **Notes:** the fallback `create` overloads in `collection.ts` accept base input; `IsOptionalCreateField` in `types.ts` reads the storage column and must read the domain field. Add both codes to `docs/reference/error-reference.md`. Regression tests for defects 5 and 6 (client half).

### 3. `variant-collections` — a variant model's collection is its base narrowed to the variant

- **Outcome:** `db.Bug`, `db.Feature`, `db.<ns>.Bug` and every relation whose target is a variant behave and type-check as `db.Task.variant(...)`.
- **Depends on:** slices 2, 2b, 3a and 4.
- **Acceptance criteria:** spec 1 to 6; spec 8's `db.Bug` part; spec 9 and 12 re-run on `db.Bug`, `db.Feature`, `db.Chore` and through `Person.features`; the new ADR and its pointers from ADR 173, 174 and 259.
- **Validation:** integration tests for `db.Bug`, `db.Feature`, `Person.features` and a cross-namespace variant; type tests for spec 5; type cost as in slice 2, and the variant-chain probe of slice 2 measured again (slice 2: the eleven chains' own cost, over an empty program of 16,555, is 20,008 to 25,535 instantiations, about 1,819 to 2,321 each, +28%; the whole program is 36,563 to 42,091; `prisma-8-demo`, which has one polymorphic model with two variants, is 1,224,384 to 1,246,258, +1.8%), because every `db.Bug` and every relation to a variant takes that path.
- **Notes:** the namespace member is built in `orm.ts`. Relation targets are read from `relation.to` at about 25 sites: add one resolver for the run time and one type, and move the sites to it. Regression tests for defects 1, 2, 3 and 15. This slice makes no PSL change: a relation to a shared-table variant's own field is prisma/orm#31250's, and one that references a key the variant inherits (`Post.bug` referencing `Bug.id`) is a follow-up after it, with the change to the PSL binder decided on its own; both are refused at emit until then. Follow-up: export named types for the create input of a variant's collection and for the model argument of its callbacks, which `CreateInput<Contract, 'Bug'>` and `ModelAccessor<Contract, 'Bug'>` don't give; it only adds something, so it can land in any 8.x. Follow-ups from the review of #31565: the types of an include's refinement don't carry the target's namespace (`RelatedTypeState`), so with base models of one name in two namespaces the refinement can lose the variant's fields; `whereUnique` on a variant ignores the unique keys of its own table in the types when that table has the base table's name in another namespace (`UniqueConstraintCriterion`); a refinement of a relation to a variant that returns another collection of the base model, as in `include('feature', () => db.Task)`, replaces the narrowed one, and should be refused; and under a parent that `onConflict: 'skip'` skips, two kinds of nested create still write a row that nothing links to, for every model: a many-to-many one, and one that is written before the row that refers to it, such as `author: (p) => p.create(...)` (both read in the code, not run). Follow-up: on MySQL and MariaDB the client cannot create or upsert a row of a variant with its own table, because that needs `db.returning`; before slices 3 and 4, two separate creates worked. It is accepted for the release candidate, as both databases are Early Access; support it, or make the error give the way round it that works, two SQL query builder inserts in one transaction, in place of its advice to require `db.returning`. `db.fragment` matches a narrowed variant's own field on the field's declared nullability (slice 2), so once `db.Bug` is the narrowed collection a fragment that declares a shared-table variant's required own field `.optional()` stops matching it; record an app upgrade instruction for it, detected by `'\.fragment\s*\(\s*\{'`. Also make `checkCollectionClasses` match keys the way the types do in a contract with several namespaces (today a contract with several namespaces fails with `CONTRACT.NAMESPACE_INVALID` before any key is checked, while the types accept the keys; found in slice 3a's review).

### 5. `contract-refusals` — the contract refuses what it cannot honour

- **Outcome:** contract emit refuses the four shapes in the spec with named codes at the source position; hand-built contracts fail validation; `defineContract` refuses the polymorphism keys.
- **Depends on:** nothing.
- **Acceptance criteria:** spec 20.
- **Validation:** PSL interpreter tests per refusal; SQL contract builder tests for the backstop; `validateSqlContractFully` tests; `defineContract` tests.
- **Notes:** each refusal goes in two places: in `contract-psl/src/interpreter.ts` with its `PSL_VARIANT_*` code at the field or attribute, and in `buildSqlContractFromDefinition` as the backstop (beside `merge-tables.ts` and `describe-model.ts`), with the situation in `meta`. The `defineContract` refusal goes in `contract-ts/src/contract-dsl.ts` and `contract-lowering.ts`. The codec-against-column rule goes in `validateSqlContractFully` (`sql-contract/src/validators.ts`). Add the codes to the error reference. Regression tests for defects 10 to 14.

### 6. `variant-storage-moves` — a variant's storage move stops on rows, and shared-column renames ask

- **Outcome:** adding or removing `@@map` on a variant plans a precheck that no row of the variant exists, with the notice and the hand-written route; a move never drops a column another variant maps; renaming a field on a shared column asks.
- **Depends on:** slice 1.
- **Acceptance criteria:** spec 18, 19.
- **Validation:** CLI journeys on PGlite through `db update` and `migration plan` + `db migrate`, including the hand-written route; planner unit tests, including slice 1's check: adding `@@map` to `Bug` drops or rewrites its derived check before the column; with `Chore` mapping the same column as required, the check keeps only `'chore'` and the column stays; removing `@@map` adds the check.
- **Notes:** the planner's variant handling is in the SQL family beside `variant-planning.ts`. Regression tests for defects 8 and 9.

### 7. `docs-and-close-out` — the docs describe what shipped, and the project closes

- **Outcome:** the remaining docs are complete, follow-ups for every non-goal are filed, the project folder is removed.
- **Depends on:** slices 1 to 6 and step 0.
- **Acceptance criteria:** spec 21's remainder (see the table below); the repository's close-out checklist.
- **Validation:** `doc-review` on every changed doc; `pnpm lint:skills`.
- **Notes:** a known limit to file as a follow-up. A nested create may leave out a required key that nothing supplies: `db.TaskComment.create({ body, task: (t) => t.variant('bug').create({ title, severity }) })` compiles when `Task.projectId` is required, and so does a nested create that leaves out an `id` without a default. The database refuses the row. The nested types leave optional every field that a relation in the contract points to, because they do not take account of which key the parent supplies (the relation mutator has it, as `ParentLinkFields`). Refusing such rows after 8.0 breaks code that compiles. Also known: a `create()` callback that returns an empty array, such as `project: (p) => (id ? p.connect({ id }) : [])`, compiles and supplies no key.

### Create keys — a relation callback in `create()` supplies only its own relation's key

- **Outcome:** a `create()` row gives each required key, or the callback of the relation that uses it as its foreign key, on every model and on variants. A relation write cannot give a row another variant when the discriminator is a foreign key.
- **Depends on:** slices 3 and 4, and the release of 8.0.1.
- **Release:** a bug fix after 8.0.1. It must not merge until 8.0.1 is released: release preparation takes every pending upgrade note, so an earlier merge would put this change and its note into 8.0.1.
- **Who it can stop:** code where a trigger, or a default the contract does not declare, fills the key works today and will stop compiling. The upgrade note and the release note say so.

## Documents and breaking changes by slice

Each slice records upgrade instructions (the `record-upgrade-instructions` skill) and a release-note entry for its rows of the spec's breaking-changes table, because CI's `check:upgrade-coverage` fails a breaking pull request without them. Each pull request carries its own plan status line.

| Slice | Breaking-changes rows | Documents |
| --- | --- | --- |
| 1 | Derived check and storage hash | ADR 309 amendment |
| 2b | — | README (upsert on own-table variants) |
| 2 | `variant()` bulk writes need a `where`; `select`/`include` before `variant()` | ADR 265 amendment; ADR 259 fragment change |
| 3a | Custom class for a variant | README note |
| 4 | `ORM.VARIANT_REQUIRED`; `ORM.FIELD_REQUIRED`; `create` on any model needs its required key fields or a relation callback; `meta.variant` is always the discriminator value | Error reference; ADR 265 amendment |
| 3 | `db.Bug` scope and fields; `include` through an own-table variant relation; `db.fragment` declaring a shared-table variant's required own field `.optional()` stops matching `db.Bug` | New ADR; pointers from ADR 173, 174, 259 |
| 5 | Four contract shapes; `defineContract` keys | Error reference |
| 6 | `@@map` move; shared-column rename | `migrations.md` |
| Create keys, after 8.0.1 | A relation callback in `create` supplies only the required key of its own relation; a relation write cannot change a row's variant | README; error reference, `ORM.FIELD_IMMUTABLE` |
| 7 | — | ADR 173 index condition; `contract.md`; `queries-postgres.md`; README across slices; queries for damaged rows |

## Validation commands

Never a whole suite or a whole-repository check locally; CI runs those. Run every command through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- <command>`, one at a time.

- Client unit and type tests: `pnpm --filter @internal/sql-orm-client exec vitest run test/<file>`.
- Integration tests and CLI journeys, one file at a time, from `test/integration`: `PRISMA_SKIP_PRETEST_BUILD=1 pnpm test test/<dir>/<file>`.
- Contract builder, PSL interpreter, planner: the touched test files in their package, with that package's `test` script and a file argument.
- Checks: `pnpm --filter <touched package> typecheck`, `pnpm lint:deps`, `pnpm lint:ratchets`, `pnpm check:upgrade-coverage`, and coverage in each touched package.
- Fixtures: re-emit only the fixtures the slice changes (`pnpm --filter @internal/sql-orm-client emit` covers the polymorphism fixtures). Take `fixtures:check` from CI.
- Build: integration tests read built `dist`, so after changing exported types run one `pnpm build` (Turbo caches it). Never build one package alone, and never rebuild in a loop.
- Type cost: `pnpm --filter prisma-8-demo exec tsc --project tsconfig.json --noEmit --extendedDiagnostics`, plus the same on a fixture with a shared-table variant.

## Defects and their regression tests

The audit's probes are untracked files in the coordinator's worktree (`/Users/wmadden/orca/workspaces/orm/polymorphism/test/integration/test/sql-orm-client/audit-*`, `poly-probe*`, `test/integration/test/authoring/audit-*`, `test/integration/test/cli-journeys/audit-contract-migrations.e2e.test.ts`). Each implementer turns its slice's probes into committed tests; probes are not committed as they are. Owners, by the spec's defect numbers: 1, 2, 3, 15 → slice 3; 4 → #31118 and slice 2; 5, 6 (client) → slice 4; 6 (database), 7 → slice 1; 8, 9 → slice 6; 10–14 → slice 5; 16, 18 → slice 2; 17 → #31117.

## Order and parallel work

1. Step 0 (coordinator), in parallel with slices 1 and 5.
2. Slice 2 after step 0; slice 3a at any time; slice 2b after slice 2.
3. Slice 4 after slice 2; slice 6 after slice 1.
4. Slice 3 after 2, 2b, 3a and 4.
5. Slice 7 last.

About four workers at once.

## Coordination

Before each slice opens, check these for overlap and merge `main` in after any of them lands:

- rhea-77 (undefined values in filters): `collection.ts`, `where-*`, the statement graph — slices 2 to 4.
- #31368 (deprecated `update`/`delete` aliases): `collection.ts`, `relation-mutator.ts`, `types.ts` — slices 2 to 4.
- #31404 (typed expressions): `model-accessor.ts`, `types.ts` — slices 2 to 4.
- #31119 (same stack as step 0): `collection-graphs.ts` — slices 2 to 4.
- #31250 (PSL resolves single-table variants to the base table) and #31509 (required relations on single-table variants): `interpreter.ts`, `validators.ts` — slice 5.
- ophelia-17 coordinates the GA plan. Tell it the project grew from the seven original findings to the scope in the spec, and when each slice merges.

## Revisions

- 2026-12-22: after slice 4, a relation callback in `create()` stands in only for the required key fields of its own relation, on every model; a variant's own relation supplies the variant's own key, and a base relation the base's. It ships after 8.0.1, as a bug fix that can stop builds, because the database already refuses the rows. An `id` without a default is always required, because the run time never takes a row's key from a relation that another model holds the key for. A discriminator that is also a foreign key is not asked for, because `variant()` sets it.
- 2026-12-22: `create()` checks the row it is given, as `CheckedFilter` does for filters: it infers the names of the properties given, and the whole row when no callback in it needs its parameter typed, and requires only the keys they leave out. So there is no limit on the number of keys, and the last compile error names only the missing ones, on TypeScript 5.9 and 7 and on variants. An earlier version compared the row with every combination of keys and callbacks: twelve keys took 2.3 to 3.5 seconds for one `create()`, and eight keys with three relations each took 24. In the spike of this check, twenty keys, and eight keys with three relations each, added no measurable time. It adds two type parameters to `create()`.
- 2026-12-22: the type `Parameters<>` gives for `create()` still lists every combination, so that a function typed with it can take a callback for a key and pass the row on. It lists up to 1,024 combinations, over the base's and the variant's keys together, and is looser above that; `create()` then refuses a row of that type. The count is the length of a tuple, and TypeScript refuses a tuple of 10,000 elements, so a higher limit needs another way to count.
- 2026-12-22: when a discriminator is also a foreign key, a relation write that would give a row another variant is refused with `ORM.FIELD_IMMUTABLE`, in creates, updates and nested writes from either side. It used to store the row as another variant.
- 2026-12-22: slice 4 decisions. The refusal of a create without `variant()` is on the data in the types, not on the receiver, so generic classes and functions that create rows keep compiling; data typed `any` compiles, and `ORM.VARIANT_REQUIRED` catches it. The run-time check is also where rows are mapped to columns, so a hand-built relation mutation is refused. `null` counts as missing for `ORM.FIELD_REQUIRED`, `createAll([])` on the base is refused at run time, an unknown field is reported before a missing one, `meta.method` has no parentheses, and `meta.variant` is the discriminator value in every ORM error of both clients, with the model's name in `meta.variantModel` where a refusal needs it. For every model, `create` takes a row without a required foreign key only with a relation callback; a row with neither used to compile. The same holds for a required field another relation points to, such as an `id` without a default. Type cost, against slice 2's branch: `prisma-8-demo` 1,246,206 to 1,250,855 instantiations (+0.4%); eight creates on the polymorphism fixture, with the client's source, 690,719 to 712,630 (+3.2%). For slice 3: `assertRequiredVariantFields` reads only the row's scalar data, so when a variant's own relation callback or a parent supplies a required foreign key of the variant, that key must count as given, or `ORM.FIELD_REQUIRED` refuses a correct create.
- 2026-12-22: after `variant()`, an update value that reads the other table of a variant stored in its own table (such as `priority: f.id`) is refused with `ORM.OPERATION_UNSUPPORTED` before any statement, because each table is written by its own statement; a value that reads its own table works. Support can come later without breaking anyone; the owner of orm-update-expressions, whose decision 6 assumed update data takes the base model's fields only, is told by the coordinator. An update that sets a field or a foreign key in either table of a variant's row applies the update defaults of both tables; an `updateFirst` whose callbacks only write related rows applies none. Aggregate selectors and include reducers hold a `ColumnRef`, like `distinct` and `groupBy`.
- 2026-12-22: a fragment for any model matches a narrowed variant's own field on the field's declared nullability, not its shared column's. A required variant field is required in the types, the client and the database (on PostgreSQL slice 1's check keeps it non-null), so the body sees it as never null; matching the column made a user declare `.optional()` for a field that is never null. Slice 4 moves create input to the domain field for the same reason.
- 2026-12-22: slice 2 also covers include reducers, `orderByField`, the declared fields of `db.fragment` and a variant's own relations in `updateFirst` data after `variant()`, found by its review; the own relations because `db.Feature.updateFirst` with one compiles on main.
- 2026-12-22: slice 6 decisions. A variant's move asks no `--delete` question about columns or a table only that variant uses, because the check that it has no rows already guarantees they hold none of its values; the notice and the check's message say plainly that its values are not moved. A variant field that leaves a column another variant keeps (`Bug.note` renamed or removed while `Chore.note` stays in `note`) is cleared from that variant's rows by `clearVariantColumn`, asked as `--delete Bug.note`, with the hand-written route as its advice; this clear is PostgreSQL only for now, and SQLite and MySQL behave as before. On PostgreSQL the plan also clears a variant that moves to a table of its own from the columns other variants keep, after the hand-written copy and with no question; on SQLite and MySQL the move's message says the copy does it. `packages/1-framework` stays unchanged: the check's message names `migration plan` and `migration new` for `db update` users.
- 2026-12-21: the author of #31105, #31117 and #31118 is on other work, so we finish them ourselves, credited to him.
- 2026-12-21: an exact restatement of a base field is accepted and emitted once, and one that differs is refused with `PSL_VARIANT_FIELD_DIFFERS_FROM_BASE`, matching MongoDB PSL, so the same schema means the same thing in both families.
- 2026-12-21: writing every row is `where(all())`, not `everyRow()`, after the undefined-filters work changed its design.
- 2026-12-21: first version. After spec review, a variant's own fields became their own slice ahead of variant collections, and storage moves stop on rows instead of moving them. After plan review: step 0 for the stacked pull requests; fragments moved into slice 2; custom classes split out as 3a; writes through a variant before variant collections; upsert on own-table variants brought into scope (it works today on `db.Feature`); concrete validation; owners for each document, breaking change and regression test.
