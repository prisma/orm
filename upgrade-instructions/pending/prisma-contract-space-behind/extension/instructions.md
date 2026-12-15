---
changes:
  - id: prisma-contract-space-behind
    summary: |
      The error code `CONTRACT.PRISMA_SPACE_BEHIND` is renamed `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and its `meta` no longer has `situation`: it has only `spaceId`. Extensions and agent guidance that match on the old code, or on `meta.situation` (`releaseCandidateSchema`, `missingRow`, `olderContract`), match on the new code alone. `errorPrismaSpaceBehind` from `@prisma/orm-framework/errors` is renamed `errorPrismaContractSpaceBehind` and no longer takes `situation`.
    detection:
      glob: "**/*"
      matches:
        - '(?<![\w$])(?:PRISMA_SPACE_BEHIND|errorPrismaSpaceBehind|releaseCandidateSchema)(?![\w$])'
  - id: prisma-contract-space-names
    summary: |
      Names that said "Prisma space" now say "Prisma contract space". From `@prisma/orm-framework`: `PRISMA_SPACE_ID` is `PRISMA_CONTRACT_SPACE_ID` (still `'_prisma'`) and `isPrismaSpace` is `isPrismaContractSpace`. From `@prisma/orm-toolchain`'s control client: `bringPrismaSpaceUpToDate` is `bringPrismaContractSpaceUpToDate`, `PrismaSpaceListener` is `PrismaContractSpaceListener`, `onPrismaSpaceApplied` is `onPrismaContractSpaceApplied`, and `ExecuteDbVerifyOptions.prismaSpace` is `prismaContractSpace`. On MongoDB, `ContractSignatureOperations` from `@prisma/orm-family-mongo` is `PrismaCollectionOperations`, `MongoRunnerDependencies.signatureOps` is `prismaCollectionOps`, `MongoMigrationPlanner.plan` has a new required option, `spaceId`, and from `@prisma/orm-family-sql`, `errorPrismaTablesFromEarlierRelease` is `errorPrismaTablesAtEarlierContract` and the signature read's kind `'earlier-release'` is `'earlier-contract'`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])(?:PRISMA_SPACE_ID|isPrismaSpace|bringPrismaSpaceUpToDate|PrismaSpaceListener|onPrismaSpaceApplied|ContractSignatureOperations|signatureOps)(?![\w$])'
        - '(?<![\w$])prismaSpace\s*:'
        - 'MongoMigrationPlanner'
        - '(?<![\w$])errorPrismaTablesFromEarlierRelease(?![\w$])'
        - 'earlier-release'
---

# The error for a Prisma contract space that is behind has a new code

## `prisma-contract-space-behind`

Search the project, outside `node_modules` and build output, for `PRISMA_SPACE_BEHIND`, `errorPrismaSpaceBehind` and `releaseCandidateSchema`. Look also at code near each match for `missingRow` and `olderContract`. In each match:

- Replace the code `CONTRACT.PRISMA_SPACE_BEHIND` with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`.
- Where code or guidance reads `meta.situation`, stop reading it and match the code alone. Keep what the branch did, such as running the command that brings the Prisma contract space up to date: do not delete the action, run it whenever the code is `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. The one exception is a branch that signs the database: stop and ask the user, since signing over a database with pending migrations hides them. The error's `meta` now has only `spaceId`. Do not match on the error's `why` in its place: it says what was found, in words that may change.
- Where code imports `errorPrismaSpaceBehind` from `@prisma/orm-framework/errors` or `@prisma/orm-framework/errors/control`, import `errorPrismaContractSpaceBehind` instead, and pass `meta: { spaceId }` without `situation`.

For example:

```ts
// Before
if (error.code === 'CONTRACT.PRISMA_SPACE_BEHIND' && error.meta?.situation === 'releaseCandidateSchema') {
  await bringUpToDate();
}

// After
if (error.code === 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND') {
  await bringUpToDate();
}
```

## `prisma-contract-space-names`

Rename each name below where the project imports or uses it, outside `node_modules` and build output. Each is the same declaration under its new name; nothing else about it changes.

| Before | After | From |
| --- | --- | --- |
| `PRISMA_SPACE_ID` | `PRISMA_CONTRACT_SPACE_ID` | `@prisma/orm-framework/components`, `@prisma/orm-framework/components/control` |
| `isPrismaSpace` | `isPrismaContractSpace` | the same paths |
| `bringPrismaSpaceUpToDate()` | `bringPrismaContractSpaceUpToDate()` | the control client of `@prisma/orm-toolchain/cli/control-api` and of each database package's `/control` path, such as `@prisma/orm-mongo/control` |
| `PrismaSpaceListener` | `PrismaContractSpaceListener` | not exported; the type of the listener option that `DbInitOptions`, `DbUpdateOptions` and `DbSignOptions` of `@prisma/orm-toolchain/cli/control-api` extend |
| `onPrismaSpaceApplied` | `onPrismaContractSpaceApplied` | an option of `dbInit`, `dbUpdate`, `dbSign` and `migrate` |
| `prismaSpace` (option of `executeDbVerify`) | `prismaContractSpace` | `@prisma/orm-toolchain/cli/control-api` |
| `ContractSignatureOperations` | `PrismaCollectionOperations` | `@prisma/orm-family-mongo/family`, `@prisma/orm-family-mongo/family/control-adapter` |
| `signatureOps` (property of `MongoRunnerDependencies`) | `prismaCollectionOps` | the same paths |
| `errorPrismaTablesFromEarlierRelease` | `errorPrismaTablesAtEarlierContract` | `@prisma/orm-family-sql/family/control` |
| `'earlier-release'` (a `kind` of `ContractSignatureReadResult`) | `'earlier-contract'` | `@prisma/orm-family-sql/relational-core`, `/relational-core/ast` and `/runtime` |

`'_prisma'`, the space's id, does not change. Code that calls `MongoMigrationPlanner`'s `plan` must pass its new required option `spaceId`, the contract space the plan is for: `'app'` for the application's, which is what it planned for when `spaceId` was left out.

