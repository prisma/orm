# Index sort order for SQL databases — Plan

**Spec:** `projects/index-sort-order/spec.md`
**Linear:** none; this project is not tracked in Linear.

## At a glance

Four slices. A stack of three takes ordering from the contract and the Postgres target, to the other SQL targets, to the PSL and TS authoring surfaces. The Prisma 7 source runs in parallel once the contract can hold ordering, because it reaches Postgres only.

## Composition

### Stack (deliver in order)

1. **Slice `contract-and-postgres`**
   - **Outcome:** an index in `contract.json` can carry per-column `direction` and `nulls`, and Postgres plans, applies, introspects and verifies it. A `DESC` index created by hand in Postgres is reported as different from an `ASC` index in the contract.
   - **Builds on:** None.
   - **Hands to:** the contract column shape `(string | { name, direction?, nulls? })[]` with its arktype validators and emitted types; `SqlIndexIR` with per-column ordering; identity comparison that compares ordering and removes defaults; the wire-name hash rule; the foreign-key serving check and the any-ordering rule for dropping the derived backing index; the Postgres default-nulls function; Postgres DDL rendering and `indoption` introspection.
   - **Focus:** family contract and schema IR, Postgres target and adapter, consumers that read `index.columns` (including `table.indexes` in the query lanes and the ORM), upgrade instructions for the type change. A regression test for expression indexes such as `"price" DESC` is written before introspection changes. Amended in PR review: PSL `@@index` accepts `sort(field, Asc|Desc, nulls: First|Last)` and the Postgres PSL printer and `contract infer` write it, because the Supabase pack contract has six `DESC` indexes that Postgres introspection now reads, and without `sort(...)` its `db verify` failed for every Supabase user. The operator accepted exposing PSL `sort(...)` before slice 2; until then MySQL and SQLite refuse an ordered column when they plan `CREATE INDEX`.

2. **Slice `other-sql-targets`**
   - **Outcome:** MySQL, MariaDB and SQLite plan, apply, introspect and verify an index with `direction`.
   - **Builds on:** slice 1's contract column shape and `SqlIndexIR` ordering.
   - **Hands to:** every SQL target honours `direction`, which is what slice 3 needs before authoring can expose it.
   - **Focus:** DDL rendering and introspection (`information_schema.STATISTICS.COLLATION`, `PRAGMA index_xinfo`) in the three targets. `nulls` is not reachable on these targets, because no contract for them can require `db.indexNullsOrder`. Found during the slice: for a foreign key whose only index is descending, MySQL 8.4 adds its own ascending index beside it (MariaDB 10.11 uses the descending one); introspection hides InnoDB's index, so `db verify` shows no drift on either. A unique index with a descending column is introspected as a unique index, not a unique constraint. SQLite introspection has thrown on expression indexes since slice 1 added a column-shape check to `SqlIndexIR`; the operator moved the fix to a separate PR (#31477), which merged first; this slice reads its expression check from `PRAGMA index_xinfo` key columns. Found in PR review: SQLite created `@@index(..., unique: true)` without `UNIQUE` (already so for unordered columns), and this slice passes the uniqueness through. Left as a follow-up: on MySQL, dropping a foreign key whose only index is descending leaves InnoDB's own index behind.

3. **Slice `authoring`**
   - **Outcome:** users write `sort(...)` in PSL `@@index` and TS `index()`, and `contract infer` and the PSL printer write it back.
   - **Builds on:** slice 2's "every SQL target honours `direction`".
   - **Hands to:** the feature as users see it; the project-DoD end-to-end runs.
   - **Focus:** the TS `sort` helper (PSL `sort` in `@@index`, the PSL printer and `contract infer` landed in slice 1); the `db.indexNullsOrder` capability in the Postgres version lists and its authoring check; the `ordered` flag on index-type entries (Postgres `btree` set, unset means unordered) and its check, which runs in contract validation next to the index-type option check so a hand-written contract with an ordered column on `gin` is refused too (slice 1 already refuses an ordered column on `fullText` in the Postgres full-text check, added in review); refusals on `@@unique`, `@unique`, `@@id`, `@id` with a pointer to `@@index(..., unique: true)` and their TS equivalents; user docs for TS. Found during the slice:
     - **`db.indexNullsOrder` changes PostgreSQL profile hashes.** Adding the key to the PostgreSQL version lists changes the required capabilities and the profile hash of every PostgreSQL contract built from a version list or from the default list, as `db.fullJoin` did in #31496. A contract whose keys are written out one by one keeps its profile hash. The operator kept it in this slice. The slice emits the repository's contracts again in a commit of its own, adds `app` and `extension` upgrade fragments, and amends the project spec's byte-identical requirement to storage hash and wire name.
     - **PSL `nulls` already shipped.** PSL `sort(..., nulls: ...)` shipped in rc.29, so the fragments also say what to do with `nulls:` on MySQL, MariaDB and SQLite.
     - **Where the `nulls` checks run.**
       - PSL skips the check when the schema's capability list is unknown, as `@@check` does.
       - The TS check runs in TS lowering, because PSL builds through `buildSqlContractFromDefinition` with an empty list when its list is unknown.
       - Both use one message helper.
     - **Prisma 7 binding.** It now reads `orderedIndexTypes` from the registry's `ordered` flag.
     - **`@@id` and `@id` advice.** The refusal first suggests the primary key without `sort`, then the unique `@@index`, because replacing a primary key with a unique index would drop the primary key.
     - **Duplicate column.** A column listed twice in a TS index is refused by the build's existing duplicate-column check (`CONTRACT.VALIDATION_FAILED`).
     - **Index column types for lists that are not tuples.** A column list that is not a tuple is typed `readonly IndexColumn[]` when it may hold `sort(...)`. The type then keeps a foreign key's derived backing index that the build may drop, as it already did for plain lists held in a variable.
     - **API break records.** `IndexConstraint` and the authoring exports that reach it have rc.29 break records. Exports that reach the index column types only through generic positions have none; CI's `api:compat` decides whether they need one.

### Parallel group A (after slice 1, independent of slices 2 and 3)

- **Slice `prisma7-sort`**
  - **Outcome:** a Prisma 7 schema with `sort:` on `@@index`, `@@unique` or `@unique` imports with `direction` and verifies against the database Prisma 7 created.
  - **Builds on:** slice 1's contract column shape and Postgres introspection.
  - **Hands to:** nothing downstream. One shared detail for slice `authoring`: `Prisma7TargetBinding` gained `orderedIndexTypes` (the Postgres binding lists `btree`), which the source uses to refuse `sort:` on an index type with no column order; once the index-type registry has the `ordered` flag, the binding can take the list from it.
  - **Focus:** `packages/2-sql-family/2-authoring/contract-prisma7`. `length:` and `sort:` on `@id`/`@@id` stay refused. The importer reads Postgres only, so the transitional constraint on authoring surfaces is met once slice 1 lands. Added in the slice spec, from running `prisma@7.10.0`: Prisma 7 accepts `sort:` on `Gin`, `Gist`, `SpGist` and `Brin` indexes and generates SQL Postgres refuses, so the source refuses `sort:` on any index type outside the binding's `orderedIndexTypes`.

## Dependencies (external)

- [ ] A release carrying all four slices, then a CLI release, before the spec's opening example can run from published packages (project-DoD "Reached the user").

## Sequencing rationale

The spec forbids exposing `sort(...)` in an authoring surface before every target that surface reaches renders and introspects it. PSL and TS reach all four SQL targets, so authoring goes last. The Prisma 7 source reaches Postgres only, so it needs slice 1 and nothing else.

Slices 1 and 2 are split because slice 1 changes the shared shape and every consumer of `index.columns`, which is one review. Adding three more targets' DDL and introspection to it would make it two. The foreign-key rules sit in slice 1, not slice 3, because the Prisma 7 source also goes through foreign-key materialization: if slice 4 landed before them, a sorted index on a foreign key's column would get a second, derived index next to it.
