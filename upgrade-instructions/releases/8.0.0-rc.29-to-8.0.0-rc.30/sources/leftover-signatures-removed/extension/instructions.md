---
changes:
  - id: control-adapters-delete-signatures
    summary: |
      A command that writes contract signatures now removes, in the same write, the signature of each space the project no longer has. So `SqlControlAdapter` from `@prisma/orm-family-sql/family/control-adapter`, `MongoControlAdapter` and `PrismaCollectionOperations` from `@prisma/orm-family-mongo/family/control-adapter` each gain a required `deleteSignature`, and `SqlControlFamilyInstance` from `@prisma/orm-family-sql/family/control` gains a required `removeLeftoverSignatures`. `MigrationRunner.execute` and `ControlFamilyInstance.signSpaces` from `@prisma/orm-framework/components/control` take an optional `leftoverSignatures`; a runner reports an optional `removedSignatures` beside `perSpaceResults`, and `signSpaces` now returns `{ outcomes, removedSignatures }` in place of the array of outcomes.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(SqlControlAdapter|MongoControlAdapter|PrismaCollectionOperations|SqlControlFamilyInstance|signSpaces)\b'
---

# Control adapters delete the signatures of spaces a project no longer has

## `control-adapters-delete-signatures`

Search extension code and tests, outside `node_modules` and build output, for objects or classes that implement `SqlControlAdapter`, `MongoControlAdapter`, `PrismaCollectionOperations` or `SqlControlFamilyInstance`, test doubles included.

- A `SqlControlAdapter` adds `deleteSignature(driver, space, storageHash)`. It deletes the signature row of `space` only while its storage hash is `storageHash`, and returns `true` when it deleted the row, `false` when there was none or it held another hash. The caller runs it under the signature lock, in the transaction that writes signatures.
- A `MongoControlAdapter` adds `deleteSignature(driver, space, storageHash)` with the same meaning, as one delete filtered on the space and the hash. A `PrismaCollectionOperations` adds `deleteSignature(space, storageHash)`, bound to its driver the way its other methods are.
- A `SqlControlFamilyInstance` adds `removeLeftoverSignatures({ driver, signatures })`. It deletes each of `signatures` through its control adapter's `deleteSignature`, skips the Prisma contract space's (`isPrismaContractSpace` from `@prisma/orm-framework/components/control`), and returns those it deleted.

A test double that never removes a signature can return `false` from `deleteSignature` and `[]` from `removeLeftoverSignatures`:

```ts
deleteSignature: async () => false,
```

A family's `signSpaces` returns `{ outcomes, removedSignatures }`: the outcomes it returned before, and the leftover signatures it removed. One that removes none returns `removedSignatures: []`. Code that calls `signSpaces` reads the outcomes from `outcomes`:

```ts
// before
const outcomes = await family.signSpaces({ driver, spaces });

// after
const { outcomes } = await family.signSpaces({ driver, spaces });
```

A migration runner written against the last release compiles as it is; it removes no signature, which leaves the row for the next command that writes signatures with a runner that does. A runner or `signSpaces` whose writes commit before the removal, so that a removal that fails cannot undo them, may report the rows it left in the optional `signaturesNotRemoved`, each with a `reason`, rather than fail.
