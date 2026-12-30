---
type: ADR
title: "Contract spaces"
description: "An extension that installs tables or other objects ships its own contract and migrations, a *contract space*. Prisma plans, applies and verifies it like the application's, but before it. The project's repository holds a copy of its files, so applying and verifying don't need the package. Each space has its own signature in the database. Removing an extension drops nothing that it created."
x-belongs-to: "/design/subjects/extensions.md"
x-concerns:
  - "/design/subjects/migrations.md"
  - "/design/subjects/data-contract.md"
---

# ADR 212 — Contract spaces

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Extensions](../../design/subjects/extensions.md). <!-- recall -->

## Status

Accepted.

## The CipherStash example is historical

This ADR's worked example is CipherStash as it was on version 2 of its Encrypt Query Language (EQL v2): a contract space that declares the `eql_v2_configuration` table and installs the EQL bundle in one migration operation. The CipherStash extension was built in this repository and later handed over to CipherStash, who maintain it in their own repository. Its current version, `@cipherstash/stack-prisma`, uses EQL v3. Its contract declares nothing, it has no configuration table, and each upgrade reruns the whole bundle as a plain migration under a new invariant. The example still shows why contract spaces exist; it no longer describes CipherStash.

## At a glance

A Prisma Next application's database is the integration point for many parties: the application itself, plus every schema-contributing extension installed in `prisma.config.ts`. This ADR makes each of those parties a **contract space** — a disjoint `(contract.json, migration-graph, head-ref)` tuple — and runs the same per-space planner, runner, and verifier across all of them. The user's repo holds a pinned mirror of every space the application and its extensions own, so apply-time and verify-time flows never need to read an extension package from `node_modules`. One space is the exception: the Prisma contract space, `_prisma`, holds the tables Prisma keeps for itself, is carried by the target package, and is read from the installed package; on PostgreSQL, every command that changes a database applies it before it reads anything, and commands that only read do not apply it ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).

```mermaid
flowchart TB
  subgraph App["App contract space (id: 'app')"]
    AC[contract.json]
    AM[migration-graph]
    AH[refs/head.json]
  end
  subgraph Cipherstash["cipherstash contract space (id: 'cipherstash')"]
    CC[contract.json]
    CM[migration-graph]
    CH[refs/head.json]
  end
  subgraph Pgvector["pgvector contract space (id: 'pgvector')"]
    PC[contract.json]
    PM[migration-graph]
    PH[refs/head.json]
  end
  App -.composed via.-> DB[(Live database)]
  Cipherstash -.composed via.-> DB
  Pgvector -.composed via.-> DB
```

## Context

Before this work, the framework had two parallel mental models for "schema":

- **Application schema** lived in the contract IR (`contract.json`), drove the planner / verifier / migration runner, and was version-controlled in the user's repo.
- **Extension schema** entered the database through `databaseDependencies.init` — an opaque list of SQL strings on the extension descriptor that ran during `db init`. The planner could not see it. The verifier could not describe it. The migration system could not advance it. Strict-mode `dbInit` rejected every object an extension installed as an "extra column / extra table / extra type."

Two band-aids accumulated. `strictVerification: false` globally relaxed the verifier so extension-installed objects no longer failed it — at the cost of also hiding hand-edited drift the user *did* want flagged. A per-extension allowlist on `ComponentDatabaseDependency.installs.{tables,schemas}` let extensions declare *what tables they install* but not *what shape those tables have*, so the verifier could only check existence, not structure. Both papered over the underlying gap: the contract layer had no seam through which a non-application party could say "I own these structures; manage them with the same machinery you manage the application's."

The cipherstash extension forced the conversation. On EQL v2 it contributed ~5,750 lines of SQL: 1 schema, 1 table, several composite types and domains user `Encrypted<String>` columns reference via `nativeType`, plus 169 functions, 46 operators, 4 casts, and 9 operator classes. None of it was describable in any artifact the framework consumed; all of it was visible to the verifier. Monorepo aggregator packages (multiple internal contract owners composed by an aggregator) exhibit the same shape independently.

## Decision

Promote contract spaces to a first-class concept and treat them uniformly across the framework's planning / running / verifying machinery.

### What a contract space is

A **contract space** is a `(contractJson, migrations, headRef)` triple owned by exactly one contributor:

- The **application** owns one space, identified as `'app'`.
- Each loaded extension owns one space, identified by its declared `space-id` (e.g. `'cipherstash'`, `'pgvector'`).
- A monorepo aggregator package can compose multiple internal-package spaces with its own.

Spaces are **disjoint at the artefact level** (separate `contract.json`, separate migration graph) and integrate **only via the live database**. There is no merged contract on disk. The verifier aggregates spaces in memory at verify time, but never serializes the aggregate.

### Extension descriptor field: `contractSpace`

The SQL family's extension descriptor gains an optional `contractSpace` field. Schema-contributing extensions populate it; codec-only or query-op-only extensions leave it absent.

The shape is family-agnostic. `ContractSpace<TContract>` and `ContractSpaceHeadRef` live in `@internal/framework-components/control` so every family (SQL, Mongo, future) reuses the same triple; the family-side descriptor only specialises the contract type parameter:

```ts
// packages/1-framework/1-core/framework-components/src/control/control-spaces.ts
export interface ContractSpaceHeadRef {
  readonly hash: string;
  readonly invariants: readonly string[];
}

export interface ContractSpace<TContract extends Contract = Contract> {
  readonly contractJson: TContract;
  readonly migrations: readonly MigrationPackage[]; // canonical on-disk shape
  readonly headRef: ContractSpaceHeadRef;
}

// packages/2-sql-family/9-family/src/core/migrations/types.ts
export interface SqlControlExtensionDescriptor<TTargetId extends string>
  extends ControlExtensionDescriptor<'sql', TTargetId> {
  readonly contractSpace?: ContractSpace<Contract<SqlStorage>>;
}
```

Whether a value is the application's space or an extension's space is a control-plane concern (the descriptor it travels with, and the `space-id` the runner stamps onto the contract signature row); the type carries no such distinction. This is what lets the Mongo family adopt the concept by specialising the same generic to `ContractSpace<Contract<MongoStorage>>` without duplicating the structural shape.

There is **one** migration package shape across the workspace: `MigrationPackage` from `@internal/framework-components/control` (`{ dirName, metadata, ops }`), augmented to `OnDiskMigrationPackage` with a `dirPath` by the on-disk readers in `@internal/migration-tools`. The SQL family, the migration-tools I/O helpers, and the CLI's `runContractSpaceExtensionMigrationsPass` all consume that single shape — earlier parallel types (`ExtensionMigrationPackage`, `MigrationPackageContents`, `DescriptorMigrationPackage`) whose only difference was the absence of `dirPath` have been collapsed onto `MigrationPackage`.

The descriptor's `migrations` are the same artefacts the framework's emitter writes for application authors. The expected authoring convention is the **contract-space package layout** (see below): the extension's package contains its own emitted `src/contract.json` and `migrations/<dirName>/...` directories, and the descriptor module wires them via JSON-import declarations. The framework reads these values only at `migrate` time and materialises them into the consuming application's repo, where they become indistinguishable from app-authored migrations.

### Contract-space package layout

Every package that exposes a contract space — published extensions (`packages/3-extensions/<extension>/`), internal monorepo extension packages (`examples/multi-extension-monorepo/packages/<pkg>/`), and an aggregate-root application that emits its own contract (`examples/multi-extension-monorepo/app/`) — uses the same on-disk shape:

```text
<package>/
├── prisma.config.ts            ← contract-space-as-project config
├── migrations/
│   ├── refs/head.json               ← hand-pinned (cf. "Open work" below)
│   └── <timestamp>_<name>/          ← emitted by `migration plan` (one dir per migration)
│       ├── migration.json
│       ├── ops.json
│       ├── end-contract.json        ← bookend snapshot
│       ├── end-contract.d.ts
│       └── migration.ts             ← `Migration` subclass
└── src/
    ├── contract.prisma              ← PSL schema source when the space has app-visible schema (preferred — see below)
    ├── contract.ts                  ← optional TS source (narrow exception — see below)
    ├── contract.json                ← emitted (do not edit)
    ├── contract.d.ts                ← emitted (do not edit)
    └── exports/control.ts           ← descriptor; JSON-imports the artefacts
                                       (alternatively `src/control.ts` for
                                        internal/monorepo packages)
```

Key rules (these are the spots where mistakes recur, so the convention spells them out explicitly):

- **Pick the contract source by what the space contributes.** Three cases, each wired in `prisma.config.ts`:
  - *App-visible schema* (models, storage types, namespaces) → author PSL in `src/contract.prisma`; wire `prismaContract('./src/contract.prisma', { output: 'src/contract.json', target })`. PSL is the canonical authoring surface: it reads as a schema (not as builder calls), interoperates with brownfield Prisma schemas, and keeps the contract decoupled from the workspace's TS type system.
  - *Migrations only* — ships no tables, native types or database extensions → omit the contract source entirely; wire `emptyContract({ output: 'src/contract.json', target })`. A pack that installs a Postgres extension is not this case: it declares the extension in its own contract, so `db sign` and strict verification see it (ADR 312), as pgvector's `src/contract.ts` does with `extension('vector', …)`.
  - *Typed objects PSL can't yet express* (e.g. pgvector's parameterised `vector` registration under `storage.types` — `types {}` blocks instantiate, they don't register a parameterised base type) → keep `src/contract.ts`; wire `typescriptContract(contract, 'src/contract.json')`, with a comment in the source naming the missing PSL surface.
- **No `<space-id>` subdirectory inside `migrations/`.** A package owns exactly one contract space, so the space-id directory adds no information. Migration directories sit *directly* under `migrations/`, and `refs/` sits at `migrations/refs/`. Configure this with `migrations.dir: 'migrations'` (not `migrations/<space-id>`).
- **No `src/contract/` subdirectory.** The contract source, emitted `contract.json`, and emitted `contract.d.ts` sit *directly* in `src/`.
- **`prisma.config.ts` is at the package root.** The CLI treats each contract-space package as a self-contained "project"; the in-package config is the source of truth for that project's emit and migration paths.

The contrast with the consuming app's on-disk layout: when an application composes multiple contract spaces, *its* `migrations/` directory ends up with one subdirectory per space (`migrations/<space-id>/`) because there are multiple spaces. That's an emergent shape from composition, not a per-package authoring convention. Inside a contract-space package, the space-id subdirectory does not belong.

Extension authors use the **same emit pipeline** application authors use: PSL (or TS) schema → `prisma-next contract emit` → `<package>/src/contract.{json,d.ts}`; `prisma-next migration plan` → `<package>/migrations/<dirName>/{migration.json, ops.json, end-contract.{json,d.ts}, migration.ts}`. The emitted `migration.ts` extends the same `Migration` abstract class app authors extend (from `@internal/<target>/migration`).

The descriptor module is the only TypeScript code that has to be hand-written:

```ts
// packages/3-extensions/<extension>/src/exports/control.ts
import contractJson from '../contract.json' with { type: 'json' };
import headRef from '../../migrations/refs/head.json' with { type: 'json' };
import baselineMetadata from '../../migrations/<dirName>/migration.json' with {
  type: 'json',
};
import baselineOps from '../../migrations/<dirName>/ops.json' with {
  type: 'json',
};

const baseline: MigrationPackage = {
  dirName: '<dirName>',
  metadata: baselineMetadata as unknown as MigrationMetadata,
  ops: baselineOps as unknown as readonly MigrationPlanOperation[],
};
```

The build pipeline emits the contract artefacts under `src/contract.{json,d.ts}` and `tsdown` bundles them into `dist/`. `prisma-next migration plan` is **not** part of the build script — it is non-idempotent (each invocation generates a new timestamped directory) and is run manually when the contract source changes, exactly the way application authors run it.

#### Two authoring paths: planner-emitted (A) vs hand-scaffolded (B)

Most extensions use **Path A**: `prisma-next migration plan` scaffolds the migration directory from the contract diff (cipherstash on EQL v2 and the audit / feature-flags monorepo packages all followed this), and the resulting `migration.ts` is hand-edited to carry the extension's stable invariantIds and any non-derivable ops (e.g. cipherstash's `installEqlBundle` op + structural `cipherstash:create-*-v1` no-ops). `pnpm tsx migrations/<dirName>/migration.ts` then re-emits `ops.json` + `migration.json` deterministically.

A handful of extensions need **Path B** — hand-scaffolding the migration directory — when the contract declares only `storage.types` (no tables / models). For such contracts the planner returns no operations and `migration plan` refuses with `MIGRATION.PLANNING_FAILED`: "This contract describes nothing migration plan can create, so there is no first migration to plan." The author instead:

1. Creates `migrations/<timestamp>_<name>/` by hand.
2. Seeds `migration.json` with `from: null`, `to: <storageHash from contract.json>`, and `toContract` set to the emitted `<package>/src/contract.json` byte-for-byte.
3. Hand-authors `migration.ts` as a `Migration` subclass returning the production op list (typically a single `rawSql` op installing the underlying database extension) via the `operations` getter.
4. Runs `pnpm tsx migrations/<dirName>/migration.ts` to canonicalize `ops.json` + `migration.json` from the subclass output.

pgvector (whose contract declares only `vector(N)` under `storage.types`) is the exemplar. Future migrations on a Path-B-bootstrapped extension that *do* add tables / models can use `migration plan` (Path A) directly — the path choice is per-migration, not per-extension.

### On-disk layout (the user's repo)

```text
migrations/
├── app/                             ← application space
│   ├── refs/head.json
│   └── 20260508T0942_user_init/
│       ├── migration.json
│       └── ops.json
├── cipherstash/                     ← extension space, pinned by the framework
│   ├── refs/head.json                ← pinned head ref (hash + invariants)
│   └── 20260601T0000_install_eql_bundle/
│       ├── migration.json
│       └── ops.json
└── snapshots/                       ← contract snapshot store, shared by every space
    └── <storage hash>/
        ├── contract.json
        └── contract.d.ts
```

The application's current `contract.json` lives where the project emits it. An extension space's folder holds its head ref and its migrations; the contract a head ref or a migration names is read from the snapshot store under `migrations/snapshots/`, keyed by storage hash. The asymmetry is deliberate: the application space is the user's authoring surface; an extension space's files are framework-owned mirrors of state authored elsewhere.

The framework owns the pinned files. `contract emit` and `migration plan` write them from each configured extension's descriptor `contractSpace` values: the head ref, the head contract's snapshot, and any migration directory not yet on disk. They also remove the folder of a space no configured extension has with a contract space any more, when the folder holds `refs/head.json`, which marks it as one the framework wrote; a folder without it, such as a user's `migrations/seeds/`, is never removed. Each such folder is first renamed to a hidden name, which takes it out of the loader's view at once, then deleted, so a deletion that fails part way leaves only the hidden folder, which the next run deletes. Snapshots stay, as every migration's do. The user reviews the resulting diff in their PR.

Space identifiers are constrained to `[a-z][a-z0-9_-]{0,63}` (filesystem-safe and round-trippable through path manipulation). The Prisma contract space's name, `_prisma`, is outside that pattern and never names a folder: it is not in the user's repository ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).

### Contract signature schema gains a `space` column

The signature table was a single-row table keyed by `id`. It becomes one row per loaded contract space (on PostgreSQL, a row of `prisma.signatures`), primary-keyed by `space`, plus, on a target that carries the Prisma contract space (PostgreSQL today), one row for that space. Prisma 8 does not convert a signature of the single-row layout: reading one fails; see [ADR 021 — Contract Signature Storage](./ADR%20021%20-%20Contract%20Signature%20Storage.md).

| `space`       | `applied_content_hash` | `applied_invariants`                          |
| ------------- | ---------------------- | --------------------------------------------- |
| `app`         | `0a82b3…`              | `["app:user-init-v1", …]`                     |
| `cipherstash` | `7f2c41…`              | `["cipherstash:install-eql-bundle-v1", …]`    |
| `pgvector`    | `9b7e88…`              | `["pgvector:install-vector-v1"]`              |

Three properties hold:

1. **The signature is the truth-of-record** for the live database's per-space applied state.
2. **The set of signature rows must equal the set of loaded spaces** (`'app'` plus every entry in `extensions`), with the Prisma contract space's row counted as declared. The commands that write signatures keep it true. A row of a space the project used to have is a *leftover row*: its space is not in the aggregate, and the contract it records is in the repository's snapshot store. Every successful runner apply (in `db init`, `db update` and `db migrate`, including a run that only records the database's policies) and every `db sign` that signs every space remove each leftover row in the same write, under the same lock, only while it still holds the hash the command read, and never the Prisma contract space's row. Removing a row drops nothing the space created; a space with no row is at the empty contract. A `db migrate` that calls no runner ("Already up to date"), a failed apply, and a `db sign` in which a space fails verification remove nothing, so until the next write the row stays, and `db verify` passes and names it. A row that another process changed after the command read it is left, and so is every row on MySQL, MariaDB and MongoDB when the removal fails after the apply committed: the command succeeds and names the rows it did not remove. A row whose contract the repository never held is an *orphan row*, not a leftover row: another version of the project sharing the database may own it. `db verify` reports it and `db init` and `db update` refuse it, in a dry run too, with advice naming both ways it arises: another version of the project uses the database, or the snapshot under `migrations/snapshots/<hash>/` is missing.
3. **A signature never records migrations that did not apply.** On a target whose DDL is transactional, a multi-space apply runs in one outer transaction, so either every application and extension space's signature advances or none does. The Prisma contract space's signature is not part of that transaction: it is brought up to date and committed before the apply starts, and stays when the apply fails ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). On a target whose DDL is not, a space's signature advances only after its operations ran and its schema verified; on MongoDB it advances after the operations of each migration, and only its last step waits for the schema check ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md#one-signature-write-for-each-migration)).

### Per-space planner, runner, verifier

The framework runs the same machinery once per space:

- **Planner.** Diffs the prior contract for that space against the new contract for that space; produces a migration JSON for that space.
- **Runner.** Applies each space's migrations against the live database, updating the corresponding contract signature row.
- **Verifier.** Aggregates all loaded spaces' contracts into an in-memory expected schema, then compares against the live database.

The producer-side helpers (`planAllSpaces`, `concatenateSpaceApplyInputs`, `verifyContractSpaces`, `emitContractSpaceArtifacts`, `gatherDiskContractSpaceState`, `detectSpaceContractDrift`) live in `@internal/migration-tools/spaces` — target-agnostic primitives. The SQL family wires them into `db init` / `db update` / `db verify` at consumption sites; a Mongo or other family would compose them the same way (the contract-space concept is not SQL-specific even though today only the SQL family ships the wiring).

### Apply-time atomicity and ordering

> **Changed 2026-10-22, for the MySQL target.** This section used to say that every multi-space apply runs in one outer transaction, so a failure rolls back every space. MySQL commits each DDL statement as it runs, and MongoDB DDL bypasses transactions, so neither can keep that promise. Each failed apply now states what it left, in the failure's `failingSpace` and `databaseUnchanged`.

The runner's `execute({ driver, perSpaceOptions })` takes every space's plan in one call.

- **Targets whose DDL is transactional** (Postgres, SQLite). `execute` opens **one** outer transaction and calls `executeOnConnection`, the runner body without `BEGIN`/`COMMIT`, for each space inside it. A failure on any space rolls back every space's writes and reports `databaseUnchanged: true`.
- **Targets whose DDL is not** (MySQL, MongoDB). The runner applies one space at a time, verifies its schema, and only then writes its contract signature; MongoDB's also writes it after each migration before the last. A failure reports whether the database changed. The operations that already ran stay applied, including those of the failing space, and the spaces before it keep their advanced signatures. Running the apply again skips what already holds and finishes the rest.

Either way the failure's payload names the space that failed (`failingSpace`) and says whether the database changed (`databaseUnchanged`). The CLI's `why` names the space when it is not the application's own.

**Cross-space ordering**: extension spaces alphabetical-by-spaceId first, app-space last. The Prisma contract space is not in this order: it is brought up to date in a phase of its own before the command reads any row ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). The convention is sufficient for v1 (a formal cross-space dependency graph is deferred), and matches the implicit dependency direction — application schema may reference extension-provided types (`Encrypted<String>` → `eql_v2_encrypted`), so extension types must exist before the app's `CREATE TABLE` runs.

### Disjoint per-space ownership

Inside a multi-space apply, the app-space planner is invoked against the *full* introspected live schema. Without intervention it would see extension-owned tables (e.g. `eql_v2_configuration`, owned by cipherstash) as "extras" and emit `DROP TABLE` ops.

The planner is given the aggregate as an ownership oracle (`ownership`, a `SchemaOwnership`): for each extra it would drop, it asks whether any contract space owns it, and leaves alone what a sibling space owns. The introspected schema is not pruned before planning, because cross-space foreign keys need every sibling table visible to the diff. The same property is enforced verifier-side by scoping `verifySqlSchema` to `space='app'` (per-space integrity is covered by `verifyContractSpaces` independently).

Both layers enforce the same invariant — disjoint per-space ownership — at different pipeline stages.

### `db init` and `db update`: planning each space

Both commands plan every loaded space with the aggregate planner and apply the plans in the cross-space ordering convention. The application space is planned from the diff between the emitted contract and the introspected live schema. `db init` refuses if the application's signature names another contract ([Changing a database](../../design/subjects/migrations/changing-a-database.md#the-two-strategies)). The plan of `db update` asserts no origin, so the runner does not compare it with the space's signature, except on MongoDB ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md#one-signature-write-for-each-migration)), and the signature is rewritten to the new contract whatever it named before. `db update` also gives the planner the contract the signature names, read from the snapshot store when it can be, to name what an operation would lose and to resolve renames; `db init` gives it none. Each extension space walks its migration graph under `migrations/<space-id>/` from its signature to its pinned head ref, because a plan synthesised from the contract cannot express what an extension's migrations create, such as functions and operators. The [Migration System subsystem doc](../subsystems/7.%20Migration%20System.md#db-init) has the details.

### Descriptor self-consistency

At family-create time the framework asserts `hash(canonicalize(descriptor.contractSpace.contractJson)) === descriptor.contractSpace.headRef.hash`. Mismatch surfaces as `MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH` and identifies the offending extension. Catches the case where an extension author published an inconsistent descriptor (e.g. updated `contractJson` but forgot to regenerate `headRef.hash`).

### What apply-time does not need

Once `contract emit` or `migrate` has run, the user's repo carries everything `db init` / `db apply` / `db verify` need: the application's `contract.json`, each extension space's `refs/head.json` and migration directories under `migrations/<space-id>/`, and the contracts they name in the snapshot store under `migrations/snapshots/`. Apply-time and verify-time paths read **only** the user's repo for these spaces — they never import an extension descriptor module. The Prisma contract space is read from the target descriptor, which is always loaded when migrations are applied because the runner is in the target package. This is what makes the system work in CI / production environments where the extension package may not even be installed:

```bash
$ rm -rf node_modules/@internal/extension-cipherstash
$ prisma-next db init     # ✓ reads only migrations/cipherstash/ on disk
$ prisma-next db apply    # ✓ no migrations to apply
$ prisma-next migrate     # ✗ MIGRATION.EXTENSION_DESCRIPTOR_NOT_FOUND
                          #   cipherstash is in extensions but the package
                          #   isn't installed. Run: pnpm install
```

`migrate` (authoring-time) needs the descriptor to read the extension's *current* state for diffing. Apply-time (`db init` / `db update`) and verify-time (`db verify`) do not. `contract emit` also writes the pinned files from the descriptors ([ADR 312](ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)), so a project that never runs `migrate` can still sign and verify.

**A declared atomicity.** A target does not declare whether an apply is atomic across spaces; each failed apply reports what it left in `databaseUnchanged`, so code that read a field such as `applyAtomicity: 'all-spaces' | 'per-space'` would only repeat that report. And "per space" would wrongly suggest that each space applies all or nothing, when only its contract signature write is atomic and the operations that ran stay applied.

### Verifier integrity checks

`verifyContractSpaces` reports five structurally distinct violation kinds, each with an actionable remediation hint:

| Kind | Cause |
|---|---|
| `declaredButUnmigrated` | Extension declared in `extensions` but no pinned folder on disk. |
| `orphanSignature` | Contract signature row for a space not in `extensions` whose contract the repository does not hold. A row whose contract it holds is a leftover row, which the next signature write removes. |
| `orphanPinnedDir` | `migrations/<space-id>/` directory for a space not in `extensions`. `contract emit` removes it when it holds `refs/head.json`; any other such directory the user moves by hand. |
| `hashMismatch` | Signature row's hash differs from pinned contract's hash (or descriptor's hash, depending on which side is being checked). |
| `invariantsMismatch` | Pinned contract's required invariants are not all in the signature row's applied invariants set. |

(Replaces the legacy `dependency_missing` `SchemaIssue` kind — see "Reporting" below.)

## IR vocabulary boundary (preserved)

The contract IR continues to admit only what a column or field can name as its type:

- **In IR:** tables (with columns, primary keys, foreign keys, indexes, uniques), enums, composite types, domains.
- **Not in IR:** schemas, functions, operators, casts, operator classes/families.

The same boundary applies across all spaces. Cipherstash's space declares `eql_v2_configuration` (table), `eql_v2_configuration_state` (enum), `eql_v2_encrypted` (composite), and the `eql_v2.{bloom_filter,hmac_256,blake3}` domains in its `contract.json` (~3-5 KB). The remaining ~5,750 lines of bundle SQL — functions, operators, casts, op classes — live as the body of one migration op (`installEqlBundle`) inside cipherstash's migration graph, with its own `invariantId`. The verifier is symmetrically blind to those objects on both sides — `verifySqlSchema` doesn't enumerate them, and the IR doesn't declare them — so strict mode is preserved without rejecting them.

Pgvector's `vector` type is in its IR, and so is the `vector` extension itself: [ADR 312](ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md) makes a Postgres extension a contract entity, so the planner creates it from the contract and `db sign` can check it is installed.

## Migration JSON shape

A single `migrate` invocation produces one migration directory per space whose contract changed in this emit, plus refreshed pinned per-space files for every loaded extension. Each migration's `ops.json` is space-scoped — it contains only ops belonging to that space.

**Codec-emitted ops belong to app-space** and are inlined into the relevant app-space migration's `ops.json` alongside the user's own structural ops. See [ADR 213 — Codec lifecycle hooks](./ADR%20213%20-%20Codec%20lifecycle%20hooks.md) for the hook contract and rationale.

```jsonc
// app-space migration: 20260508T0942_user_init/ops.json
{
  "from": null,
  "to": "<app new hash>",
  "operations": [
    { "invariantId": "app:create-table-User-v1",
      "execute": [{ "sql": "CREATE TABLE \"User\" (...)" }] },
    { "invariantId": "cipherstash-codec:User.email:add-search-config@v1",
      "execute": [{ "sql": "INSERT INTO eql_v2_configuration (...) VALUES (...)" }] }
  ]
}
```

```jsonc
// cipherstash-space migration: cipherstash/20260601T0000_install_eql_bundle/ops.json
{
  "from": null,
  "to": "<cipherstash hash>",
  "operations": [
    { "invariantId": "cipherstash:install-eql-bundle-v1",
      "execute": [{ "sql": "...EQL bundle SQL..." }] },
    { "invariantId": "cipherstash:create-eql_v2_configuration-v1",
      "execute": [{ "sql": "SELECT 1" }] }
  ]
}
```

## Reporting

The legacy `dependency_missing` `SchemaIssue` kind is removed. The same diagnostic is now reported through the per-space verifier as one of:

- `EXTENSION_HEAD_REF_DRIFT` — pinned head ref's hash differs from the contract signature (extension is "behind" or "ahead").
- `EXTENSION_HEAD_REF_MISSING` — signature row exists but the pinned head ref is absent (or vice versa) — typically `declaredButUnmigrated` or `orphanSignature`.

The reporting is structurally richer than `dependency_missing` because each kind is independently triggerable and carries a specific remediation hint.

## Lifecycle: who reads from where

| Operation               | Reads descriptor | Reads on-disk pinned state | Reads contract signature         |
| ----------------------- | ---------------- | -------------------------- | -------------------- |
| `prisma-next migrate`   | yes              | yes (compare)              | no                   |
| `prisma-next db init`   | no               | yes                        | yes (writes)         |
| `prisma-next db apply`  | no               | yes                        | yes (read + advance) |
| `prisma-next db verify` | no               | yes (compare)              | yes (compare)        |

The asymmetry between `migrate` (authoring) and the apply/verify path is what makes pinned per-space artefacts load-bearing.

## Consequences

### Positive

- **Extensions are uniformly observable and verifiable.** Strict-mode `dbInit` no longer rejects extension-installed schema objects — they are declared in the extension's contract and aggregated into the verifier's expected schema.
- **One mental model for schema ownership.** The planner, runner, and verifier no longer need a separate "extension" code path; the same primitives serve app-space, extension-space, and (in future) monorepo composition.
- **WYSIWYG-runnable repos.** Every artefact required to apply, hash, verify, or audit the database's expected schema is on disk in the user's repo. CI / production paths never load extension descriptors.
- **Multi-space apply.** The runner's `execute` takes every space's plan in one call, which serves any future "compose multiple migration sources into one apply" use case (not just extensions).
- **Richer drift detection.** Bumping an extension's package version produces a clear PR diff (updated pinned `contract.json` / `contract.d.ts` / `refs/head.json`, plus any new migration directories). The legacy `databaseDependencies.init` mechanism produced no diff at all.

### Trade-offs

- **Extension authors must ship a contract + migration graph**, not just an init-SQL string. The contract-space package layout convention reuses the same CLI pipeline app authors use, so the authoring story is symmetrical: write a TS or PSL schema, run `prisma-next contract emit` + `prisma-next migration plan`, and the descriptor module JSON-imports the resulting artefacts. The framework helpers `emitContractSpaceArtifacts` / `materialiseExtensionMigrationPackageIfMissing` cover the consuming application's repo half; pgvector, PostGIS and citext ship this convention.
- **`migrate` becomes the canonical way to materialise extension bumps.** Bumping an extension in `node_modules` without running `migrate` produces stale pinned artefacts; the drift-detection helper surfaces a non-fatal warning at the next `migrate` invocation.
- **One outer transaction across spaces**, on a target whose DDL is transactional, is a stronger correctness guarantee than the per-extension `databaseDependencies.init` path provided. Such a target inherits the constraint that all SQL across all spaces in a single emit must be transactionally compatible (which is already true of the existing single-space path). A target whose DDL is not transactional gives a resumable apply instead.

### Non-goals (deferred)

- **Dropping what a removed extension created.** Removing an extension from `extensions` removes its space: `contract emit` removes its pinned folder, and the next command that writes signatures removes its signature row (property 2). Nothing drops what the space created. Tables and columns it installed stay in the database, owned by nobody, and `db verify --strict` reports them as extras until the application declares them in its own contract or drops them with its own migration. Removing an extension while the application's schema still depends on objects it installed (e.g. `Encrypted<String>` columns referencing `eql_v2_encrypted`) is safe only when the application declares those objects itself. Moving a space to the empty contract through the runner is not offered: the empty contract is a placeholder hash, never a destination, and a plan synthesised from a space's last contract would miss what its migrations created outside that contract.
- **Codec-id-changed lifecycle event.** When a user upgrades an extension in a way that changes a codec ID (`cipherstash:string@1` → `@2`), the codec needs a way to emit a "rotate" migration op. Cleanly extends the existing event vocabulary; deferred until needed.
- **Cross-space dependencies as a first-class concept.** Convention-based ordering (extensions first, app-space second) is sufficient for v1 given the fixed apply order.
- **Cross-space codec hooks.** Codec-emitted ops are app-space-bound by API shape — the hook signature has no parameter for cross-space context. See [ADR 213](./ADR%20213%20-%20Codec%20lifecycle%20hooks.md).
- **`migrations/refs/head.json` ergonomics.** Today the extension author hand-pins `migrations/refs/head.json` after running `migration plan` (copy `to` from the latest migration's metadata; copy `providedInvariants` from the same). Adding a `prisma-next refs update` (or equivalent) command that emits/refreshes head pins from the latest migration is a small follow-up.

## Alternatives considered

- **Each component declares its database dependencies,** `databaseDependencies.init`, with an id such as `postgres.extension.vector`, a label and the operations that install it. The planner emits the operations whose id is missing from the introspected database. It needs no list of extensions in the target, but the framework only learns whether an id is there. It can't say what an extension installed, verify its structure, or move it to a new version, and an offline plan has to guess the state from the components that are configured now.
- **On every target whose DDL is not transactional, advance a space's signature only after its schema verified.** Rejected for MongoDB, where a run that stops would then repeat finished migrations ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md#alternatives-considered)).
- **Infer what a database needs from the extensions a contract lists,** or map a component's name to a database object in the target. Rejected: it ties the target to extensions it can't know, and matching by name is fragile.

## Related

- [ADR 021 — Contract Signature Storage](./ADR%20021%20-%20Contract%20Signature%20Storage.md) — signature schema gain of `space` column; PK change to `(space)`.
- [ADR 197 — Migration packages snapshot their own contract](./ADR%20197%20-%20Migration%20packages%20snapshot%20their%20own%20contract.md) — per-package metadata shape used by `MigrationPackage`.
- [ADR 208 — Invariant-aware migration routing](./ADR%20208%20-%20Invariant-aware%20migration%20routing.md) — `findPathWithDecision`, which `db init` and `db update` use to walk an extension space's migration graph.
- [ADR 169 — On-disk migration persistence](./ADR%20169%20-%20On-disk%20migration%20persistence.md) — the migration directory shape extended per-space.
- [ADR 213 — Codec lifecycle hooks](./ADR%20213%20-%20Codec%20lifecycle%20hooks.md) — schema-driven companion mechanism that emits app-space ops in response to per-field events.
