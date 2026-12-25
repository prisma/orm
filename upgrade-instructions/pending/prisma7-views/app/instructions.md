---
changes:
  - id: declare-a-view-that-is-read-as-a-table
    summary: |
      Optional. On 8.0 the way to read a database view was a model declared as a table, with the control policy `external` or `observed`, or in a Prisma 7 schema a `model` in place of the `view` block. The model still works as it did. Declare it as a view now: `db verify` then checks it, and migrations have a step for its SQL.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '@@control\((external|observed)\)'
        - 'control:\s*[''"](external|observed)[''"]'
        - 'prisma7Schema\('
---

## `declare-a-view-that-is-read-as-a-table`

Do this only for a model whose table is a view or a materialized view in the database, on PostgreSQL. A model over a table that something else manages keeps its policy. The database says which one it is: `select relkind from pg_class where oid = 'customer_totals'::regclass` gives `v` for a view and `m` for a materialized one.

Before you deploy, upgrade every application that reads the contract. Prisma 8.0 can't read a contract with a view.

**In a Prisma 8 schema,** add `@@view`. State a unique key in place of the primary key, and remove `onDelete`, `onUpdate`, `map` and `index` from relations to and from the model:

```prisma
// Before
model CustomerTotals {
  customerId Int      @id @map("customer_id")
  orders     BigInt
  customer   Customer @relation(fields: [customerId], references: [id], onDelete: NoAction)

  @@map("customer_totals")
  @@control(observed)
}

// After
model CustomerTotals {
  customerId Int       @unique @map("customer_id")
  orders     BigInt
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
  @@view
}
```

Keep `@@control(observed)` only if someone else owns the view and may change it. Then a difference stays a warning.

**In a TypeScript contract,** change `.sql({ table: 'customer_totals', control: 'observed' })` to `.sql({ view: 'customer_totals' })`, `.id()` to `.unique()`, and remove the foreign keys.

**In a Prisma 7 schema,** read with `prisma7Schema(...)`, change `model` back to `view` and `@id` to `@unique`. Prisma 7 plans nothing for the block.

Then run `prisma contract emit`:

- **Prisma 8 owns the migrations:** run `prisma migration plan`. It drops nothing. Unless the view is `observed`, the migration has a step in which you write the view's SQL. Complete the statement in its comment, run the file with `node`, and then `prisma db migrate`.
- **Prisma 7 owns them, or you use none:** run `prisma db sign`.

If a column has another type than the field, the command names the type to declare: `count(*)`, for example, is a `BigInt`.
