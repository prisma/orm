# Deferred: capabilities by database version

Work this project found and did not do. Each item says what is wrong today and what done looks like.

## A contract source given no capabilities is not refused

A config built without the PostgreSQL package's `defineConfig` that forgets `postgresRequiredCapabilities` emits a contract with no database capabilities, and nothing refuses it. Refusing it needs the SQL family to know that a target expects some. Done is a refusal at emit that names the missing call.

## What the ORM client does without interactive transactions

A contract that does not list `conn.interactiveTransactions` gets a refusal from `db.transaction(...)`. The ORM client's own implicit transactions for writes that take several statements, and `connection().transaction()`, are not refused. No driver without interactive transactions exists yet. Done, with the first such driver, is a decision and a refusal or a documented non-atomic behaviour.

## The other databases

MySQL, MariaDB, SQLite and MongoDB contracts take a fixed capability list from their adapter, which also declares `conn.interactiveTransactions` although the driver is the component that knows it. Done is slice 4 of the plan for each.

## `init` writes the newest version, not the server's

`init` writes the newest PostgreSQL version's list into a new project, because `--probe-db` is optional and runs after the files are written and the driver installed. All four versions' lists are equal today. When they differ, a user on an older server gets a refusal at signing that names the capabilities to remove. Done is `init` writing the list for the server's version when `--probe-db` is given, which needs the probe to run before the config is written or the config to be rewritten after it.

## The CLI's general advice after a drift guesses the workflow

After `db verify` or `db sign` finds a database that differs from the contract (a missing table, a wrong column type), the CLI suggests `db update` or changing the contract to describe the database. Both guess how the project changes its database. A project that uses migrations should write a migration, and the database is not always the truth. Done is advice that follows from what the project does, or none where the CLI cannot tell.

## The database refusal travels as a schema issue

Verification reports a database that lacks capabilities as one more issue in its list of schema differences, with its own cause, and the CLI filters it out of the drift output in several places. It is a verdict on the server, not a difference in the schema. Done is a field of its own on the verification result, beside the schema issues, which the CLI and the runner read the same way.

## "Capability" also names an optional family feature

ADR 207 calls an optional method on a family instance a capability (`SchemaViewCapable`, `PslContractInferCapable`), a different concept from the capabilities a contract requires. One user-facing message carries it: `contract infer`'s refusal says "The configured family does not implement the PslContractInferCapable capability". Found in [terminology-review.md](terminology-review.md); outside this project, which is about what a contract requires.

## A driver instance that does not declare its capabilities

The compile-time check reads a driver's descriptor and the runtime check reads its instance (`SqlDriver.capabilities`, optional). A third-party driver whose descriptor declares a connection capability but whose instance does not gets a type check that passes and a warning at run time that is wrong. It is never silent, and Prisma's own drivers declare both from one constant. Making the field required would change every driver class and about 50 test files for that case, so it is left optional, and the SQL runtime README says the two must match. On MySQL, MariaDB and SQLite the adapter declares the connection's capabilities, so their drivers declare none; that moves when each target is rebuilt the PostgreSQL way.

## Docs describe an `includeMany` API that does not exist

`docs/architecture docs/subsystems/3. Query Lanes.md` (the section "Nested Array Includes (includeMany)"), ADR 020 (the `includeMany` projection rule and the example "SQL DSL includeMany") and ADR 003 describe a SQL DSL method `includeMany`. No `includeMany` exists in `packages/` or `examples/`. Slice 8 removed the capability claims about it; the rest of the passages still describe it. Related relations are loaded by the ORM client's `include()` ([ADR 164](../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)), and the SQL builder's lateral subqueries are `lateralJoin()` and `outerLateralJoin()`. Done is each passage rewritten to the API the code has, or removed.

## The contract's `Source` type carries a flat capability map

`Source` in `packages/1-framework/0-foundation/contract/src/types.ts` has `capabilities?: Record<string, boolean>`, and the contract document schema (`packages/1-framework/0-foundation/contract/schemas/data-contract-document-v1.json`, the source's `capabilities`, "Feature flags relevant to this source") describes it. It is a third capability shape: flat flags on a view or source, with no `db.` or `conn.` provider, which ADR 335 does not have. `Source` is exported (`src/exports/types.ts`), and nothing in `packages/` reads `source.capabilities`. Done is the field removed from the type and the schema; that is a change to the framework domain, so it goes to the operator first.


## Docs whose subject is real but whose text mostly is not

An audit of the docs this project touched deleted the records that describe nothing the code has. These ten describe something real, and nothing else records it, so each needs rewriting to the code rather than deleting:

- ADR 001 (Migrations as Edges): the decision and the self-edge rules ADR 208 relies on are true; the edge artifact shape, `tasks[]`, the shadow-database preflight and the scope sections are not.
- ADR 005 (Thin Core Fat Targets): the principle is true; the package list, `storage.extensions.<target>` and the removed hooks are not.
- ADR 112 (Target Extension Packs): extensions are real; its SPIs, `decorations` and `E_PACK_*` codes are not, and no other record says what an extension contributes.
- ADR 123 (Drift Detection, Recovery & Reconciliation): drift is real and the glossary repeats its taxonomy; the taxonomy IDs, verification modes, marker cache and baseline recoveries are not in the code.
- ADR 161 (Explicit foreign key constraint and index configuration): the first half describes the code; the second half is the abandoned per-foreign-key boolean design under a "superseded" banner.
- ADR 178 (Value objects in the contract): value objects are real; the contract shape it shows is gone, and nothing else says what a value object is.
- ADR 182 (Unified contract representation): one canonical `Contract` type is real; every type shape it shows is wrong.
- `docs/architecture docs/subsystems/3. Query Lanes.md`: the subject is real; most APIs it names (`makeT`, `from(t.user)`, `includeMany`, the ORM lane, TypedSQL) never existed, and nothing else explains the three SQL query surfaces.
- `docs/architecture docs/subsystems/6. Ecosystem Extensions & Packs.md`: extensions and four of its sections are current; the pack manifest, registration API, decorations and bundles were never built.
- `docs/design/10-domains/migration/README.md`: the reasoning behind the CLI vocabulary is current; most command names it uses are wrong (`migrate --to`, `ref <verb>`, `migration compile`, `contract show`).

Done is each rewritten to the code, keeping what is true.

## Three decision record numbers are used twice

ADR 208, ADR 210 and ADR 325 each name two different records (for example "ADR 210 - Index-type registry" and "ADR 210 - Prepared Statements - Author Surface and Driver SPI"), so a bare "ADR 210" is ambiguous. Done is one record of each pair renumbered, with its links updated.

## More records that look dead, found while fixing links

Fixing the links to the deleted records showed three more records built on them, which no audit has checked: ADR 040 (Node task execution environment & sandboxing) runs migration `tasks[]`, which do not exist; ADR 041 (Custom operation loading via local packages + preflight bundles) relies on preflight bundles, which do not exist; ADR 102 (Squash-first policy & squash advisor) is a policy over squash and baseline operations that are not built. Two code comments also still cite deleted records: `packages/3-extensions/sql-orm-client/src/collection-dispatch.ts` (ADR 030) and `packages/1-framework/3-tooling/migration/src/errors.ts` (ADR 027, whose convention is now ADR 239). Done is each record audited and deleted or rewritten, and the two comments pointed at ADR 212 and ADR 239.
