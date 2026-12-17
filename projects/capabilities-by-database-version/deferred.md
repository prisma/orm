# Deferred: capabilities by database version

Work this project found and did not do. Each item says what is wrong today and what done looks like.

## A contract source given no capabilities is not refused

A config built without the PostgreSQL package's `defineConfig` that forgets `requiredCapabilities` in the source options, or gives an empty list, emits a contract with no capabilities, and nothing refuses it. Refusing it needs the SQL family to know that a target expects some. Done is a refusal at emit that names the missing option.

## What the ORM client does without interactive transactions

A contract that does not list `conn.interactiveTransactions` gets a refusal from `db.transaction(...)`. The ORM client's own implicit transactions for writes that take several statements, and `connection().transaction()`, are not refused. No driver without interactive transactions exists yet. Done, with the first such driver, is a decision and a refusal or a documented non-atomic behaviour.

## `init` writes the newest version, not the server's

`init` writes the newest PostgreSQL version's list into a new project, because `--probe-db` is optional and runs after the files are written and the driver installed. All four versions' lists are equal today. When they differ, a user on an older server gets a refusal at signing that names the capabilities to remove. Done is `init` writing the list for the server's version when `--probe-db` is given, which needs the probe to run before the starter schema's `capabilities` block (or a TypeScript contract's `defineContract`) is written, or that list to be rewritten after it.

## The CLI's general advice after a drift guesses the workflow

After `db verify` or `db sign` finds a database that differs from the contract (a missing table, a wrong column type), the CLI suggests `db update` or changing the contract to describe the database. Both guess how the project changes its database. A project that uses migrations should write a migration, and the database is not always the truth. Done is advice that follows from what the project does, or none where the CLI cannot tell.

## The database refusal travels as a schema issue

Verification reports a database that lacks capabilities as one more issue in its list of schema differences, with its own cause, and the CLI filters it out of the drift output in several places. It is a verdict on the server, not a difference in the schema. Done is a field of its own on the verification result, beside the schema issues, which the CLI and the runner read the same way.

## "Capability" also names an optional family feature

ADR 207 calls an optional method on a family instance a capability (`SchemaViewCapable`, `PslContractInferCapable`), a different concept from the capabilities a contract requires. One user-facing message carries it: `contract infer`'s refusal says "The configured family does not implement the PslContractInferCapable capability". The type guards for them are in `packages/1-framework/1-core/framework-components/src/control/control-capabilities.ts` (`hasMigrations`, `hasSchemaView`, `hasPslContractInfer`); the capability gating pattern doc no longer lists that file as an example of contract capabilities. Found in [terminology-review.md](terminology-review.md); outside this project, which is about what a contract requires.

## A driver instance that does not declare its capabilities

The compile-time check reads a driver's descriptor and the runtime check reads its instance (`SqlDriver.capabilities`, optional). A third-party driver whose descriptor declares a connection capability but whose instance does not gets a type check that passes and a warning at run time that is wrong. It is never silent, and Prisma's own drivers declare both from one constant. Making the field required would change every driver class and about 50 test files for that case, so it is left optional, and the SQL runtime README says the two must match.

## Signing does not notice a MySQL stack on a MariaDB server, or the reverse

The MySQL and MariaDB targets read the leading version numbers of `SELECT VERSION()`. A MariaDB server reports `10.11.6-MariaDB…`, which the MySQL target reads as version 10.11, newer than its newest row, so signing passes with MySQL's capabilities. Done is each target refusing a server of the other family, which needs a new kind of finding and its wording in the framework.

## MySQL, MariaDB and SQLite `init` set no `serverRequirement`

The PostgreSQL and MongoDB init contributions give `prisma orm init` the oldest supported version as `serverRequirement`, so `init --probe-db` reports a server that is too old. The MySQL, MariaDB and SQLite contributions set none, so `init` does not check their floor; the first check is at `db sign` or the first migration command. Done is each contribution reading `MYSQL_MIN_SERVER_VERSION`, `MARIADB_MIN_SERVER_VERSION` or `SQLITE_MIN_VERSION` for its `serverRequirement`, with a probe where the target has none.

## `db migrate` with nothing to apply keeps the old capability list in the signature

When the database is already at the contract's storage hash, `db migrate` applies nothing and leaves the signature as it is, even when its profile hash differs from the contract's. So a change to the required capabilities alone always needs a separate `db sign`, as the upgrade instructions say. `db migrate` records the new profile hash only when it applies a migration (`runner.ts` of each SQL target). This is behaviour every SQL target already had. Done is `db migrate` recording the contract's profile hash when it differs, with nothing to apply.

## Runtime adapters still carry an always-empty `capabilities` member

This slice moved the connection's capabilities to the drivers, so no adapter provides a capability any more. The member stays: `RuntimeAdapterDescriptor.capabilities`, `AdapterProfile.capabilities` and the `<db>AdapterCapabilities` constants (`postgresAdapterCapabilities`, `mysqlAdapterCapabilities`, `sqliteAdapterCapabilities`), each now an empty list. Removing it changes the framework's adapter interfaces, which is outside this slice's design. Done is the member removed, or ADR 335 saying why it stays.

## MySQL, MariaDB and SQLite clients do not check `conn.interactiveTransactions`

The PostgreSQL client refuses the callback form of `transaction()` when the contract does not list `conn.interactiveTransactions`: a type error through `InteractiveTransactionsListed`, and a run-time refusal through `assertInteractiveTransactionsListed` (`postgres-members.ts`, and Supabase's `supabase.ts`). The MySQL, MariaDB and SQLite clients have neither, so their `transaction()` works whatever the list holds, and the driver list in their contracts states a dependency nothing enforces. The upgrade instructions say so. Done is the same type-level and run-time check on those three clients as on PostgreSQL.

## PostgreSQL extension packs require all of `postgres15`

citext, pgvector, PostGIS and Supabase each spread the whole `postgres15` list into their contract's `requiredCapabilities`, even citext, which ships no tables. Signing checks every space's `db.` keys against the database's version, so an extension's list should state only what it uses; then a key a later release moves to a newer version row refuses only the extensions that use it. The other SQL databases' extension guide tells authors to list only what they use, and the built-in packs do not. Done is each pack listing the keys its own queries and schema use, or `[]` when it uses none.

## ADR 105 and ADR 106 describe an extension encoding the code does not have

Slice 8 removed their capability passages, and the rest of both records still does not describe the code. ADR 105 encodes a pack's contribution under `extensions.<ns>` as `version`, `decorations` and `constructs`, with `EMIT_EXT_*` error codes; ADR 106 gives the canonical order and sort rules for those keys and says the canonical form feeds the storage hash. In the code, an extension's entry in a contract is `kind`, `id`, `familyId`, `targetId`, `version` and `types` (`extractExtensionPackMeta` in `packages/1-framework/3-tooling/cli/src/control-api/contract-enrichment.ts`), no `decorations`, `constructs` or `EMIT_EXT_` code exists in `packages/`, and neither hash covers `extensions` ([ADR 332](../../docs/architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). Done is each record rewritten to the encoding the code has, or deleted with any surviving fact folded into a current record.

## Docs describe an `includeMany` API that does not exist

ADR 020 (the `includeMany` projection rule and the example "SQL DSL includeMany"), ADR 030 and ADR 003 describe a SQL DSL method `includeMany`. No `includeMany` exists in `packages/` or `examples/`. Slice 8 removed the capability claims about it and deleted the Query Lanes section on it; the rest of the passages still describe it. Related relations are loaded by the ORM client's `include()` ([ADR 164](../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)), and the SQL builder's lateral subqueries are `lateralJoin()` and `outerLateralJoin()`. Done is each passage rewritten to the API the code has, or removed.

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
- `docs/architecture docs/subsystems/3. Query Lanes.md`: the subject is real; most APIs it names (`makeT`, `from(t.user)`, the ORM lane, TypedSQL) never existed, and nothing else explains the three SQL query surfaces. Its operations paragraph also describes manifests binding a `typeId`, and says only a pack registers an operation; the execution context registers the target's, the adapter's and every extension's `queryOperations`.
- `docs/architecture docs/subsystems/6. Ecosystem Extensions & Packs.md`: extensions and four of its sections are current; the pack manifest, `registerPack` registration API, decorations, bundles and hosted preflight were never built. Their sections now each say so in one sentence, but they still need rewriting to the code or removing.
- `docs/design/10-domains/migration/README.md`: the reasoning behind the CLI vocabulary is current; most command names it uses are wrong (`migrate --to`, `ref <verb>`, `migration compile`, `contract show`).

Done is each rewritten to the code, keeping what is true.

Later reviews found more of the same kind. Each is to be rewritten to the code, or removed where nothing in it is true:

- ADR 220 (Plan execution identity for middleware correlation): its subject, `planExecutionId`, has no hits in `packages/**/src`, and ADR 271 replaced it.
- ADR 101 (Advisors Framework): no advisors framework exists in the code.
- ADR 043 (Advisory lock domain & key strategy): its diagnostics list fields such as `dbUuid` and `tenantId` that appear nowhere in the code; the only lock error built is MySQL's `MIGRATION.SIGNATURE_LOCK_TIMEOUT`.
- ADR 039 (Migration graph path resolution & integrity), its section on a committed graph index: no `graph.index.json` exists in the code.
- The comment on the `codecs` key in `packages/1-framework/1-core/framework-components/src/annotations.ts` says the SQL runtime's `decodeRow` reads `meta.annotations.codecs`; nothing in `packages/2-sql-family/5-runtime/src/codecs` reads it.
- ADR 021 (Contract signature storage & verification modes): the signature tables and the runtime check are real and its capability and verification passages are corrected; but it has ticket IDs in its headings, a history narrative in place of the decision, many terms it never defines, and alternatives in the middle of the record.
- ADR 007 (Types Only Emission): the decision is true; its example, `makeT`, its package names and its hook list are stale.

## The namespace diagnostic wording has no rule now

This project deleted the always-apply agent rule `namespace-diagnostic-wording.mdc`, because loading it into every session cost context in sessions that never touch these messages. The messages still follow its wording, for example `Unsupported(...)` in `packages/2-sql-family/2-authoring/contract-psl/src/unresolved-type.ts` tells the user to add the pack to `extensions` in `prisma.config.ts`. Done is that wording kept by a test or a rule, if a diagnostic about an unavailable namespace is built again.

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

## A contributed block written with no name is dropped silently

The parser accepts a top-level block with no name, such as `enum {}`, and the symbol table then skips it (`packages/1-framework/2-authoring/psl-parser/src/symbol-table.ts`, `claim`). No interpreter sees it, so the author gets no error and the block has no effect. `AuthoringPslBlockDescriptor.name.required` exists but no code reads it. Found while specifying the `capabilities` block ([slice-psl-capabilities-block.md](slice-psl-capabilities-block.md)), which is a keyword of its own and does not depend on this. Done when such a block is refused with a message that says it needs a name.

## `contract infer` does not write a `capabilities` block

`contract infer` reads the database's schema, which carries no database version, so it cannot choose `+postgresNN`. Done when infer carries the version it reads and writes `capabilities { +<version> +<driver> }`.

## The `capabilities` block writes only `prefix.name` keys

ADR 335 says any string is a capability key, and a list in TypeScript or in the config may hold one with no dot or two dots. The schema's `capabilities` block can write only `prefix.name`. That gap matters only once the config option is removed at Prisma 9.0: that removal must decide whether such keys stay writable, and how.
