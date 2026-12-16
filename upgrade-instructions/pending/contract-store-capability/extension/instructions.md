---
changes:
  - id: sql-ledger-write-takes-no-contract
    summary: |
      `SqlControlAdapter.writeLedgerEntry`, from `@prisma/orm-family-sql/family/control-adapter`, no longer receives `destinationContractJson`. A SQL target that stores each migration's contract in the database declares `contractStore` on its control adapter descriptor, with `storeContract` and `readContract`; the family stores the contract through it before the ledger row.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(writeLedgerEntry|destinationContractJson)\b'
  - id: extension-migrations-ship-end-contracts
    summary: |
      An extension's contract space can give each migration the contract it ends at, as `endContractJson`; `prisma contract emit` then writes it into the project, so a project that stores contracts in the database stores one for every migration of the extension. Without it, a project with `db.ledgerContracts: true` is refused on a path through the extension's earlier migrations.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\bcontractSpaceFromJson\b'
  - id: control-client-read-contract
    summary: |
      `ControlClient`, from `@prisma/orm-toolchain/cli/control-api`, has a new required method `readContract(storageHash)`, and `bringPrismaContractSpaceUpToDate` takes an optional `{ ledgerContracts }`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\bControlClient\b'
---

# Storing contracts in the database is a capability a target declares

## `sql-ledger-write-takes-no-contract`

Search extension code, outside `node_modules` and build output, for implementations of `writeLedgerEntry` on a SQL control adapter that read `destinationContractJson`. A migration runner that passes `destinationContractJson` to the family's `writeLedgerEntry` is right: keep it, and if your runner does not pass it, add it (set it to the edge's `destinationContractJson`); the family stores the contract only when the runner hands it over.

- If the implementation stores the contract (for example into a table of contracts keyed by storage hash), move that code out of `writeLedgerEntry` into a contract store on the adapter's descriptor, and remove `destinationContractJson` from the entry's parameter type. Without this, the target compiles but silently stops storing contracts.

  ```ts
  // before
  async writeLedgerEntry(driver, space, entry) {
    if (entry.destinationContractJson !== undefined) {
      await storeContract(driver, entry.to, entry.destinationContractJson);
    }
    await insertLedgerRow(driver, space, entry);
  }

  // after: the adapter
  async writeLedgerEntry(driver, space, entry) {
    await insertLedgerRow(driver, space, entry);
  }

  // after: the adapter descriptor; SqlControlAdapterDescriptor is from @prisma/orm-family-sql/family/control
  const descriptor: SqlControlAdapterDescriptor<'my-target'> = {
    // ...
    contractStore: {
      storeContract: ({ driver, storageHash, contractJson }) =>
        storeContract(driver, storageHash, contractJson),
      readContract: ({ driver, storageHash }) => readStoredContract(driver, storageHash),
    },
    create(stack) { /* ... */ },
  };
  ```

  `storeContract` keeps one copy per storage hash: storing a hash again changes nothing. `readContract` resolves the stored JSON, or `undefined` when nothing is stored under the hash.
- If the implementation ignores `destinationContractJson`, remove it from the entry's parameter type.
- A test that called `writeLedgerEntry` with `destinationContractJson` and expected the contract to be stored calls the descriptor's `contractStore.storeContract` instead.

## `extension-migrations-ship-end-contracts`

Search extension code for the contract space your control descriptor builds with `contractSpaceFromJson`, from `@prisma/orm-toolchain/migration-tools/spaces`. For each migration in its `migrations` list, add `endContractJson`: the JSON of the contract that migration ends at, which is the snapshot `migrations/snapshots/<to>/contract.json` in your package's source, where `<to>` is the migration's `to` hash. Import it as JSON beside the migration's `migration.json` and `ops.json`:

```ts
import installEndContract from '../../migrations/snapshots/<to>/contract.json' with { type: 'json' };

contractSpaceFromJson({
  // ...
  migrations: [
    { dirName: '20260601T0000_install', metadata: installMetadata, ops: installOps, endContractJson: installEndContract },
  ],
});
```

`contractSpaceFromJson` refuses an `endContractJson` whose `storage.storageHash` is not the migration's `to` hash. If your package does not ship its `migrations/snapshots/` folder's files, the import bundles them into your build.

## `control-client-read-contract`

Search extension code and tests for objects that implement `ControlClient` themselves, such as test doubles. Add `readContract`:

```ts
readContract: async () => ({ kind: 'unsupported' }),
```

It resolves `{ kind: 'unsupported' }` when the database cannot store contracts, `{ kind: 'missing' }` when it holds none under the hash, and `{ kind: 'found', contractJson }` otherwise. A double of `bringPrismaContractSpaceUpToDate` may accept the new optional `{ ledgerContracts }` argument.
