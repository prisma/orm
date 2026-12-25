# Prisma 8 — Database views

> **You declare the view and write its SQL. Prisma checks it and reads it.**

A model can be read from a database view, plain or materialized. The contract holds the view's columns, not its SQL. Prisma checks that the database has the view with those columns, and never creates, changes, drops, refreshes or writes to it. Every statement about the view is one that you or the user write.

## When to Use

- The user wants a model over a view or a materialized view, or computed values such as totals per customer.
- `migration plan` left a `placeholder('the SQL of view …')`, or `db init`, `db update` or `db migrate` names a view.
- The user wants to change a view's SQL or columns, or remove it.

## What works where

- **PostgreSQL only.** SQLite, MySQL and MariaDB refuse a contract with a view.
- **In a Prisma schema with `@@view`, in a TypeScript contract with `.sql({ view: '…' })`.** Both store the same contract. Use the language the project has.
- **A `view` block belongs to Prisma 7.** If `contract` in `prisma.config.ts` is `prisma7Schema(...)`, leave the block as it is and follow *Use the views of a Prisma 7 schema* below. In a Prisma 8 schema there is no such block: write `model`, add `@@view`, remove `@default` and `@updatedAt`, and keep `@unique` and `@@map`. Prisma 7 couldn't state the indexes of a materialized view, so look them up in the database and put them into the migration's SQL.
- **An extension may have a `@@view` of its own.** Then `@@view` means the extension's, and only a TypeScript contract can declare a database view. `contract print` refuses to write that one as a Prisma schema. Don't move the project to TypeScript without asking; raw SQL can read the view meanwhile (`references/queries-postgres.md`).
- `contract infer` and `db schema` don't show views. Read the columns from the database, for example with `\d+ customer_totals`, or `select attname, format_type(atttypid, atttypmod) from pg_attribute where attrelid = 'customer_totals'::regclass and attnum > 0`.

## Workflow — Declare a view

In a Prisma schema, `@@view` makes a model one that is read from a view, and `@@map` names the view:

```prisma
model CustomerTotals {
  customerId Int       @unique @map("customer_id")
  orders     BigInt
  spent      Decimal?
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
  @@view
}

model Customer {
  id     Int             @id
  totals CustomerTotals?
}
```

In TypeScript, `view` stands in `.sql()` where `table` stands for a table:

```typescript
const CustomerTotals = model('CustomerTotals', {
  fields: {
    customerId: field.column(type.Int()).unique().column('customer_id'),
    orders: field.column(type.BigInt()),
    spent: field.column(type.Decimal()).optional(),
  },
  relations: {
    customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
  },
}).sql({ view: 'customer_totals' });
```

Then `pnpm prisma contract emit`.

- **Types have to match what the view returns.** `count(*)` is a `bigint`: declare `BigInt`, or cast in the SQL (`count(*)::int`) and declare `Int`. `sum()` of a `numeric` is a `numeric` without precision: declare a bare `Decimal`. A bare `DateTime` is a `timestamptz(3)`: for a column without a precision, such as `date_trunc(…)` or `max(…)` over a `timestamptz`, declare `DateTime(precision: 6)`. `db verify` names the type the view returns.
- **Nullability and uniqueness are not checked.** The database doesn't record them for a view. A wrong statement gives wrong results without an error, so derive them from the SQL: `sum` and `max` over a nullable column, and outer joins, can give null; `GROUP BY customer_id` makes `customer_id` unique. When unsure, make the field optional and state no unique key.
- **Refused on a view:** a primary key (state a unique key: `@unique`, `@@unique([…])` or `.unique()`), defaults and generated values (`@default`, `.onCreate()`), also from types that carry them such as `temporal.UpdatedAt`, a name for a unique key, indexes, checks, foreign keys (`onDelete`, `.sql({ fk })`), `@@discriminator`, `@@base`, `@@rls`, row policies, and any control policy but `external` (the default) and `observed`. The error says what to write instead.
- `@@control(observed)`, or `control: 'observed'` in `.sql()`, is for a view that someone else owns and may change: a difference is only a warning, and migrations leave no step for it.

**Relations.** There is no foreign key, so make a relation to one row optional unless the row is always there: `Customer?`, or `optional: true` on `rel.belongsTo`. A view can't be the junction of a many-to-many relation.

In a Prisma schema, write relations as between tables, without `onDelete`, `onUpdate`, `map` and `index`. `references` can name any fields of a view, several too. For a many-to-many relation, the junction is a table with an `@relation` to each side, and an `@@id` of exactly the fields of both. Make its relation to the view optional, because the view can lose the row; the list then leaves that row out. When the model has another relation to that view already, name this one, or `contract emit` refuses the two lists, which would hold the same rows: the same `@relation("Favourites")` on the list, and `@relation("Favourites", fields: …)` on the junction's relation to the model that has the list. `contract.json` shows `"cardinality": "N:M"` when it is right.

In TypeScript, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` on a view join on its unique key when it has exactly one, on one field. Otherwise, and when `by` refers to another field of the view than that key, name the fields, because `by` alone would join it with the key and give wrong rows: `rel.hasMany(Order, { by: ['year', 'region'], localFields: ['year', 'region'] })`. A table that a view refers to by another field than its primary key needs it too: `rel.hasOne(CustomerTotals, { by: 'customerEmail', localFields: 'email' })`. For `rel.hasOne` the field in `by` has to be `.unique()`. In `rel.manyToMany`, `targetFields` names the fields of the target.

When both models have a relation to the other, declare the models first and add one side where you return them, so that each relation can use the model itself instead of its name:

```typescript
return {
  models: {
    Customer: Customer.relations({
      totals: rel.hasOne(CustomerTotals, { by: 'customerId' }),
    }).sql({ table: 'customer' }),
    CustomerTotals,
  },
};
```

## Workflow — Use the views of a Prisma 7 schema

For a project whose `contract` is `prisma7Schema(...)`. Prisma 7 owns the migrations, so the view's SQL stays in a Prisma 7 migration, and none of the migration steps below apply until the project leaves Prisma 7.

1. `pnpm prisma contract emit`, then `pnpm prisma db sign`, now and after each Prisma 7 migration.
2. When `db sign` says that a column has another type, it names the field type for the Prisma 7 schema: `BigInt` for `count(*)`, `DateTime @db.Date`, `String @db.VarChar(255)`. Editing the field also changes what the Prisma 7 client returns. If its code must not change, cast in the view's SQL instead (`count(*)::int`), in a Prisma 7 migration. Ask the user which one when Prisma 7 code reads the field.
3. Read the view as below. A bare `Decimal` or `DateTime` in a view matches any precision. Fields with `@ignore` or `Unsupported(...)` and views with `@@ignore` aren't in the contract.

If the view stands in the schema as a `model`, which was the only way to get past 8.0, change it to `view` and `@id` to `@unique`.

To leave Prisma 7: `pnpm prisma contract print --output prisma/contract.prisma` writes the views with `@@view`. Then follow *Create the view* for the step in the first migration, so that an empty database can be built.

## Workflow — Create the view

The concept: `migration plan` leaves one step for each new view that isn't `observed`, after the table changes. Its comment holds the statement to complete with your `SELECT`. Fill in the `placeholder(...)` as a string and remove `placeholder` from the import when nothing else uses it:

```typescript
sql: `CREATE OR REPLACE VIEW "public"."customer_totals" AS
  SELECT customer_id, count(*) AS orders, sum(price) AS spent
  FROM "public"."order" GROUP BY customer_id`,
```

For a materialized view use `CREATE MATERIALIZED VIEW IF NOT EXISTS`, and put its indexes in the same string after a semicolon, as `CREATE INDEX IF NOT EXISTS <name>`. Then self-emit (`node <package dir>/migration.ts`) and run `db migrate`, which creates tables and view in one transaction and rolls back when the view doesn't match.

- The view exists already and the project uses no migrations: create nothing, run `db sign`.
- `db init` and `db update` refuse while an `external` view is missing or different, before they change anything, and name the way forward. Follow the refusal. `db init` alone can't build an empty database for a contract with a view; migrations can.

## Workflow — Change the view

**A column is added, removed, renamed or gets another type:** change the declaration, emit, `migration plan`. For an `observed` view the plan has no step: whoever owns the view changes its SQL, so tell the user. For an `external` view the step's comment gives `DROP VIEW …; CREATE VIEW …` in one string. Dropping also drops grants and a materialized view's indexes, which nothing checks: create them again in the same step. Delete the step only if the SQL in the earlier migrations already gives these columns, because a new database is built from them.

**Only its SQL changes:** the contract doesn't change, so nothing is planned. Start from the SQL the database has now (`select pg_get_viewdef('customer_totals'::regclass, true)`): a rename since then has changed it, and the last migration has not. Then:

- **With another contract change to ship:** put a `rawSql` step (below) into that migration. Every `db migrate` runs it, so prefer this when there is a choice.
- **Alone:** write a migration that starts and ends at the same contract. A plain `db migrate` skips it and reports "Already up to date". It runs only with `--to <ref>`, when the ref requires the migration's id.

For the second way:

1. `pnpm prisma migration new --name <slug> --from <directory name of the newest migration>`
2. In `operations`, a data transform with an id that no database records yet. Without the transform, `db migrate` refuses the migration:

   ```typescript
   this.dataTransform(this.endContract, 'paid-orders-only', {
     invariantId: 'paid-orders-only',
     run: () => db.raw.sql`CREATE OR REPLACE VIEW …`.affectedCount().build(),
   }),
   ```

   Above the class: `import postgres from '@prisma/orm-postgres/runtime'`, `import { contractFromJson } from '@prisma/orm-postgres/static'`, and `const db = postgres({ contract: contractFromJson<End>(endContract) })`. For a materialized view give `run` a list with one function for each statement: drop, create, indexes. This is DDL, so the rule against raw SQL in a transform, which is about rows (`references/migrations.md` § *Data changes go in a data transform*), doesn't apply. This is also the exception to always writing a `check`: no query can tell whether the view has the new SQL.
3. Self-emit, then `pnpm prisma migration ref invariant add <ref> paid-orders-only` for the ref the deploy goes to, and `db migrate --to <ref>`. Use the ref the deploy already uses, not a new one. Before you add the id, move it to the newest contract with `pnpm prisma migration ref set <ref> <directory name of the newest migration>`, which also makes the ref if the project has none: at an older contract it can't be reached with the id. Moving it also releases every migration up to the newest one to that deploy, so if the ref is behind, ask the user first. Do this for each ref that deploys use, such as staging and production: a database whose ref lacks the id keeps the old SQL, and the deploy reports no problem. Commit the ref file with the migration.

Tell the user what this means for every database, because no command does. `migration status` without `--to`, and `db verify`, call a database with the old SQL up to date:

| Database | What to run |
| --- | --- |
| The one the deploy goes to | `db migrate --to <ref>`, as before |
| A developer's, and any other that exists | `db migrate --to <ref>` once, before the next migration that changes the contract. Afterwards a plain `db migrate` does too |
| A new one, as tests and CI build it | Always `db migrate --to <ref>`. A plain one builds it with the old SQL |
| One that a plain `db migrate` took on to a later contract without it | It fails with `MIGRATION.NO_INVARIANT_PATH`. Build a test database again; for another, the error says how to write the change as one more migration |

After each later migration, move the ref with `migration ref set`, which keeps its ids (`references/migration-model.md`).

**A table under the view changes:** PostgreSQL refuses to drop or retype a column a view reads, and the error names the views. Add a `rawSql` step before the change that drops the view, and one after it that creates it again. Renaming a column or a table needs neither: the view follows.

**A `rawSql` step of your own,** in the list that `operations` returns. Import `rawSql` from `@prisma/orm-postgres/migration` if the file doesn't yet:

```typescript
rawSql({
  id: 'drop-customer-totals',
  label: 'Drop view "customer_totals"',
  operationClass: 'widening',
  target: { id: 'postgres' },
  precheck: [],
  execute: [
    { description: 'Drop the view', sql: 'DROP VIEW IF EXISTS "public"."customer_totals"' },
  ],
  postcheck: [],
}),
```

Leave the class of a step that `migration plan` wrote as it is. In your own, `widening` is right for one that changes or drops a view, whose rows can always be computed again. One that only creates a view can be `additive`. Leave `postcheck` empty, against the general rule for `rawSql` steps in `references/migrations.md`: a step whose postchecks already hold is skipped, and a check that the view exists would skip its replacement.

## Workflow — Remove the view

Take the model out of the contract. The view stays in the database, and unless it is `observed` the plan says so; when the user wants it gone, add a `rawSql` step with `DROP VIEW`, or `DROP MATERIALIZED VIEW` for a materialized one.

## Workflow — Read the view

Reading is as on a table, includes and filters through relations too. Methods that write don't compile and fail with `ORM.OPERATION_UNSUPPORTED` (`reason: 'view'`). Write to the tables the view reads. A materialized view holds old rows until someone refreshes it: `` db.execute(db.raw.sql`REFRESH MATERIALIZED VIEW "public"."customer_totals"`.affectedCount().build()) ``.

## Common Pitfalls

1. **Declaring the view as a table that Prisma doesn't manage,** with `@@control(external)` or `@@control(observed)` and no `@@view`. That was the way on 8.0. With `external`, `db verify` finds no such table and reports it as missing. To move, add `@@view`, or change `table` to `view` in `.sql()`, replace the primary key with a unique key, remove what describes a foreign key, and plan a migration. It drops nothing. Unless the view is `observed`, it has a step for the view's SQL: where the view exists, `CREATE OR REPLACE VIEW` gives a plain one this SQL, and `IF NOT EXISTS` leaves a materialized one as it is.
2. **Deploying the contract before every application is upgraded.** 8.0 can't read a contract with a view, and says that a newer release wrote it.
3. **`CREATE OR REPLACE VIEW` for changed columns.** PostgreSQL can only add columns at the end that way. Drop and create.

## Checklist

- [ ] With `prisma7Schema(...)`, the `view` blocks are still there and the SQL is in Prisma 7's migrations; the points about migrations don't apply.
- [ ] Each field's type is the type the view returns, and `db verify` passes.
- [ ] Every unique key and every required field follows from the view's SQL.
- [ ] The migrations hold the view's SQL, so that an empty database can be built from them.
- [ ] After a change of only the SQL: `pg_get_viewdef` shows the new SQL in the database, the ref the deploy uses requires the id, and the user knows which databases need `--to <ref>`. `db verify` doesn't compare a view's SQL.
- [ ] A step that drops a view also creates again its grants and, for a materialized view, its indexes.
