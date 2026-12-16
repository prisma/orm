---
changes:
  - id: control-client-read-contract
    summary: |
      `ControlClient`, from `@prisma/orm-toolchain/cli/control-api`, has a new required method `readContract(storageHash)`, and `bringPrismaContractSpaceUpToDate` takes an optional `{ ledgerContracts }`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\bControlClient\b'
---

# The control client reads stored contracts

## `control-client-read-contract`

Search application code and tests, outside `node_modules` and build output, for objects that implement `ControlClient` themselves, such as test doubles. Add `readContract`:

```ts
readContract: async () => ({ kind: 'unsupported' }),
```

It resolves `{ kind: 'unsupported' }` when the database cannot store contracts, `{ kind: 'missing' }` when it holds none under the hash, and `{ kind: 'found', contractJson }` otherwise. A double of `bringPrismaContractSpaceUpToDate` may accept the new optional `{ ledgerContracts }` argument.

Code that only calls a `ControlClient` created by `createControlClient` needs no change.
