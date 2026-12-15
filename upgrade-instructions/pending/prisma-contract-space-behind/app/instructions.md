---
changes:
  - id: prisma-contract-space-behind
    summary: |
      The error code `CONTRACT.PRISMA_SPACE_BEHIND` is renamed `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and its `meta` no longer has `situation`: it has only `spaceId`. Code and agent guidance that match on the old code, or on `meta.situation` (`releaseCandidateSchema`, `missingRow`, `olderContract`), match on the new code alone. `errorPrismaSpaceBehind` from `@prisma/orm-framework/errors` is renamed `errorPrismaContractSpaceBehind` and no longer takes `situation`.
    detection:
      glob: "**/*"
      matches:
        - '(?<![\w$])(?:PRISMA_SPACE_BEHIND|errorPrismaSpaceBehind|releaseCandidateSchema)(?![\w$])'
  - id: prisma-contract-space-behind-deploy-sign
    summary: |
      The upgrade to `8.0.0-rc.26` told projects to guard a `prisma db sign --no-advance-ref` line in their deploy script with `case "$verify" in *'"situation":"releaseCandidateSchema"'*)`. `db verify --json` no longer prints `situation`, so that case never matches and the deploy stops signing a database a release candidate signed. Match the new code instead, or remove the guard and its `db sign` line once every database the deploy reaches is signed by Prisma 8.
    detection:
      glob: "**/*"
      matches:
        - '"situation":"releaseCandidateSchema"'
  - id: prisma-contract-space-names
    summary: |
      Names that said "Prisma space" now say "Prisma contract space". From `@prisma/orm-framework`: `PRISMA_SPACE_ID` is `PRISMA_CONTRACT_SPACE_ID` (still `'_prisma'`) and `isPrismaSpace` is `isPrismaContractSpace`. From `@prisma/orm-toolchain`'s control client: `bringPrismaSpaceUpToDate` is `bringPrismaContractSpaceUpToDate`, `PrismaSpaceListener` is `PrismaContractSpaceListener`, `onPrismaSpaceApplied` is `onPrismaContractSpaceApplied`, and `ExecuteDbVerifyOptions.prismaSpace` is `prismaContractSpace`. On MongoDB, `ContractSignatureOperations` from `@prisma/orm-family-mongo` is `PrismaCollectionOperations`, `MongoRunnerDependencies.signatureOps` is `prismaCollectionOps`, and `MongoMigrationPlanner.plan` requires `spaceId`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])(?:PRISMA_SPACE_ID|isPrismaSpace|bringPrismaSpaceUpToDate|PrismaSpaceListener|onPrismaSpaceApplied|ContractSignatureOperations|signatureOps)(?![\w$])'
        - '(?<![\w$])prismaSpace\s*:'
        - 'MongoMigrationPlanner'
---

# The error for a Prisma contract space that is behind has a new code

## `prisma-contract-space-behind`

Search the project, outside `node_modules` and build output, for `PRISMA_SPACE_BEHIND`, `errorPrismaSpaceBehind` and `releaseCandidateSchema`. Look also at code near each match for `missingRow` and `olderContract`. In each match:

- Replace the code `CONTRACT.PRISMA_SPACE_BEHIND` with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`.
- Where code or guidance reads `meta.situation`, stop reading it and match the code alone. Keep what the branch did: the action it ran (for example `prisma db sign`, `prisma db migrate` or `prisma db update`) still runs, now whenever the code is `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. Do not delete that action. If the code handled the situations differently, handle every one the way it handled `releaseCandidateSchema`. The error's `meta` now has only `spaceId`. Do not match on the error's `why` in its place: it says what was found, in words that may change. A deploy script's guard of `prisma db sign` is the change `prisma-contract-space-behind-deploy-sign` below.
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

## `prisma-contract-space-behind-deploy-sign`

Find the deploy script, or CI step, that runs `prisma db verify --signature-only --json` and then `prisma db sign --no-advance-ref` (sometimes with `--force`) when the output contains `"situation":"releaseCandidateSchema"`. The upgrade to `8.0.0-rc.26` added it, to sign a database a release candidate signed before `prisma db migrate` runs.

First ask the user whether every database this deploy reaches (every environment, and every database it creates) has already been deployed with Prisma `8.0.0-rc.26` or later. If it has, each is signed by Prisma 8, the guard no longer has anything to sign, and it matches nothing after this upgrade: remove the `verify=` line, the `case` block and its `db sign` line, and leave `prisma db migrate`.

Otherwise, change only the pattern the `case` matches, and keep the `db sign` line exactly as it is, flags included:

```sh
# Before
verify=$(prisma db verify --signature-only --json || true)
case "$verify" in
  *'"situation":"releaseCandidateSchema"'*) prisma db sign --no-advance-ref ;;
esac
prisma db migrate

# After
verify=$(prisma db verify --signature-only --json || true)
case "$verify" in
  *'"code":"CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND"'*) prisma db sign --no-advance-ref ;;
esac
prisma db migrate
```

Matching the code alone is now safe. `db verify` reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` in two cases. In the first, a release candidate set up the database, and it is the case the guard exists for, on every database Prisma supports. In the second, the database has Prisma 8's own tables but its row of the `_prisma` space is missing or older. `db verify` reports that case only when the application's and every extension's signature already match the project's contracts, since any of their findings is reported in its place, so `db sign` there writes no new signature and only brings the Prisma contract space up to date, which `db migrate` does next anyway. A database that a pending migration has not reached is reported with another code, so the guard leaves it to `db migrate`.

The same `8.0.0-rc.26` upgrade gave MySQL, MariaDB and MongoDB projects a guard that matches the old storage hash instead. On those databases this release also reports a database a release candidate signed as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, so add the line above to that `case` block as a second pattern, keeping the hash pattern, unless the user confirms every database is already signed by Prisma 8, in which case remove the block as above.

## `prisma-contract-space-names`

Rename each name below where the project imports or uses it, outside `node_modules` and build output. Each is the same declaration under its new name; nothing else about it changes.

| Before | After | From |
| --- | --- | --- |
| `PRISMA_SPACE_ID` | `PRISMA_CONTRACT_SPACE_ID` | `@prisma/orm-framework/components`, `@prisma/orm-framework/components/control` |
| `isPrismaSpace` | `isPrismaContractSpace` | the same paths |
| `bringPrismaSpaceUpToDate()` | `bringPrismaContractSpaceUpToDate()` | the control client of `@prisma/orm-toolchain/cli/control-api` and of each database package's `/control` path, such as `@prisma/orm-mongo/control` |
| `PrismaSpaceListener` | `PrismaContractSpaceListener` | `@prisma/orm-toolchain/cli/control-api` |
| `onPrismaSpaceApplied` | `onPrismaContractSpaceApplied` | an option of `dbInit`, `dbUpdate`, `dbSign` and `migrate` |
| `prismaSpace` (option of `executeDbVerify`) | `prismaContractSpace` | `@prisma/orm-toolchain/cli/control-api` |
| `ContractSignatureOperations` | `PrismaCollectionOperations` | `@prisma/orm-family-mongo/family`, `@prisma/orm-family-mongo/family/control-adapter` |
| `signatureOps` (property of `MongoRunnerDependencies`) | `prismaCollectionOps` | the same paths |

`'_prisma'`, the space's id, does not change. Code that calls `MongoMigrationPlanner`'s `plan` must pass `spaceId`, the contract space the plan is for: `'app'` for the application's, which is what it planned for when `spaceId` was left out.

