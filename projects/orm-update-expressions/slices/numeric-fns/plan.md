# Slice plan: numeric-fns

**Spec:** [`spec.md`](./spec.md). **Base for the diff:** `worktree/orm-update-expressions` until pull request 31237 merges, then `origin/main`.

Four dispatches, in order. Each ends with the package checks of [`drive/calibration/dod.md`](../../../../drive/calibration/dod.md) § Dispatch-DoD validation gates: `pnpm typecheck`, lint and tests of each touched package, and `pnpm lint:deps` when imports change. Implementers run on Opus at medium effort and reviewers on Opus at high effort ([`model-tier.md`](../../../../drive/calibration/model-tier.md)).

Calibration entries every brief carries: F5 (no destructive git operation without the orchestrator's approval), F14 (the dispatch's checks are the ones CI runs, lint included), F24 and F31 (run `pnpm build` after changing an exported type, before checking a package that consumes it), F49 (no guard or test for an input the public API cannot produce). From the grep library: the cross-cutting patterns (no `any`, no file extension in imports, no `@ts-expect-error` outside negative type tests, no reference to `projects/` in a long-lived file).

## Dispatch plan

### Dispatch 1: the operations and their registration

- **Outcome:** `OperationMethod`, `ApplyOperationMethod` and the optional `fieldMethod` member exist in `@internal/sql-contract`. `@internal/sql-relational-core` exports the family's operation type, its form for a contract written in TypeScript, and a factory of the four run-time entries, none with `self`. `createExecutionContext` registers the four before the operations of the target, the adapter and the extensions. On any SQL execution context, `fns.add(f.col, 1)` builds an operation expression at run time.
- **Builds on:** The spec's chosen design, sections 1 and 2 and the first row of section 3.
- **Hands to:** The exported names `SqlFamilyQueryOperationTypes` and `SqlFamilyQueryOperationTypesForCodecs`; the four entries in every execution context's registry; unit tests of the entries (rendered template, bound parameter codec, result codec and nullability); type tests of the derived `impl` and of the applied method against a codec-types map, with the rejections of the spec as negative tests; execution-context tests that the four are registered, carry no `self`, and that a contributor registering one of the names fails with `CONTRACT.PACK_CONTRIBUTION_INVALID`.
- **Focus:** `sql-contract`, `relational-core`, `sql-runtime`. Tests are written before the implementation. No emitted type changes here, so no `contract.d.ts` is touched and a contract's types do not yet list the functions. An existing test that enumerates registered operations or ORM field methods and fails is fixed here and reported.

### Dispatch 2: the family's type in every SQL contract

- **Outcome:** The SQL emitter imports `SqlFamilyQueryOperationTypes` from the config's types module and writes it first in `QueryOperationTypes`. A contract written in TypeScript reads the same type from the family pack. Every types module a config in this repo names re-exports the type. Every tracked SQL `contract.d.ts` is regenerated, and `pnpm fixtures:check` passes.
- **Builds on:** Dispatch 1's exported type names.
- **Hands to:** Contract types, emitted and written in TypeScript, in which `fns.add`, `fns.subtract`, `fns.multiply` and `fns.divide` are typed in the SQL query builder on Postgres, MySQL, MariaDB and SQLite; the parity test between the two authoring paths passing; updated `api.txt` records.
- **Focus:** The emitter and its tests, the family pack's type, `QueryOperationTypesFromDefinition`, the fourteen types modules of the spec, then `pnpm fixtures:emit` and `pnpm api:update`. Two commits: the hand-written changes, then the regenerated files alone, so the hand-written line count can be read from the first. The regenerated commit holds only `contract.d.ts` and `api.txt` files; a change to any other generated file is investigated and reported, not committed. Nothing under `packages/1-framework` changes; if a test there fails, the dispatch stops and reports.

### Dispatch 3: the functions on three databases

- **Outcome:** Type tests show the SQL query builder's `fns.add` and its siblings with the types of decisions 13 and 14 on a Postgres, a MySQL and a SQLite contract. One integration test per database runs the four operations through the SQL query builder in a `select`, a `where` and an `update`, with a nested call and with a column of a parameterized numeric codec where the fixture has one.
- **Builds on:** Dispatch 2's contract types.
- **Hands to:** The slice's behaviour verified on each database; the name of the CI job that runs the MySQL test; what `divide` returns on each database for an inexact integer quotient, for the README.
- **Focus:** Tests only, in the packages that already hold SQL query builder tests for each database. Each integration test also asserts the static type of the rows it reads, because the run-time entries are typed apart from the declared types and nothing else compares the two (review of dispatch 1). If `divide` on MySQL fails to decode or returns a value the integer codec mangles, the dispatch stops and reports (spec, open question 1). A source defect found here is fixed in the package dispatch 1 changed, with a unit test beside it.

### Dispatch 4: documentation and upgrade instructions

- **Outcome:** The SQL query builder's README describes the four functions, the same-codec rule, nullability and `divide`. The emitted example in `docs/architecture docs/subsystems/2. Contract Emitter & Types.md` and the READMEs of the packages that gained an export match the code. An `extension` upgrade instruction tells an author with their own types module to re-export the family's type, and an `app` declaration states that re-emitting the contract adds the types.
- **Builds on:** Dispatch 3's findings on `divide`; the shipped names from dispatches 1 and 2.
- **Hands to:** Docs reviewed with the `doc-review` skill; `pnpm check:upgrade-coverage --mode pr --prev <base> --head HEAD`, `pnpm lint:docs` and `pnpm lint:doc-links` passing.
- **Focus:** Prose only. Every snippet is checked against the shipped code, not against the slice spec. No ADR changes; those are the project's close-out.

## Slice close

After dispatch 4 the orchestrator walks the spec's done conditions and the slice-DoD overlay: `pnpm fixtures:check`, `pnpm lint:deps`, `pnpm lint:ratchets`, `pnpm api:check`, the bundle-size comparison in `examples/bundle-size` against the base, the hand-written line count, a manual-QA script and run (or a stated N/A), and the code review. Then the pull request, against the base named at the top.
