---
changes:
  - id: sql-target-loads-contract-with-storage-checks
    summary: |
      A SQL target's `contractFromJson` and its client validation should read a contract with `deserializeContractAndCheckStorage` of its `SqlContractSerializerBase` subclass, not `deserializeContract`. The new method also refuses a field whose type is not its column's and the polymorphic storage the runtime cannot honour, as a contract source does when it builds a contract. `deserializeContract` checks only the structure, which is what reading a stored migration snapshot needs.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bdeserializeContract\b'
  - id: own-table-variant-definitions-join-their-base
    summary: |
      `buildSqlContractFromDefinition` refuses a definition whose variant (a model with `base`) has a table of its own that is not joined to its base's table: the variant's model must declare the base's primary key columns as its primary key, and a foreign key on them to the base's key. Otherwise it throws `CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bbuildSqlContractFromDefinition\b'
---

## `sql-target-loads-contract-with-storage-checks`

This applies to a SQL target built on `@prisma/orm-family-sql`, whose contract serializer extends `SqlContractSerializerBase`.

Find where the target reads a contract an application is about to run: its `contractFromJson`, and the function its clients call to validate the contract they are given (in this repository's targets, `validatePostgresContract`, `validateSqliteContract` and the MySQL `validateContract`). In each, replace `serializer.deserializeContract<T>(json)` with `serializer.deserializeContractAndCheckStorage<T>(json)`. Leave other calls to `deserializeContract` as they are: a contract read only to record or compare it, such as a migration snapshot, keeps the structure check alone, because it records a contract that was valid when it was written.

Run the target's tests. A test contract that a contract source did not build may now be refused, for example one whose field has a codec its column does not have; correct the test contract.

## `own-table-variant-definitions-join-their-base`

This applies to a contract source that builds a definition by hand and gives it a model with `base`. Definitions the PSL source builds need no change.

Look at each model with `base` and without `sharesBaseTable`. For each column of the base model's `id`, give the variant's `fields` a field with the same name, column and type as the base's key field. Then set the variant's `id` to those columns, and add a foreign key to its `foreignKeys`, for example for a base `Task` in table `tasks` with the key `id`:

```ts
id: { columns: ['id'] },
foreignKeys: [
  {
    columns: ['id'],
    references: { model: 'Task', table: 'tasks', columns: ['id'] },
    constraint: true,
    onDelete: 'cascade',
  },
],
```

The key field stays in the variant's table and is left out of its domain model, since the variant inherits it. An existing database gets the missing key and foreign key from the next migration, which fails while the variant's table holds rows without a matching row in the base's table.
