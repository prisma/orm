# ADR 240 — Contract snapshots live in a content-addressed store

Status: **Accepted**.

Amends: [ADR 197 — Migration packages snapshot their own contract](ADR%20197%20-%20Migration%20packages%20snapshot%20their%20own%20contract.md), [ADR 232 — A migration is authored against its start and end contract snapshots](ADR%20232%20-%20A%20migration%20is%20authored%20against%20its%20start%20and%20end%20contract%20snapshots.md).

Related: [ADR 199 — Storage-only migration identity](ADR%20199%20-%20Storage-only%20migration%20identity.md), [ADR 218 — Refs with paired contract snapshots and universal graph-node invariant](ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md).

## Decision

Every distinct migration contract is stored exactly once per migrations root, in a content-addressed store at `migrations/snapshots/<hex>/contract.json` + `contract.d.ts`, where `<hex>` is the contract's `storage.storageHash` (bare 64-hex, [ADR 010](ADR%20010%20-%20Canonicalization%20Rules.md)). A migration package directory carries only `migration.ts`, `migration.json`, and `ops.json` — its bookend contracts resolve through the store by hash, not from files inside the package. Per-package sibling copies (`start-contract.*` / `end-contract.*`) and per-space head copies (`migrations/<space-id>/contract.*`) no longer exist.

A rendered `migration.ts` imports the store directly:

```ts
#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@internal/postgres/migration';
import type { Contract as Start } from '../../snapshots/6c26c85a74b9429d6bb929df0c3e5035352fdb4cc2ee0e711a7a215e490041b1/contract';
import startContract from '../../snapshots/6c26c85a74b9429d6bb929df0c3e5035352fdb4cc2ee0e711a7a215e490041b1/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/6b4636f85cc2d7b2f8d4a70bd2c520246b4bbe786aa55d3b77592fae5c4d458f/contract';
import endContract from '../../snapshots/6b4636f85cc2d7b2f8d4a70bd2c520246b4bbe786aa55d3b77592fae5c4d458f/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({ schema: '__unbound__', table: 'user', column: col('avatar', 'text') }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
```

matching the on-disk layout:

```text
migrations/
  snapshots/
    6c26c85a74b9429d6bb929df0c3e5035352fdb4cc2ee0e711a7a215e490041b1/
      contract.json
      contract.d.ts
    6b4636f85cc2d7b2f8d4a70bd2c520246b4bbe786aa55d3b77592fae5c4d458f/
      contract.json
      contract.d.ts
  app/
    20260303T1000_merge_alice/
      migration.ts
      migration.json
      ops.json
```

## Why a store, not sibling copies

A chain of N migrations previously stored roughly 2N copies of N+1 distinct contracts: each migration package held its own `start-contract.*` / `end-contract.*` pair, so a contract sitting at the boundary between two migrations was written once by the predecessor as its destination and again by the successor as its source. Deduplicating by content removes that redundancy without losing any information the manifest doesn't already carry. `migration.json`'s `from` / `to` fields already record the storage hash on both sides of every edge, so no link file is needed to find a migration's bookend contracts — the hash itself is the address.

## Keyed by storage hash

The store is keyed by `storage.storageHash`, not a hash over the full contract. Because `migration.json` already carries `from` / `to` as storage hashes (ADR 199), every reader that already has a hash in hand — a migration manifest, a ref pointer, a `--to <hash>` argument — resolves the store entry directly, with no secondary index to maintain.

The same content-addressed shape already exists on the Postgres control plane: `prisma_contract.contract` (`packages/3-targets/postgres/1-target/src/contract-free/control-bootstrap.ts`) is a `core_hash text primary key` table holding one row per distinct contract, referenced by the ledger's `origin_core_hash` / `destination_core_hash` columns with no foreign key (a baseline origin has no stored contract by definition). The parallel is Postgres-only — SQLite's control plane inlines contract JSON directly into marker/ledger rows and has no content-addressed table of its own.

## Write-if-absent, made sound by canonicalization

Writing a snapshot checks only whether `snapshots/<hex>/` already exists; if it does, the write is skipped without comparing bytes. Two writers may replace the entry instead, when it differs: a command that brings a database or a ref to a contract, under the rule below, and the framework for an extension's head contract (see [An entry is the contract whose questions were last answered at its storage](#an-entry-is-the-contract-whose-questions-were-last-answered-at-its-storage)). Skipping is safe because every write path produces the same bytes for the same contract. The JSON is canonicalized: `canonicalizeJson(contractJson)` plus a trailing newline. The `.d.ts` is deterministic rather than canonical: every writer renders it from the entry's JSON through the control client's `renderContractDts`, and the store joins its lines, so two producers writing the entry for the same hash always agree on the bytes. Without that, write-if-absent could silently keep whichever producer wrote first even when a later producer's bytes differed from the file it walked past. Each write lands in a temporary directory under `snapshots/` and is `rename`d into place, so a concurrent or interrupted write cannot leave a partial entry visible under its real hash.

The `.d.ts` is written on one line to keep pull requests short: each snapshot would otherwise add hundreds of lines to the pull request that adds it. This is safe because nothing at run time and nothing in the CLI reads the file as text; only the TypeScript compiler and editors read it, through the type imports in a rendered `migration.ts`. The store keeps the generated header as one block comment and joins every other line break, with the indentation after it, into one space. It refuses text that joining would change, such as a line comment after the header. The `contract.json` / `contract.d.ts` pair that `contract emit` writes next to the project's contract source stays pretty-printed, because application code imports it and people open it.

The upgrade scripts under `skills/prisma-8/upgrading/app/upgrades/` are the exception: some of them read store declarations as text, patch them, and write entries without going through the store. A store can therefore hold formatted entries written before this release beside single-line ones, since the store never rewrites an existing entry and the scripts keep the form they find. Any future upgrade step that patches store declarations must accept both forms.

## An entry is the contract whose questions were last answered at its storage

Two contracts that differ only in their domain surface, such as model, field or enum member names, share one storage hash (ADR 199 excludes those fields from the hash), and so share one store entry. This ADR first kept whichever was written first, on the grounds that the domain fields are not part of what a migration promises about storage.

[ADR 324](ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md) made that premise false. The planner pairs objects by the names in the origin contract, which it reads from this store. An entry that keeps an older contract makes the next plan pair by stale names: after a rename answered once, the next plan asks the same question again, and answering it with `--delete` deletes the renamed object's data.

Replacing the entry whenever a command applies a contract is not safe either. Every database at a storage plans from its entry, so a run that writes a new contract there decides how the data of every such database reads. A run that asked no question, such as `db init` on a new database or `db sign`, would make the rows of a removed `Account` read as `Person`'s in every other database at that storage, and no command would ask.

So an entry under a storage hash is the contract whose questions the project last answered at that storage. One step records the contract a command brought a database or a ref to: `db init`, `db update`, `db sign` when it advances a ref, and `migration plan` for the contract it plans to. It writes an absent entry. It replaces a present one only when this run planned from that entry and answered every question of the plan (`db update` against a database already at the storage, and `migration plan` between two contracts of the same storage), or when a plan from the entry to the new contract asks no question, is not refused and has no operation; it makes that plan offline, with the function `migration plan` uses. Otherwise it keeps the entry and the command says so: `db update` then asks every database at that storage about the removed objects, and `--rename` keeps their data. An entry that exists but no command can read (its folder has no `contract.json`, or the file does not parse, has no format version, does not match its hash, or the family cannot deserialize it) is never replaced or planned around silently: it may be the only record of what an earlier contract stored at that storage, and a plan without it cannot see that a new model, field or enum value takes the storage of an old one, so it would not ask. `db update` refuses when the entry of the contract the database is at is such an entry (`MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE`), and the step keeps such an entry and warns. Both name the file and say to restore it from version control, or, with no good copy, to delete its folder, at the cost that `db update` then cannot tell when new data takes the storage of earlier data. The step runs after the database has changed, so whenever it cannot tell whether the plan asks for any other reason (the entry has a format version of a newer release, the space aggregate cannot be built, or the planner throws or refuses), it keeps the entry, warns with the reason, and lets the command succeed and its ref advance. `db migrate` writes an absent entry and never replaces one. The extension head contract is a case of its own: the framework replaces it with the installed extension's contract.

This has four consequences:

- **A run that answers nothing never decides for other databases.** The cost is a question with a safe answer: after `db init --db` brings a new database to `Person`, the next `db update` against it asks about `Account`, and `--rename Account:Person` answers it. That database holds rows written for `Person`, and the first answer is recorded for every database at the storage, so the warning and the question say to answer on a database that holds the earlier data; `--delete` given on the new database would delete its `Person` rows and leave the old database unasked.

- **Older migrations see new types.** A `migration.ts` that starts or ends at a replaced hash imports its contract types from the entry, so after a change that only renames, it typechecks against the new names. A data transform written against an old name stops compiling when the migration is run again. Its `ops.json` and migration hash do not change.
- **One entry serves every database and ref at that storage, and the last answer wins.** When refs `db` and `staging` both stand at a hash, the answer given on one database decides what the next one is asked: the next `db update --advance-ref staging` plans from the contract the first run wrote. A ref can also stand at a hash whose entry was kept, so the ref names the storage and the entry another contract of it. Keeping each database's own contract with that database or its ref, rather than in a store all of them share, is the lasting fix, and it is not built.
- **The store is no longer content-addressed in the strict sense.** A file under `snapshots/<hex>/` can change, and the change shows in a pull request.

The storage hash covers only `storage` ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)), so the same holds for the target, the capabilities and the profile hash: a snapshot is one contract with that storage, and its name identifies only its `storage`. A reader that takes anything else from a snapshot must not treat it as authoritative. One reader does: the contract-space loader takes an extension space's target and hashes from the snapshot its head ref names, and `db sign` records that profile hash in the space's marker. So the framework, which owns an extension's head snapshot as it owns `refs/head.json`, replaces that snapshot when it differs from the installed extension's contract. Without that, a project that moves between targets that write the same storage, such as from MySQL to MariaDB, would keep a head snapshot that says `mysql` and be refused, and an extension whose capabilities changed with no change to its storage would keep its old profile hash.

## Runner independence is preserved

`migration apply` reads only `migration.json` and `ops.json` per package; it never touches `snapshots/`. `migrationHash` already excludes the contract snapshot from its hash inputs (ADR 199), so moving the snapshot into a shared store changes no migration's identity — every committed `migrationHash` is unchanged by this move. A project can delete `migrations/snapshots/` entirely and still `migrate` an app-space chain end-to-end; `snapshots/` is authoring and planning surface, not an apply input. Only authoring commands (`migration plan`, `migration new`) and typed-import resolution (`tsc`, the emitted `migration.ts`) need the store present.

## `snapshots` is a reserved space name

Every directory under `migrations/` is either a materialized space of migration packages or the shared store; a space named `snapshots` would be indistinguishable from the store itself, so `snapshots` is a reserved top-level name under `migrations/` and cannot be used as a space id.

## Contract source stays out of the store

The store holds only the emitted `contract.json` / `contract.d.ts` pair, never the PSL or TypeScript source a contract was authored from. The intermediate-contract workflow (ADR 197) already has users hand-copy their own schema authoring surface into a migration directory when they need one typed against an intermediate state, and TypeScript authoring mode has no single canonical source file to snapshot in the first place. A source slot in the store is additive and can be added later without breaking the shape decided here.

## The `snapshotsImportPath` threading

Every planner that can render a `migration.ts` file takes a required `snapshotsImportPath: string` option — the POSIX-relative path from the migration package directory to `migrations/snapshots` (`../../snapshots` for app-space and consumer-project extension-space packages; `../snapshots` for packages inside an extension's own source repo, where migration packages sit one level shallower). The field is required, not optional, so a caller that forgets to compute it gets a compile error rather than a renderer that silently emits a malformed import specifier.

One planner caller never renders a `migration.ts` at all: the `db init` / `db update` diff-reconciliation path builds a plan purely to apply it, with no authoring surface and so no migration package directory to compute a real import path from. That caller passes `snapshotsImportPath: ''`, which is safe precisely because the plan it produces is applied, never rendered — the field exists only to satisfy the planner's options type. A discriminated options shape that separated rendering plans from reconciliation plans, so the reconciliation path couldn't even be asked for an import path, would express this more cleanly; it is deferred rather than adopted here.

## Snapshot concept boundary, and the path to one store

This store is a distinct concept from the ref-paired snapshot [ADR 218](ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md) introduced: `refs/<name>.contract.json` / `.contract.d.ts` are mutable working state paired to a live ref (`db`, `production`, …), rewritten whenever the ref advances. The content-addressed store this ADR describes held migration-chain history, written once per distinct contract; it now holds, for each storage, the contract whose questions were last answered there, as above. Both are called "snapshot" today — a boundary worth naming precisely because it is not meant to be permanent.

The two have folded into one, in this same release (TML-3072): `refs/<name>.json` is now a pure `{ hash, invariants }` pointer, and a ref's contract resolves through this same store instead of through paired sibling files. Every ref-advance path already resolved the contract bytes it would pair with the ref, so writing them into the store instead changed no call site's inputs — only where the bytes land. `migrations/` now holds exactly one snapshot concept: the content-addressed store, with every consumer — a migration bookend, a ref, an extension head — reaching it by hash.

## Alternatives considered

### Per-migration link files

Instead of moving contract bytes into a shared store, each migration package could keep a small file naming a shared external location by hash, leaving the contract copies where they were. Rejected: `migration.json`'s `from` / `to` fields already are that link — they are the storage hash, and the store above resolves directly from a hash to a directory. A link file would duplicate information the manifest already carries.

### Full-content-hash keying

The store could key snapshots by a hash over the full canonicalized contract, rather than reusing `storage.storageHash`. Rejected: the storage hash is already the hash `migration.json` records and every reader already has in hand; keying by a second, different hash would mean readers compute or store an extra hash just to find their own bookend contract, for no additional safety — the accepted conflation trade-off above follows from what `storage.storageHash` excludes, not from which hash a lookup happens to use.

### Gzip-compressed store entries

Store entries could be written as `contract.json.gz`, with readers tolerating either compressed or plain bytes. Rejected: TypeScript cannot resolve a gzipped `.d.ts` import, and the emitted `migration.ts`'s ESM JSON import (`import contract from '…/contract.json' with { type: 'json' }`) cannot decompress at import time. Reader-side tolerance only ever helps a tool that reads store files directly — every committed `migration.ts` still requires plain JSON, so there is no size-reduction outcome gzip support would unlock without breaking the emitted import.

### Formatted store declarations

The store could keep the `.d.ts` pretty-printed, as `contract emit` writes it. Rejected: no command reads it, and each snapshot costs hundreds of lines in a pull request. The accepted cost is that "go to definition" from a `migration.ts` lands in a one-line file.

### No declarations in the store

The store could hold only `contract.json`. Rejected: a migration types its query builders with the `Start` and `End` contract types it imports from its snapshots (ADR 232), and those types come from the store's `.d.ts`.

## References

- [ADR 197 — Migration packages snapshot their own contract](ADR%20197%20-%20Migration%20packages%20snapshot%20their%20own%20contract.md) (amended — a migration directory no longer carries its own contract copies; the property is now "the migrations *tree* is self-contained," not "the migration package is self-contained")
- [ADR 199 — Storage-only migration identity](ADR%20199%20-%20Storage-only%20migration%20identity.md) (the safety argument this store relies on)
- [ADR 218 — Refs with paired contract snapshots and universal graph-node invariant](ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md) (the ref-paired snapshot vocabulary this ADR's boundary section distinguishes from)
- [ADR 232 — A migration is authored against its start and end contract snapshots](ADR%20232%20-%20A%20migration%20is%20authored%20against%20its%20start%20and%20end%20contract%20snapshots.md) (amended — its file-layout claims describe the pre-store sibling-copy shape)
- [Migration System subsystem doc](../subsystems/7.%20Migration%20System.md)
- Store implementation: `packages/1-framework/1-core/framework-components/src/control/contract-snapshot-layout.ts`, `packages/1-framework/3-tooling/migration/src/contract-snapshot-store.ts`
- Postgres content-addressed contract table: `packages/3-targets/postgres/1-target/src/contract-free/control-bootstrap.ts`
