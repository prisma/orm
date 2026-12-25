# Prisma 8 — Database views

> **You declare the view and write its SQL. Prisma checks it and reads it.**

A model can be read from a database view, plain or materialized. The contract holds the view's columns, not its SQL. Prisma checks that the database has the view with those columns, and never creates, changes, drops, refreshes or writes to it. Every statement about the view is one that you or the user write.

## When to Use

- The user wants a model over a view or a materialized view, or computed values such as totals per customer.
- `migration plan` left a `placeholder('the SQL of view …')`, or on SQLite, MySQL and MariaDB `placeholder('the SQL that creates view …')`, or `db init`, `db update` or `db migrate` names a view.
- The user wants to change a view's SQL or columns, or remove it.

## What works where

- **PostgreSQL, SQLite, MySQL and MariaDB.** The statements below are PostgreSQL's. Before you write any for another database, read [On SQLite](#on-sqlite) or [On MySQL and MariaDB](#on-mysql-and-mariadb) too.
- **A TypeScript contract only.** A Prisma schema (`contract.prisma`) can't declare a view yet: there is no `@@view` attribute and no `view` block. Don't move a project to a TypeScript contract for this without asking. In a Prisma schema, read a view through a model with `@@map` and `@@control(observed)`, whose differences `db verify` only warns about, or with raw SQL (`references/queries-postgres.md`).
- `contract infer` and `db schema` don't show views. Read the columns from the database, for example with `\d+ customer_totals`, or `select attname, format_type(atttypid, atttypmod) from pg_attribute where attrelid = 'customer_totals'::regclass and attnum > 0`.

## Workflow — Declare a view

`view` stands in `.sql()` where `table` stands for a table:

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

- **Types have to match what the view returns.** `count(*)` is a `bigint`: declare `type.BigInt()`, or cast in the SQL (`count(*)::int`) and declare `type.Int()`. `sum()` of a `numeric` is a `numeric` without precision: declare a bare `type.Decimal()`. `db verify` names the type the view returns.
- **Nullability and uniqueness are not checked.** The database doesn't record them for a view. A wrong statement gives wrong results without an error, so derive them from the SQL: `sum` and `max` over a nullable column, and outer joins, can give null; `GROUP BY customer_id` makes `customer_id` unique. When unsure, write `.optional()` and leave `.unique()` out: reading the view and including its relations need no unique key, only `whereUnique()` and a `rel.hasOne` to the view do.
- **Refused on a view:** `.id()` (write `.unique()`), `.default()`, `.onCreate()`, `.onUpdate()` and types that carry them such as `type.temporal.UpdatedAt()`, a name for a unique key, `indexes`, `checks`, `foreignKeys`, `.sql({ fk })` on a relation, row policies, and any `control` but `'external'` (the default) and `'observed'`. The error says what to write instead.
- `control: 'observed'` is for a view that someone else owns and may change: `db verify`, `db init` and `db update` only warn about a difference, `db migrate` says nothing, and migrations leave no step for it.

**Relations.** There is no foreign key, so write `optional: true` on `rel.belongsTo` unless the row is always there. `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` on a view join on its unique key when it has exactly one, on one field. Otherwise, and when `by` refers to another field of the view than that key, name the fields, because `by` alone would join it with the key and give wrong rows: `rel.hasMany(Order, { by: ['year', 'region'], localFields: ['year', 'region'] })`. A table that a view refers to by another field than its primary key needs it too: `rel.hasOne(CustomerTotals, { by: 'customerEmail', localFields: 'email' })`. For `rel.hasOne` the field in `by` has to be `.unique()`. In `rel.manyToMany`, `targetFields` names the fields of the target. A view can't be the junction (`through`). Don't join on a `json` column in PostgreSQL (`jsonb` works) or on an array: where includes load with a query for each relation, the include fails with `ORM.ROW_IDENTITY_MISSING`.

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

Then `pnpm prisma contract emit`.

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

`widening` is right for creating, changing and dropping a view, whose rows can always be computed again. Leave `postcheck` empty, against the general rule for `rawSql` steps in `references/migrations.md`: a step whose postchecks already hold is skipped, and a check that the view exists would skip its replacement.

## Workflow — Remove the view

Take the model out of the contract. The view stays in the database, and unless it is `observed` the plan says so; when the user wants it gone, add a `rawSql` step with `DROP VIEW`, or `DROP MATERIALIZED VIEW` for a materialized one.

## On SQLite

Everything above holds, with `@prisma/orm-sqlite`, `requiredCapabilities: [...sqlite3_39, ...sqliteDriver]`, `target: { id: 'sqlite' }` in a `rawSql`, and names without a schema, except:

- **Each string of a step holds one statement.** Prisma runs only the first statement of a string and ignores the rest without an error. A changed view's step has two placeholders, for `DROP VIEW` and `CREATE VIEW`. Add an entry to `execute` for every further statement.
- **To see a view's columns** run `pragma table_info('customer_totals')`. `\d+` and `pg_attribute` are PostgreSQL's.
- **The statements differ.** There is no `CREATE OR REPLACE VIEW`, no `DROP VIEW a, b` and no materialized view. Write `CREATE VIEW IF NOT EXISTS`, or drop the view first. Dropping a view drops its triggers.
- **A computed column has no type.** For `count(*)`, `sum(price)` or `max(paid_at)` Prisma checks only that the column exists, and `db verify` warns and names a cast. The line starts with `mismatch:`, and the check passes. Write the cast where the expression already gives such values, because a cast converts all others: `integer` for `Int`, `BigInt` and `Boolean`, `real` for `Float`, `text` for `String`. Cast to `text` for a `Decimal` only where the view passes on unchanged one that is stored as text. One in a `DECIMAL` column, such as Prisma 7 creates, is a number: declare it as `Float`. Never cast a `DateTime` or a `Json`: that can make stored values unreadable. When `db verify` fails because the table's column has another type, such as `DATETIME`, write `+paid_at` in the view, which has no type and keeps the values.
- **A total of a `Decimal` is a `Float`.** SQLite stores `Decimal` as text, and `sum()` gives a floating-point number. Declare `type.Float()` and write `cast(sum(price) as real)`. Without the cast, a `type.Decimal()` passes `db verify` and fails when it is read. Don't cast a total to `text`: `db verify` is then clean, and the value is rounded and looks exact. `min` and `max` compare the text: write `max(cast(price as real))`.
- **Most changes of a table recreate it, and SQLite refuses that while any view reads the table,** also for another default, a new foreign key or a new required column. So put a `rawSql` step before the change that drops every view that reads the table, also through another view, and one after it that creates them again. Dropping a column that no view reads needs neither, and nor does a new column that is optional or has a default. But look first for views with a join or a subquery that use the new column's name without saying which table they mean: a join then fails, and a subquery can read the new column without an error. Create such a view again with qualified names before the change. When the plan has a step of its own for a changed view, move its `DROP VIEW` entry into the step before.
- **Renaming a column** renames the view's column too, unless the view's SQL gives it a name with `AS`. Drop the view before the rename, and create it after with `SELECT new_name AS declared_name`.
- **SQLite doesn't refuse every change that breaks a view,** such as a dropped table, or a new column whose name a join in the view uses without its table. Prisma fails the run when a view of the contract breaks: drop the view before the change, and create it after with SQL that fits. When the view leaves the contract with the table, put a step with `DROP VIEW` first, and keep the step at the end that reads the view: it passes when the view is gone. Prisma doesn't look at a view that nobody declared, so look for one in `sqlite_master` first.
- **Changing only the view's SQL:** a data transform can't carry an `invariantId` on SQLite. Use a `rawSql` with `operationClass: 'data'` and `invariantId`. The current SQL is in `select sql from sqlite_master where name = '…'`.

## On MySQL and MariaDB

Everything above holds, with `@prisma/orm-mysql` or `@prisma/orm-mariadb`, `target: { id: 'mysql' }` or `{ id: 'mariadb' }` in a `rawSql`, names without a schema, and no materialized views, except:

- **State the size.** A bare `type.String()` is `varchar(191)` and a bare `type.Decimal()` is `decimal(65,30)`, and `db verify` compares both. `count(*)` is `type.BigInt()`, `sum()` of an `Int` is `type.Decimal({ precision: 32, scale: 0 })`, and `sum()` of a `decimal(10,2)` is `type.Decimal({ precision: 32, scale: 2 })`. For the rest, take the type that `db verify` names, or read `show columns from customer_totals`. `type.NumericBigNumber()` matches a decimal of any size. A comparison or `EXISTS` is a `type.Boolean()`.
- **Don't add a cast to make `db verify` pass** unless you know that every value fits. `cast(… as signed)` rounds and clamps, `char(n)` cuts, `decimal(p,s)` clamps and `double` rounds, all without an error. Change the field's type instead.
- **Write `CREATE OR REPLACE VIEW`,** also when columns change. It resets `DEFINER`, `SQL SECURITY` and `WITH CHECK OPTION`, so copy them from `show create view customer_totals`. Grants stay.
- **One statement in each string.** Add an entry to `execute` for each further one.
- **A step can run twice.** What ran before a failure stays, and the next `db migrate` runs every `rawSql` step again. So write `CREATE OR REPLACE VIEW` and `DROP VIEW IF EXISTS`, never a bare `CREATE VIEW` or `DROP VIEW`.
- **Dropping a table or a column under a view succeeds and breaks the view.** `db migrate` and `db update` then fail with `The run leaves a view that can't be read`, and the change stays. Before a migration that drops something, look for views that read it, and add a `rawSql` step after the drop with `CREATE OR REPLACE VIEW` and SQL that fits. After such a failure, do the same and run `db migrate` again; for `db update`, run the SQL and then the command. For an `observed` view the second run passes without a repair, so repair it or tell the user.
- **`Unknown column …` in a view step of an earlier migration,** after a run that stopped: a later migration has already dropped the column. Add an empty one back by hand and run `db migrate` again. A database that was empty before can be created again instead.
- **When the view leaves the contract** in a migration that drops a table or a column, put a step with `DROP VIEW IF EXISTS` first, and keep the check at the end.
- **Changing only the view's SQL:** use a `rawSql` with `operationClass: 'data'` and `invariantId`, as on SQLite.

## Workflow — Read the view

Reading is as on a table, includes and filters through relations too. Methods that write don't compile and fail with `ORM.OPERATION_UNSUPPORTED` (`reason: 'view'`). Write to the tables the view reads. A materialized view holds old rows until someone refreshes it: `` db.execute(db.raw.sql`REFRESH MATERIALIZED VIEW "public"."customer_totals"`.affectedCount().build()) ``.

## Common Pitfalls

1. **Declaring the view as a table with `control: 'external'` in a TypeScript contract.** That was the way on 8.0. `db verify` finds no such table and reports it as missing, with its columns and keys. To move, change `table` to `view`, write `.unique()` in place of `.id()`, remove foreign keys, and plan a migration: it drops nothing, and its step keeps the existing view.
2. **Deploying the contract before every application is upgraded.** 8.0 can't read a contract with a view, and says that a newer release wrote it.
3. **`CREATE OR REPLACE VIEW` for changed columns on PostgreSQL.** It can only add columns at the end that way. Drop and create.

## Checklist

- [ ] Each field's type is the type the view returns, and `db verify` passes.
- [ ] Every `.unique()` and every field without `.optional()` follows from the view's SQL.
- [ ] The migrations hold the view's SQL, so that an empty database can be built from them.
- [ ] After a change of only the SQL: `pg_get_viewdef`, or `show create view` on MySQL and MariaDB, shows the new SQL in the database, the ref the deploy uses requires the id, and the user knows which databases need `--to <ref>`. `db verify` doesn't compare a view's SQL.
- [ ] On PostgreSQL, a step that drops a view also creates again its grants and, for a materialized view, its indexes.
