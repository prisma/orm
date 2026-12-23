## Dispatch plan

Slice spec: `projects/index-sort-order/slices/prisma7-sort/spec.md`. Branch: `index-sort-prisma7`.

### Dispatch 1: the Prisma 7 source imports `sort:`

- **Outcome:** `@@index`, `@@unique` and `@unique` with `sort: Asc|Desc` import with `direction` on the index column; `sort:` on `@id`/`@@id`, `sort:` on an index type outside the binding's `orderedIndexTypes`, a `sort:` value other than `Asc`/`Desc`, and `length:`/`ops:` are refused, each with its own message. A new interpreter fixture (`schema.prisma`, the unchanged `migration.sql` from `prisma@7.10.0 migrate diff --from-empty`, `expected-contract.json`) covers the spec's fixture list; `index-argument-unsupported` lists the refusals. `pnpm test` in `contract-prisma7`, the Prisma 7 integration tests (`interpreter-fixtures`, `composed-pack-fixtures`, `psl-print/prisma7-fixture-roundtrip`) and `pnpm typecheck` pass.
- **Builds on:** the spec's chosen design and Prisma 7 behavior table; slice `contract-and-postgres`'s `IndexColumn`, Postgres introspection and foreign-key backing rules (on `main`).
- **Hands to:** a Prisma 7 source that imports sorted indexes and whose new fixture verifies with no findings against the database Prisma 7 built, with `Prisma7TargetBinding.orderedIndexTypes` set to `['btree']` in the Postgres binding.
- **Focus:** `packages/2-sql-family/2-authoring/contract-prisma7` (source and tests), `packages/3-targets/postgres/1-target/src/core/prisma7-binding.ts`, and the integration tests named above if a new fixture needs an entry there. Tests first. Docs are dispatch 2.

### Dispatch 2: docs say what the Prisma 7 source imports

- **Outcome:** the `contract-prisma7` README and its fixtures README describe `sort:` import and the remaining refusals, and ADR 252's list of what `Prisma7TargetBinding` holds includes the ordered index types; the `doc-review` skill's fact checker finds no wrong claim.
- **Builds on:** dispatch 1's behavior and the binding field name it shipped.
- **Hands to:** the slice-DoD: code, tests and docs in step, ready for the PR.
- **Focus:** docs only. No source change.
