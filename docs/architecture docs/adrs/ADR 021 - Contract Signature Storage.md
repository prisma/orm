---
type: ADR
title: "Contract signature storage & verification modes"
description: "Each database holds a contract signature: one row for each contract space, with the storage hash and profile hash of its contract. Only the migration runner and `prisma db sign` write it. No contract is stored in it, and the database's policies are in a table of their own. The SQL runtime reads it once and only warns if it differs. `prisma db verify` is the check that fails."
x-belongs-to: "/design/subjects/migrations.md"
---

# ADR 021 — Contract signature storage & verification modes

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted. [ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md) makes these tables a contract space the target package carries. On PostgreSQL they are created and changed by that space's migrations, which every command that changes a database applies first, instead of by statements each runner issued on first use, and they are in the schema `prisma` ([ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)). SQLite, MySQL and MariaDB follow it with tables of their own, `prisma_signatures`, `prisma_config` and `prisma_ledger`, and MongoDB with collections of those names. On PostgreSQL each contract space's signature is a row of `prisma.signatures`, and the database's policies ([ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)) are in a table of their own, `prisma.config`, as they are in `prisma_config` on SQLite, MySQL, MariaDB and MongoDB. [ADR 333](ADR%20333%20-%20The%20runtime's%20contract%20signature%20check%20only%20warns.md) supersedes what this record says the runtime does when the signature cannot be read or decoded, and its strict-mode refusals: the runtime's check only warns.

## Context

The runtime and the migration runner must know which data contract a database currently satisfies. Plans carry meta.coreHash and meta.target and must be verified against the database before execution. We need a durable, unambiguous contract signature in the database plus clear verification modes suited to dev, CI, and production.

## Decision

Store the current contract identity in a small, reserved table, `prisma.signatures` on PostgreSQL, in each database:
- The contract signature records the contract's storage hash, in the column `core_hash`, and the profile hash of the capabilities the contract requires, in `profile_hash`
- The SQL runtime checks the signature once per runtime, before its first use of the database, and warns on a difference (see Verification). The MongoDB runtime does not check it
- Cross-environment drift is reported with structured errors and remediation guidance, never auto-patched

The record is called the contract signature because `db sign` writes it, and it says which contract a contract space was signed with. In prose it is "contract signature", which keeps it apart from a cryptographic signature and from a PostgreSQL function signature.

## Contract signature schema

### Default for Postgres

The tables as the first migration of the Prisma contract space creates them:

```sql
create schema if not exists prisma;

create table prisma.signatures (
  space text primary key,
  core_hash text not null,
  profile_hash text not null,
  invariants text[] not null default '{}',
  signed_at timestamptz not null default now()
);

create table prisma.config (
  id boolean primary key default true,
  policies jsonb not null default '{}',
  constraint config_single_row check (id)
);
```

A row of `signatures` says which contract one contract space was signed with. `config` holds at most one row, for the whole database: the policies in force, in the same form a ref declares them. They are two tables because they describe different things: a signature belongs to one space, and a policy governs every space in the database. A database whose `config` has no row takes the default policies.

The release candidates kept one table, `prisma_contract.marker`, with the columns `contract_json`, `canonical_version`, `app_tag` and `meta` as well. Nothing read the first three, and `meta` held only the policies. The Prisma contract space's first migration moves each of its rows into `signatures`, moves the application row's `meta.policies` into `config`, and drops it.

On every target a contract space's signature reads as the framework's `ContractSignatureRecord`, which has only `storageHash`, `profileHash`, `invariants` and `updatedAt`, the time the signature was last written. It carries no policies; a family reads them with `readDatabaseConfig`.

### Schema evolution (TML-2397)

The contract signature was originally a singleton — one row keyed by `id smallint primary key default 1`. [ADR 212 — Contract spaces](./ADR%20212%20-%20Contract%20spaces.md) made each contract space (the application plus every loaded schema-contributing extension) own its own signature row, so the schema gained a `space text not null` column and re-keyed by `(space)`:

- The application's row uses `space = 'app'`.
- Each extension's row uses its declared space identifier (e.g. `'cipherstash'`, `'pgvector'`).
- Space identifiers are constrained to `[a-z][a-z0-9_-]{0,63}`.

Prisma 8 does not convert a signature of the singleton shape: the project keeps no code for databases an earlier pre-release wrote. A database that still has one fails when the signature is read. On PostgreSQL a command that only reads reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and a command that changes the database stops at the Prisma contract space's column check with `MIGRATION.PRECHECK_FAILED`; on the other targets the read fails as `CONTRACT.SIGNATURE_READ_FAILED`.

### Notes
- `signatures` has one row per loaded contract space, primary-keyed by `space`. The application has one row (`space = 'app'`); each loaded extension has one row; the Prisma contract space has one row (`space = '_prisma'`), which records the form these tables themselves are in.
- core_hash holds the contract's storage hash
- profile_hash records the contract's required capabilities the database was signed for; `prisma db verify` reports a mismatch and the runtime warns
- invariants is the set-semantic, monotonic record of `invariantId`s that have been applied to this database at least once in its history. Populated by server-side union on every successful `migrate`; never shrinks. The reading is "applied-at-least-once," not "currently true of the data" — the data transform's `check` is the authority for the latter. See [ADR 208 — Invariant-aware migration routing](ADR%20208%20-%20Invariant-aware%20migration%20routing.md) for the full semantics.
- signed_at is when the row was last written
- A contract is never stored in these tables. On PostgreSQL a migration's destination contract is kept in a table of its own, `prisma.contract`, once per storage hash: the contract store. Contracts are stored only where the target keeps a contract store, which only PostgreSQL does, and not for every migration: with `db.ledgerContracts: false` in `prisma.config.ts` none is stored, with the setting unset a migration whose snapshot is missing or malformed is applied without its contract, and the migrations of the Prisma contract space never store one ([ADR 344](ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)). The table is created whatever the setting.

### Other targets
- **MySQL and MariaDB**: the tables `prisma_signatures`, `prisma_config` and `prisma_ledger` in the current database, beside the application's tables, created by the first migration of the MySQL target's Prisma contract space, which MariaDB's descriptor carries too.
  - **Column types.** PostgreSQL's columns, in MySQL's types, each for a reason. `space` and the hashes are `varchar(191)`, as in the release candidates' tables, because MySQL indexes a key column only up to that length. `invariants` and `policies` are `text`, as `invariants` and `meta` were, holding JSON text, so that a release candidate's `meta` that is not JSON is copied as it is and reads as unreadable policies, where a `json` column would refuse it. `signed_at` and the ledger's `created_at` are `datetime(3)`, as before. The ledger's `operations` departs from the release candidates' `longtext` and is `json`, as PostgreSQL's is `jsonb`, because Prisma writes it only as JSON and every release candidate wrote it so; MariaDB stores a `json` column as `longtext` with a `json_valid` check, and the first migration accepts either.
  - **One row of policies.** `prisma_config` holds its one row under the key `id = 1`, which the check constraint `prisma_config_single_row` enforces. The contract cannot declare that check, as on SQLite, so its hash does not cover it.
  - **Compare-and-swap.** MySQL has no `RETURNING`, so a compare-and-swap reads the row with `FOR UPDATE` before it writes.
  - **A release candidate's database.** It has `_prisma_marker` and `_prisma_ledger`. The first migration moves their rows, and the application row's `meta.policies` into `prisma_config`, and drops them.
  - **A first migration that stopped part way.** MySQL commits each DDL statement as it runs, so each copy skips the rows an earlier run copied, and a run that stopped part way finishes when the command runs again. The ledger is moved first and `_prisma_marker` last, and the Prisma contract space's row is written after that. While either release-candidate table is there and `prisma_signatures` has no row for the Prisma contract space, every read outside the Prisma contract space reports that space as behind. The release candidates never wrote a signature for the `_prisma` space, so its earlier contract is recognised by where its records are; from then on it is handled like any contract space behind its head. A release-candidate table that a release candidate's tool creates again after the row is written is ignored. A run that stops after dropping `_prisma_marker` and before writing the row leaves every record copied and no sign of the stop; reads then read the copied records, and the next command that changes the database writes the row.
- **SQLite**: the tables `prisma_signatures`, `prisma_config` and `prisma_ledger`, created by the first migration of the SQLite target's Prisma contract space, with PostgreSQL's columns in SQLite's types: `invariants` is JSON text, `signed_at` and the ledger's `created_at` are the text the datetime codec writes, and `prisma_config` holds its one row under the key `id = 1`, which a check constraint enforces. The runner merges the `invariants` set inside `BEGIN EXCLUSIVE` (no native text-array merge in SQL). A database a release candidate set up has `_prisma_marker` and `_prisma_ledger`; the first migration moves their rows, the application row's `meta.policies` into `prisma_config`, and drops them.
- **Mongo**: the collections `prisma_signatures`, `prisma_config` and `prisma_ledger`, created by the first migration of the MongoDB target's Prisma contract space, each with the `$jsonSchema` validator its model derives ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md), [Subsystem 10 — Contract spaces](../subsystems/10.%20MongoDB%20Family.md#contract-spaces)). A signature is a document `{ _id: <spaceId>, storageHash, profileHash, invariants, updatedAt }`; the config is the one document `{ _id: 1, policies }`; a ledger entry is a document with its `space`. A database a release candidate set up has one collection, `_prisma_migrations`, holding the signatures (the policies under the application signature's `meta.policies`) and the ledger entries; the first migration moves them and drops it.
- On every target the tables, or MongoDB's collections, are created and changed only by the migrations of the target's Prisma contract space.

## Ownership and lifecycle
- The migration runner and `prisma db sign` are the only components that update the contract signature. In one case a user writes it by hand, as the upgrade instructions describe: on a MySQL, MariaDB or MongoDB database where a run finished migrations without recording them, and only if `db sign` can't
- It writes `core_hash`, `profile_hash`, and the `invariants` union at the end of a successful edge apply, in the same transaction when transactional DDL is available
- A run of several migrations records each when its operations have run, first in the ledger and then in the signature. So a signature in between says only that the operations up to its contract ran or were found done, not that the schema was compared with that contract, because the runner is given only the contract the run ends at. The profile hash is that contract's, too. On PostgreSQL and SQLite the run stays one transaction, so nobody sees such a signature. On MySQL, MariaDB and MongoDB, which can't undo the finished migrations, a run that stops leaves it, and the next run starts at the migration that stopped. MySQL and MariaDB write the ledger entry and the signature of a migration in one transaction, so neither is ever there without the other. MongoDB can't ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md#one-signature-write-for-each-migration))
- On MySQL, MariaDB and MongoDB, a run that finds every operation done and then stops leaves a database without a signature unsigned. Such a database may be ahead of its migrations, and a signature would claim a contract that nobody compared it with. Once the run changes the database, the migrations found done are recorded, because their checks may not hold any more. MongoDB records them when the run stops after an operation has changed the database. MySQL and MariaDB record them just before the first statement that changes something, so that a run that dies there doesn't start at the first one again. The price is a signature on a database whose first statement the server then refuses; `db sign` still works there. The Prisma contract space is exempt on all of them, since nobody signs it by hand
- On MySQL, MariaDB and MongoDB, the runner compares the signature with the one the plan was made from, also for plans that assert no origin: those of `db init` and `db update`, and of `db migrate` on a database without a signature. Each command plans before it takes the lock, so another one may have recorded migrations in between, and the plan would repeat them. PostgreSQL and SQLite don't compare these plans
- It also writes an entry to the migration ledger for audit. Where the family has a contract store and the run has the migration's destination contract to store, it first stores that contract, so a failed store leaves no ledger row. A run has none to store under `db.ledgerContracts: false`, for a migration whose snapshot is missing or malformed while the setting is unset, and for a migration of the Prisma contract space ([ADR 344](ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md))
- When only the contract's required capabilities change, `prisma db sign` writes `profile_hash` after verification confirms the database provides the contract's `db.` capabilities (core_hash remains unchanged)
- The `invariants` field is merged server-side, atomically. Postgres uses a self-referential expression `invariants = array(select distinct unnest(invariants || $N::text[]) order by 1)`; Mongo uses an aggregation pipeline (`$setUnion + $sortArray`); SQLite merges the set inside `BEGIN EXCLUSIVE` together with signature read/write paths. The server-side path means a single statement (or document operation, or exclusive transaction) reads the existing set, unions in the incoming ids, dedupes, and writes — eliminating the read-then-write race that two concurrent runners would otherwise expose if they each unioned client-side and wrote back. `invariants: []` is a no-op merge (preserves existing set), not a clobber. See [ADR 208 §"Server-side merge for invariants"](ADR%20208%20-%20Invariant-aware%20migration%20routing.md) for the rationale.
- The runtime reads but never mutates the signature
- The SQL runtime reads the contract signature once and keeps the result for the life of the runtime
- If the signature is missing, the runtime warns with `CONTRACT.SIGNATURE_MISSING` and goes on ([ADR 333](ADR%20333%20-%20The%20runtime's%20contract%20signature%20check%20only%20warns.md))

## Namespacing and multi-tenant
- Default behavior is per schema for Postgres
- Each database has one `prisma.signatures` and one `prisma.config`
- The runtime verifies against the schema implied by the Plan's meta.refs or a configured default schema
- Alternative centralized mode is supported for platforms that mandate a single control schema
- Not built: a `signatureLocator` that adapters would surface to find the row by schema or tenant
- Policy is defined by deployment, not by Plans
- Plans must not embed tenant identifiers beyond normal table qualification

## Verification

The SQL runtime has one verification mode, `onFirstUse`, set by `verifyContractSignature: 'onFirstUse' | false` (the default is `'onFirstUse'`). The MongoDB runtime does not check the signature.

- Once per runtime, before its first use of the database, the SQL runtime reads the contract signature and compares the signature's hashes with the contract's storage hash and profile hash. It keeps the result for the life of the runtime
- On a mismatch of the storage hash, or of the profile hash when the contract has one, it warns with `CONTRACT.SIGNATURE_MISMATCH` and goes on
- A read that cannot reach the database fails the call with the driver's connection error, and the next use reads again. A read that fails in any other way is a warning, `CONTRACT.SIGNATURE_READ_FAILED`, or `CONTRACT.SIGNATURE_ROW_CORRUPT` when the row cannot be decoded
- `false` turns the check off
- Modes that check at startup or for every plan are not built; a check that must fail is `prisma db verify`

## Drift handling

### Error taxonomy
- `CONTRACT.SIGNATURE_MISSING` when the contract signature table or row is absent
- `CONTRACT.SIGNATURE_MISMATCH` when DB core_hash and the contract's storage hash differ, or the contract has a profileHash and DB profile_hash differs from it (run `prisma db sign` if the contract's required capabilities changed on purpose)

### Behavior
- A missing or mismatched contract signature makes the runtime warn ([ADR 333](ADR%20333%20-%20The%20runtime's%20contract%20signature%20check%20only%20warns.md)). `prisma db verify` fails on either
- `prisma db verify`'s failures say what to run: `prisma db sign`, or a migration when the database differs from the contract

### Minor drift tolerances
- Only comment and description changes are considered minor and may be ignored if the profile declares them non-material
- Column default differences, index method changes, and nullability are material and must be reconciled by a migration

### Cross-environment examples
- Dev DB on Hdev, app built against Hhead → the runtime warns, and `prisma db verify` fails and says to migrate the database from Hdev to Hhead
- Prod DB on Hprod, CI previewing Hprod → Hnew with `prisma db migrate --dry-run` → refuses when no path exists or a policy of the database forbids a migration on it; release gates promotion on this status

## Concurrency and locks
- Contract signature updates are performed inside the transaction that applies an edge where possible
- The runner acquires an advisory lock before applying an edge and holds it until the signature is updated
- Reads do not take locks beyond default read consistency
- If transactional DDL is not available, the runner orders operations to minimize partial apply and re-reads the signature before updating to defend against concurrent writers

## Configuration

### Runtime
```typescript
createRuntime({
  contract,
  adapter,
  driver,
  verifyContractSignature: 'onFirstUse' | false,
})
```

### Runner
```typescript
createRunner({
  adapter,
  adminDriver,
  ledger: { enabled: true },
  lock: { namespace: 'prisma-next', keyStrategy: 'per-database' }
})
```

## Performance
- Contract signature read is O(1), and the SQL runtime reads it once

## Security
- The contract signature table should be owned by a role with DDL privileges
- Application roles require SELECT on `prisma.signatures` only: the SQL client's check on first use reads the application space's row and never the policies
- A role that runs a command that reads the policies (`db migrate`, `db update`, `db sign`, `migration status`) reads `prisma.config` as well as `prisma.signatures`; `db verify` reads `prisma.signatures` only; the runner role also writes both tables and the ledger, and owns the `prisma` schema, since a later release may change these tables
- No secrets are stored in the signature or ledger

## Alternatives considered
- **Storing the hash in database comments or extension metadata**: rejected due to portability and permission variability across vendors
- **Storing the hash outside the database in an app config store**: rejected because it breaks the invariant that the database can self-describe its contract
- **The policies under the application row's `meta`, in the contract signature**, as the release candidates did. Rejected on every target: the policies govern every space in the database, so a row that belongs to one space is the wrong place for them, and a reader had to know which space's row held them.
- **The contract's JSON in the signature**, for drift analysis. Rejected: nothing read it, every writer wrote `NULL`, and a contract is large. Where contracts are kept, PostgreSQL's `prisma.contract` keeps them once per hash, unless the project turns storing off ([ADR 344](ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)).
- **"Marker", the release candidates' name for the record.** Rejected: it says nothing to someone who finds the table in their database.
- **"State" for the record.** Rejected: everything Prisma stores is state, so the word tells the reader nothing.
- **"History" for the ledger.** Rejected: a ledger means exactly what the table is, an append-only record of what was applied.
- **Recording the migrations of a run together, after the last,** as every runner of 8.0.1 did. Rejected: on MySQL, MariaDB and MongoDB a run that stops then repeats finished migrations, which can drop a table, column or collection that a later one has since filled, or stop on every run. And before a migration that can't run in a transaction, the ones before it have to be recorded.
- **No exception to the rule that only the runner and `db sign` write the signature.** Rejected: `db sign` can't record invariants, and refuses a database that the stopped migration has half changed, so such a database would have no way out.
- **Recording a full migration history as the source of truth**: retained as an optional ledger for audit, but the signature remains the authoritative state

## Consequences

### Positive
- Simple, fast verification with minimal reads
- Unambiguous drift detection that agents and humans can reason about
- Works across environments and supports squashed baselines without special cases

### Trade-offs
- Requires creating a reserved schema/table in each target schema or a centralized control schema

### Runtime read-side behaviour (TML-2680)

The SQL runtime's contract signature read path no longer throws on hash mismatch or absent signature. Instead, on the first `execute()` call per runtime (unless `verifyContractSignature: false`), the runtime emits a structured `warn`-level log line with `code: 'CONTRACT.SIGNATURE_MISMATCH'` or `code: 'CONTRACT.SIGNATURE_MISSING'` and proceeds with the query. The check runs **once per runtime instance**; subsequent queries skip the signature read entirely. The signature write path and the explicit `db-verify` CLI verification surface are unchanged. Operators who need fail-fast verification should use `db-verify`; the runtime's role is a silent diagnostic during normal query execution.

The read runs before the runtime's first use of the database: its first statement, or a connection taken to hold (by `connection()`, a transaction, or a subclass's raw connection such as a Supabase role session), whichever comes first. It always goes through the driver. Reading before a caller holds a connection matters on a pool with no connection to spare: a read at the first statement could wait for the connection its own caller held, as a Supabase role-bound query would, or on a PostgreSQL pool of one a first query's read and a first transaction would wait for each other until the pool's connection timeout. A read that cannot reach the database fails the call, with the driver's connection error, and the next use reads again; drift, and a read that fails in any other way, are logged warnings.

## Testing
- Migration runner tests that contract signature is updated atomically with edge apply
- Runtime tests for the check, on and off
- Drift scenarios across schemas and tenants
- Adapter conformance tests for signature DDL and read APIs

## Open questions
- Optional replication of the contract signature to read replicas and how verification should behave on replicas
- Standardizing a minor drift whitelist beyond comments for specific adapters under strict guarantees
- PPg-specific UI for visualizing current signature, proposed edges, and promotion gates

## Related

- [ADR 212 — Contract spaces](./ADR%20212%20-%20Contract%20spaces.md) — promotes the contract signature from singleton to one-row-per-loaded-space.
- [ADR 208 — Invariant-aware migration routing](./ADR%20208%20-%20Invariant-aware%20migration%20routing.md) — `invariants` semantics on the signature.
