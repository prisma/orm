---
type: ADR
title: "Storing contracts in the database is a family capability that a project setting controls"
description: "On PostgreSQL, each applied migration also stores its end contract in the database, before its row in the ledger, so that Prisma Studio can show what changed. `db.ledgerContracts: false` switches this off. `true` makes a command refuse if the database can't do it. Support is optional for each database's code, and readers must cope with a missing contract."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/databases.md"
---

# ADR 344 — Storing contracts in the database is a family capability that a project setting controls

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-15
**Domain:** Migration System, Adapters & Targets
**Changes:** [ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md) (a new capability, the first that reads the database and whose presence depends on the target's adapter), [ADR 021](ADR%20021%20-%20Contract%20Signature%20Storage.md), [ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md) and [ADR 240](ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md) (PostgreSQL's table of contracts is filled only while the project stores contracts; the table itself stays). Each is updated in place.

## At a glance

On PostgreSQL, when `db migrate` applies a migration, it writes a row to the ledger, `prisma.ledger`, Prisma's record of the migrations applied to the database. Just before that row, it stores the migration's destination contract (the contract the database is at once the migration has run) in `prisma.contract`, under the contract's storage hash. A contract already stored under that hash is not stored again. Prisma Studio and the Console read the table `prisma.contract` directly, with SQL, to show what each migration changed.

A project that does not want them turns storing off in `prisma.config.ts`:

```ts
// prisma.config.ts
import 'dotenv/config';
import { definePrismaConfig } from 'prisma/config';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './prisma/contract.prisma',
    db: {
      connection: process.env['DATABASE_URL']!,
      ledgerContracts: false,
    },
  }),
});
```

`db migrate` then applies its migrations and writes their ledger rows, and stores no contract. The setting has three values:

| `db.ledgerContracts` | What `db init`, `db update` and `db migrate` do |
| --- | --- |
| unset | Store contracts if the target can store them, and store none if it cannot |
| `false` | Store no contract |
| `true` | Store the contract of every migration of the project. If the target cannot store contracts, refuse before reading or changing the database |

With `true` on SQLite, which cannot store contracts, `db init`, `db update` and `db migrate`, the dry runs of the first two, and `db migrate --dry-run` refuse at their start:

```text
$ prisma db migrate
✘ [MIGRATION.CONTRACT_STORE_UNSUPPORTED] This target cannot store contracts in the database
  why: The project asks for contracts to be stored in the database (`db.ledgerContracts: true` in prisma.config.ts), and the target "sqlite" cannot store them. The database was not changed.
→ Remove `db.ledgerContracts` from prisma.config.ts, or set it to `false`.
```

`db sign` stores no contract, and ignores the setting.

## Decision

### The framework: a capability to read stored contracts

This record calls the place a database keeps contracts the **contract store**, to tell it apart from the **snapshot store**, the contract snapshots on disk under `migrations/snapshots/` that migrations import and the planner reads ([ADR 240](ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)).

Keeping a contract store is an optional capability of a family instance, in the shape [ADR 207](ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md) gives every optional capability. The capability's only method reads; storing is a promise the family keeps inside its ledger write, described below. `framework-components` declares the capability and its type guard:

```ts
export interface ContractStoreCapable<TFamilyId extends string = string> {
  readContract(options: {
    readonly driver: ControlDriverInstance<TFamilyId, string>;
    readonly storageHash: string;
  }): Promise<unknown>;
}

export function hasContractStore(instance): instance is ControlFamilyInstance & ContractStoreCapable;
```

`readContract` resolves to the stored JSON value, or `undefined` when nothing is stored under that hash. It does not deserialize it, because a contract an earlier release stored may not deserialize in this one, and its readers want the JSON.

A family that has the capability promises this:

- When the migration runner hands the family's ledger write a migration's destination contract, the family stores it first, on the runner's driver, and only then writes the ledger row.
- If storing fails, no ledger row is written. So a reader that finds a ledger row written while contracts were stored also finds its contract. The order, not the transaction around the two writes, is what guarantees this, so it holds on a target whose transaction does not cover everything, such as MySQL, where each DDL statement commits as it runs.

The runner receives each contract in its options, as `migrationEdges[].destinationContractJson`.

### The SQL family: the adapter descriptor declares the store

The SQL family creates its control adapter only when it first needs it. So when it builds the family instance, it cannot ask the adapter whether it can store contracts. The SQL control adapter descriptor, the object a target exports to describe and create its control adapter, declares it instead, with an optional `contractStore`. The declaration is the store itself, with both of its methods, so a target cannot declare a store without providing both:

```ts
export interface SqlContractStore<TTarget extends string = string> {
  storeContract(options: { adapter; driver; storageHash: string; contractJson: unknown }): Promise<void>;
  readContract(options: { adapter; driver; storageHash: string }): Promise<unknown>;
}

// PostgreSQL's adapter descriptor
const postgresAdapterDescriptor: SqlControlAdapterDescriptor<'postgres'> = {
  // ...
  contractStore: postgresContractStore,
};
```

The SQL family instance has `readContract` only when its adapter descriptor declares a store, so `hasContractStore` answers truthfully. The family's `writeLedgerEntry` stores the contract through the store, when it is handed one and the descriptor declares a store, and then writes the ledger row through the adapter. The adapter's own `writeLedgerEntry` takes no contract.

PostgreSQL declares a store, on the table `prisma.contract`, keyed by storage hash; storing a hash that is already stored keeps its one row. Its `readContract` throws `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` in a database that a release candidate of 8.0 set up and that no command of this release has brought up to date yet, because the table is not there. SQLite, MySQL and MariaDB declare none, and the MongoDB family has no contract store. Any of them can gain one in a later 8.x release without breaking anything.

### The project: the setting

The control client is the programmatic interface the commands are built on. It applies `db.ledgerContracts`, as it brings the Prisma contract space up to date ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)), so a program that uses the client gets the same behaviour as the commands. The operations the client and the commands call, which are internal to the toolchain, apply it too, so it holds wherever they are called from. A program goes through the client. The commands fill the option from the config. These take it:

| Where | How |
| --- | --- |
| The client's `dbInit`, `dbUpdate` and `migrate` | the option `ledgerContracts` |
| The client's `bringPrismaContractSpaceUpToDate` | the option `ledgerContracts`, only so it can refuse under `true` before it changes the database; it stores nothing |
| The operations `executeDbInit` and `executeDbUpdate` (internal) | the option `ledgerContracts` |
| The operation `executeMigrateShowPlan` (`db migrate --dry-run`, internal) | reads `db.ledgerContracts` from the config it is given, which it already receives whole |

What each value does:

- **`true` refuses at the start.** Where the family has no contract store, each of those refuses with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` before it brings the Prisma contract space up to date, and before anything else reads or changes the database. It refuses in every mode, including dry runs, `db migrate --dry-run` and runs with nothing to apply. So a project learns at its first command, not at the first deploy that happens to apply a migration.
- **Which contract is stored.** `db init` and `db update` store the contract they apply. `db migrate` takes each migration's contract from its snapshot.
- **`true` also refuses a contract it cannot store.** A migration whose snapshot is missing, or present but malformed (not JSON, the JSON `null`, or content that does not match its hash), has no contract to store, so the run refuses with `MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE`, naming the migration. It refuses before it applies any of the project's migrations, though it may already have brought the Prisma contract space up to date. `db init` and `db update` refuse the same way for a migration of an extension's contract space, which they apply from the repository, whose snapshot is missing or malformed.
- **Unset applies such a migration without storing its contract.** When the snapshot is malformed, the run warns that the database records no contract for that migration. When the snapshot is missing, it does not warn: a missing snapshot is a state the apply already accepts, since the runner needs only `migration.json` and `ops.json`, whereas a malformed one is a damaged file. A snapshot that exists but that the command cannot read from disk, for example because of a permission error, is neither: the migration cannot be loaded, so the command fails whatever the setting.
- **`false` hands the runner no contracts**, so none are stored, and nothing warns about a malformed snapshot: nobody expects a contract in the database, so none is lost.
- **A target without a contract store** stores nothing and warns about nothing, unless the setting is `true`.
- **The Prisma contract space never stores a contract**, whatever the setting: the contracts of its migrations belong to the release, not to the project.
- **The table stays.** `prisma.contract` is part of PostgreSQL's Prisma contract space whatever the setting.

### The client reads a stored contract

`ControlClient.readContract(storageHash)` resolves to one of three results:

```ts
type ReadContractResult =
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'found'; readonly contractJson: unknown };
```

The results:

- `unsupported`: the target has no contract store, so it never stores contracts.
- `missing`: the store holds nothing under that hash.
- `found`: the stored contract, under that hash.

A reader can tell `unsupported` from `missing`, and they call for different messages. It cannot tell why a contract is missing, because the setting is in `prisma.config.ts` and the database does not record it: on PostgreSQL a migration applied with storing off reads as `missing`, like one whose snapshot was missing or malformed when it was applied. Because the store is keyed by hash and keeps every row, either kind of migration reads as `found` instead when an earlier migration stored a contract under the same hash.

The set is closed, because the three cover every case ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)). Like the family's method, it can also throw, for example `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` on PostgreSQL.

Every contract this release stores is a contract document, the form of `contract.json`, with its `formatVersion`: where a run holds the contract Prisma built in memory, as `db init` and `db update` do, the run prints it with the target's serializer before handing it to the runner. A contract that an earlier release stored may lack `formatVersion`, because that release stored the contract built in memory, so a reader of the store should accept a document without one.

## Why

**Some projects do not want stored contracts.** A stored contract is a whole contract, about 2 to 3.5 KB for each model in it, one for each storage hash a migration reaches, and nothing deletes them. A project with many models and many migrations stores megabytes it may never read. Storing them with no way to turn it off gives such a project no way to limit what is kept.

**Not every target can store contracts.** Only PostgreSQL does. ADR 207 keeps the family interface free of features some families cannot provide, so storing is a capability, not a required method.

**No store method in the framework.** Nothing in the framework would call one: storing happens inside the family's ledger write, and [ADR 185](ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md) puts an interface where it is consumed. A store outside the ledger write could also break the order that keeps a failed store from leaving a ledger row.

**On by default.** Unset keeps what PostgreSQL did before, so Studio's and the Console's views stay as they are. A team whose contracts are too large sets `false`.

**Unset means "where the target can".** If the default were `true`, every command that changes the database would refuse on every target without a contract store.

**A project setting, not a database setting.** The database config, the record a database keeps of itself as a whole, holds rules the database enforces on every tool that changes it, such as its policies ([ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)), which protect data. Storing contracts protects nothing: a migration applied without its contract leaves a gap in what a reader can show. And a flag in the database would not help readers: a database also holds migrations applied before the flag was set, so readers must handle a missing contract whatever the flag says.

**The control client applies it.** The client, and the operations it and the commands call, decide before anything changes, for the commands and for programs alike. Families and targets only store what they are handed.

## How this departs from ADR 207

Five things are new for an ADR 207 capability:

- **It reads the database.** Earlier capabilities turn an input the family already has, such as an introspected schema or a list of operations, into a view. `readContract` takes a driver and runs a query.
- **Its presence depends on the target's adapter, not only on the family.** The SQL family has the capability on PostgreSQL and not on SQLite. The adapter descriptor's declaration decides it, because the family must answer `hasContractStore` before the adapter exists.
- **It is absent where unsupported, not present and throwing.** The SQL family instance's methods for PSL contracts (inferring and building one) exist on every SQL target and throw where the target cannot serve them. `readContract` exists only where a store is declared, so the type guard gives the true answer.
- **The client's method says "unsupported" in its result.** ADR 207's client methods return `undefined` when the capability is absent. From the family, `undefined` already means "nothing stored under this hash", so the client returns `{ kind: 'unsupported' }` instead.
- **The operations call the type guard themselves.** ADR 207 has commands go through the client. The operations `executeDbInit`, `executeDbUpdate` and `executeMigrateShowPlan` call `hasContractStore` through their shared helper `contractStoringOf`, not through the client, so each applies the setting wherever it is called from; `db migrate --dry-run` calls `executeMigrateShowPlan` without the client.

## Consequences

- A migration whose contract is not stored leaves two gaps in a reader such as Prisma Studio: the schema it leads to, and the change made by the next migration, which starts from it.
- A reader of stored contracts handles three cases: a target that never stores contracts, a migration whose contract is missing for whatever reason, and a found contract.
- A target author who adds a contract store declares `contractStore` on the adapter descriptor, implements both methods, and creates the table in the migrations of the target's Prisma contract space, so it exists whatever the setting. Its migration runner hands each edge's `destinationContractJson` to the family's `writeLedgerEntry`, which takes it as a required key so a runner cannot leave it out by accident; every SQL runner in this repository already does. The store keeps one copy per storage hash, returns the stored JSON value, and returns `undefined` for an unknown hash.
- A target that stored contracts inside its adapter's `writeLedgerEntry` stops storing them once it is built against this release, without any error: the contract is no longer passed to that method, and an implementation whose own parameter type still declares the optional field type-checks and finds it `undefined`. It stores again once it declares the store.
- An extension's migrations reach a project through its descriptor, and the project's snapshot store holds only what `contract emit` writes there. So an extension's descriptor ships the contract each of its migrations ends at, as `endContractJson`, and `contract emit` writes each one into the project's snapshot store beside the head snapshot. An extension that does not ship them still works, but a project that sets `true` cannot apply its migrations that do not end at its head.
- Authors of `ControlClient` test doubles add `readContract`.
- A project that sets `true` and moves to a target without a store is refused until it changes the setting.

## Alternatives considered

- **The name `db.storeContracts`.** Rejected: `storeContracts: false` reads as if Prisma would stop recording which contract the database matches. The setting is about the contracts behind the migration ledger's hashes, which users know from `migration log`, so it is `db.ledgerContracts`, and the control client's option is `ledgerContracts`.
- **The name `migrations.storeContracts`.** Rejected: beside `migrations.dir` it reads as storing contracts on disk.
- **Keep the write as a side effect of PostgreSQL's ledger write.** Rejected: a capability only one target has, hidden in a method every target implements, with no way to turn it off.
- **A required method on every family.** Rejected by ADR 207.
- **A store method on the framework capability.** Rejected: nothing in the framework would call it, and storing outside a ledger write would break the order.
- **Ask the adapter at call time, as the family does for some optional adapter methods.** Rejected: the type guard needs the answer when the instance is built, before the adapter exists.
- **A setting read only by the CLI.** Rejected: programs that use the control client directly would always store.
- **A setting in the database config, declared in the migrations folder beside the database's policies.** Rejected for the reasons under "A project setting, not a database setting".
- **Off by default.** Rejected: it changes what PostgreSQL did before, and empties Studio's and the Console's views for every project that does not opt in.
- **Remove the table.** Rejected: Studio's and the Console's views depend on it.
