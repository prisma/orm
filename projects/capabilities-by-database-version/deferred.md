# Deferred: capabilities by database version

Work this project found and did not do. Each item says what is wrong today and what done looks like.

## A contract source given no capabilities is not refused

A config built without the PostgreSQL package's `defineConfig` that forgets `requiredCapabilities` in the source options, or gives an empty list, emits a contract with no capabilities, and nothing refuses it. Refusing it needs the SQL family to know that a target expects some. Done is a refusal at emit that names the missing option.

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

## ADR 105 and ADR 106 describe an extension encoding the code does not have

Slice 8 removed their capability passages, and the rest of both records still does not describe the code. ADR 105 encodes a pack's contribution under `extensions.<ns>` as `version`, `decorations` and `constructs`, with `EMIT_EXT_*` error codes; ADR 106 gives the canonical order and sort rules for those keys and says the canonical form feeds the storage hash. In the code, an extension's entry in a contract is `kind`, `id`, `familyId`, `targetId`, `version` and `types` (`extractExtensionPackMeta` in `packages/1-framework/3-tooling/cli/src/control-api/contract-enrichment.ts`), no `decorations`, `constructs` or `EMIT_EXT_` code exists in `packages/`, and neither hash covers `extensions` ([ADR 332](../../docs/architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). Done is each record rewritten to the encoding the code has, or deleted with any surviving fact folded into a current record.

## Docs describe an `includeMany` API that does not exist

`docs/architecture docs/subsystems/3. Query Lanes.md` (the section "Nested Array Includes (includeMany)"), ADR 020 (the `includeMany` projection rule and the example "SQL DSL includeMany"), ADR 030 and ADR 003 describe a SQL DSL method `includeMany`. No `includeMany` exists in `packages/` or `examples/`. Slice 8 removed the capability claims about it; the rest of the passages still describe it. Related relations are loaded by the ORM client's `include()` ([ADR 164](../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)), and the SQL builder's lateral subqueries are `lateralJoin()` and `outerLateralJoin()`. Done is each passage rewritten to the API the code has, or removed.

## ADR 027 and ADR 068 are wholly superseded by ADR 239

ADR 027's header says ADR 239 supersedes it: codes are dotted `NAMESPACE.SUBCODE` names, there is no `ErrorCategory` union, and ADR 239 holds the namespace list and the crosswalk. Slice 8 only removed the capability codes that do not exist from ADR 027; its category union, namespace list and code lists still describe the retired scheme, and the current codes are in `docs/reference/error-reference.md`. ADR 068's header says the same of it: ADR 239 drops its `E.NAMESPACE.SUBCODE` spelling, and the vendor-to-code mapping moves onto ADR 239's scheme. Slice 8 only removed its capability negotiation wording and its capability example. Done is both records deleted, after checking that ADR 239 or the error reference holds everything in them that is still true, with their links moved to ADR 239.

## The contract's `Source` type carries a flat capability map

`Source` in `packages/1-framework/0-foundation/contract/src/types.ts` has `capabilities?: Record<string, boolean>`, and the contract document schema (`packages/1-framework/0-foundation/contract/schemas/data-contract-document-v1.json`, the source's `capabilities`, "Feature flags relevant to this source") describes it. It is a third capability shape: flat flags on a view or source, with no `db.` or `conn.` provider, which ADR 335 does not have. `Source` is exported (`src/exports/types.ts`), and nothing in `packages/` reads `source.capabilities`. Done is the field removed from the type and the schema; that is a change to the framework domain, so it goes to the operator first.

## Docs whose subject is real but whose text mostly is not

An audit of the docs this project touched found records that describe something real but whose text mostly is not true of the code. These ten describe something nothing else records, so each needs rewriting to the code:

- ADR 001 (Migrations as Edges): the decision and the self-edge rules ADR 208 (Invariant-aware migration routing) relies on are true; the edge artifact shape, `tasks[]`, the shadow-database preflight and the scope sections are not.
- ADR 005 (Thin Core Fat Targets): the principle is true; the package list, `storage.extensions.<target>` and the removed hooks are not.
- ADR 112 (Target Extension Packs): extensions are real; its SPIs, `decorations` and `E_PACK_*` codes are not, and no other record says what an extension contributes.
- ADR 123 (Drift Detection, Recovery & Reconciliation): drift is real and the glossary repeats its taxonomy; the taxonomy IDs, verification modes, signature cache and baseline recoveries are not in the code.
- ADR 161 (Explicit foreign key constraint and index configuration): the first half describes the code; the second half is the abandoned per-foreign-key boolean design under a "superseded" banner.
- ADR 178 (Value objects in the contract): value objects are real; the contract shape it shows is gone, and nothing else says what a value object is.
- ADR 182 (Unified contract representation): one canonical `Contract` type is real; every type shape it shows is wrong.
- `docs/architecture docs/subsystems/3. Query Lanes.md`: the subject is real; most APIs it names (`makeT`, `from(t.user)`, `includeMany`, the ORM lane, TypedSQL) never existed, and nothing else explains the three SQL query surfaces. Its operations paragraph also describes manifests binding a `typeId`, and says only a pack registers an operation; the execution context registers the target's, the adapter's and every extension's `queryOperations`.
- `docs/architecture docs/subsystems/6. Ecosystem Extensions & Packs.md`: extensions and four of its sections are current; the pack manifest, registration API, decorations and bundles were never built. Its "Maturity and governance" section says `profileHash` changes when the capability list changes; only a change to the capabilities that are on changes it (ADR 332).
- `docs/design/10-domains/migration/README.md`: the reasoning behind the CLI vocabulary is current; most command names it uses are wrong (`migrate --to`, `ref <verb>`, `migration compile`, `contract show`).

Done is each rewritten to the code, keeping what is true.

Later reviews found six more of the same kind. Each is to be rewritten to the code, or removed where nothing in it is true:

- ADR 220 (Plan execution identity for middleware correlation): its subject, `planExecutionId`, has no hits in `packages/**/src`, and ADR 271 replaced it.
- ADR 101 (Advisors Framework): no advisors framework exists in the code.
- ADR 043 (Advisory lock domain & key strategy): its diagnostics list fields such as `dbUuid` and `tenantId` that appear nowhere in the code; the only lock error built is MySQL's `MIGRATION.SIGNATURE_LOCK_TIMEOUT`.
- `docs/reference/framework-integration-analysis.md`: it names an adapter `openCursor()` and capability flags `canServerCursor` and `canExplain`, none of which exist.
- ADR 039 (Migration graph path resolution & integrity), its section on a committed graph index: no `graph.index.json` exists in the code.
- The comment on the `codecs` key in `packages/1-framework/1-core/framework-components/src/annotations.ts` says the SQL runtime's `decodeRow` reads `meta.annotations.codecs`; nothing in `packages/2-sql-family/5-runtime/src/codecs` reads it.

## Thirteen decision record numbers are used more than once

A bare "ADR NNN" is ambiguous for each of these numbers. ADR 204 names three records; the others name two:

- 159: "Definition-only contracts and type-only codec-operation maps"; "Driver Terminology and Lifecycle"
- 169: "Declared applicability for mutation default generators"; "On-disk migration persistence"
- 187: "MongoDB schema representation for migration diffing"; "Transaction-scoped streams use invalidation not buffering"
- 204: "Domain actions vs composable primitives in the control plane"; "Single-Path Async Codec Runtime"; "Single-tier runtime"
- 205: "Execution metadata lives on AST"; "SQL cast emission is adapter policy"
- 207: "Codec call context per-query AbortSignal and column metadata"; "Family-instance capability views for the framework CLI"
- 208: "Higher-order codecs for parameterized types"; "Invariant-aware migration routing"
- 210: "Index-type registry"; "Prepared Statements - Author Surface and Driver SPI"
- 212: "AST-bound codec resolution"; "Contract spaces"
- 223: "CLI telemetry defaults to opt-out with a first-run notice"; "Target-owned default namespace"
- 224: "Control Policy — framework-locked vocabulary and family-owned dispatch"; "Namespace concretions address entities by coordinate"
- 324: "Generated files import from the module the facade names"; "The same coordinate is the same object"
- 325: "MariaDB is its own target that extends the MySQL target"; "init gets everything about a database from its facade"

Done is one number per record, with the links and bare mentions of each renumbered record updated.

## An extension's features can depend on the installed version of its database extension

An extension's operations or indexes can need a minimum version of the database extension it wraps; for example, HNSW indexes need pgvector 0.5. Capabilities do not cover this: a capability is a fact about the database version or the connection, checked by `prisma db sign` or the client, and extensions declare none (ADR 335). The project's spec left the need to the extension system, and no decision record or code covers it yet. Done is a decision on where an extension states the database-extension version it needs and what checks it, recorded in a decision record and built.
