---
changes:
  - id: sql-target-loads-contract-with-storage-checks
    summary: |
      A SQL target's `contractFromJson` and its client validation should read a contract with `deserializeContractAndCheckStorage` of its `SqlContractSerializerBase` subclass, not `deserializeContract`. The new method also refuses a field whose type is not its column's and the polymorphic storage the runtime cannot honour, as a contract source does when it builds a contract. `deserializeContract` checks only the structure, which is what reading a stored migration snapshot needs.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?:\w*ContractSerializer\b|@prisma/orm-family-sql))[\s\S]*\.deserializeContract\s*(?:<[^>]*>)?\s*\('
---

## `sql-target-loads-contract-with-storage-checks`

This applies to a SQL target built on `@prisma/orm-family-sql`, whose contract serializer extends `SqlContractSerializerBase`.

Find where the target reads a contract an application is about to run: its `contractFromJson`, and the function its clients call to validate the contract they are given (in this repository's targets, `validatePostgresContract`, `validateSqliteContract` and the MySQL `validateContract`). In each, replace `serializer.deserializeContract<T>(json)` with `serializer.deserializeContractAndCheckStorage<T>(json)`. Leave other calls to `deserializeContract` as they are: a contract read only to record or compare it, such as a migration snapshot, keeps the structure check alone, because it records a contract that was valid when it was written.

Run the target's tests. A test contract that a contract source did not build may now be refused, for example one whose field has a codec its column does not have; correct the test contract.
