# Database views

Prisma 8 can read a model from a database view, plain or materialized. You declare the view's columns in your contract, and write the SQL that creates it in a migration. Prisma runs that SQL, checks that the database has the view with the columns you declared, and reads it like a table. It never writes SQL that creates, changes or drops a view, and never writes rows through one.

- **Views work on PostgreSQL and SQLite.** MySQL and MariaDB refuse a contract that has one. The examples on this page are for PostgreSQL; [On SQLite](#on-sqlite) says what differs there.
- **You declare a view in a contract written in TypeScript.** A Prisma schema can't declare one yet. In a Prisma schema you can read a view through a model with `@@map("customer_totals")` and `@@control(observed)`. Prisma then takes it for a table that someone else manages, so it leaves it alone, and `db verify` reports each difference as a warning.
- **Upgrade every application that reads the contract first.** Prisma 8.0 can't read a contract that has a view; it says that a newer release of Prisma wrote the file.

## Declare a view

Say you have customers and their orders, and want the number of orders and the total for each customer. The view will be:

```sql
CREATE VIEW customer_totals AS
  SELECT customer_id, count(*) AS orders, sum(price) AS spent
  FROM "order" GROUP BY customer_id;
```

A model with `.sql({ view: '…' })` is read from the view of that name. `view` stands where `table` stands for a model stored in a table. A plain and a materialized view are declared in the same way:

```ts
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, rel, type }) => {
    const Customer = model('Customer', {
      fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
    });
    const Order = model('Order', {
      fields: {
        id: field.column(type.Int()).id(),
        customerId: field.column(type.Int()).column('customer_id'),
        price: field.column(type.Decimal()).optional(),
      },
    }).sql({ table: 'order' });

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

    return {
      models: {
        Customer: Customer.relations({
          totals: rel.hasOne(CustomerTotals, { by: 'customerId' }),
        }).sql({ table: 'customer' }),
        Order,
        CustomerTotals,
      },
    };
  },
);
```

Then run `prisma contract emit`. `prisma contract infer` and `prisma db schema` don't show views yet, so you write the fields by hand.

**Give each field the type the view returns.** In PostgreSQL `count(*)` is a `bigint`, so `orders` is a `type.BigInt()`; to get a `number`, cast it in the view's SQL (`count(*)::int`) and declare `type.Int()`. `sum()` over a `numeric` column returns a `numeric` without precision, so `spent` is a bare `type.Decimal()`. If a type is wrong, `prisma db verify` names the type the view returns, and says to change either the field or the view's SQL.

**Prisma takes your word for what is optional and what is unique.** No database records either for a view, so nothing checks them, and a mistake shows up in your results:

- A field that you declare as required, but that can be null, gives you `null` where the types promise a value. `spent` is optional because `sum()` gives null when every price is null. When you aren't sure, call `.optional()`.
- A unique key that isn't unique gives you one of several rows, and can attach the rows of an include to the wrong parent. State a key only when the view's SQL guarantees it. `customerId` is unique because the view groups by exactly that column.

### What a view can state

| | In TypeScript |
| --- | --- |
| A row's identity | `.unique()` on a field, or `uniques` in `.attributes()` for several fields together |
| A field | Every type a table's field can have, with `.optional()`, `.many()` and `.column()` |
| Relations | `rel.belongsTo`, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` |
| How strictly it is checked | `control: 'external'` in `.sql()`, the default: `db verify` fails when the view is missing or different. `control: 'observed'`, for a view that someone else may change: a difference is only a warning, and migrations leave no step for the view |

A view of the totals for each year and region, which another team owns, uses the last two:

```ts
const RegionTotals = model('RegionTotals', {
  fields: {
    year: field.column(type.Int()),
    region: field.column(type.String()),
    spent: field.column(type.Decimal()).optional(),
  },
})
  .attributes(({ fields, constraints }) => ({
    uniques: [constraints.unique([fields.year, fields.region])],
  }))
  .sql({ view: 'region_totals', control: 'observed' });
```

A view can't state what Prisma would create, enforce or write:

- a primary key: write `.unique()` instead of `.id()`
- `table` beside `view`, and `indexes`, `checks` and `foreignKeys` in `.sql()`
- a foreign key on a relation, with `.sql({ fk })`
- a default or a generated value, also from a type such as `type.temporal.UpdatedAt()`
- a name for a unique key
- row-level security

TypeScript reports most of these where you pass the model to `defineContract`. The build refuses all of them and says what to write instead.

### Relations

A relation to or from a view never has a foreign key, so nothing guarantees the related row. Declare a `belongsTo` with `optional: true` unless you know that the row is always there. An include of one row gives `null` when the row is missing, and never leaves out the row you asked for.

`rel.hasMany`, `rel.hasOne` and `rel.manyToMany` join on the primary key of the model that has them. A view has none. When it has exactly one unique key, on one field, they join on that field. Otherwise name the fields in `localFields`. Say `Order` has the fields `year` and `region` too. Then this relation of `RegionTotals` gives the orders of each row:

```ts
orders: rel.hasMany(Order, { by: ['year', 'region'], localFields: ['year', 'region'] })
```

`by` names fields of the other model, and `localFields` those of this one, in the same order. A single field needs no list.

A table needs `localFields` too when the view refers to it by another field than its primary key. Say `CustomerTotals` had the customer's e-mail address instead of the id, as the unique field `customerEmail`, with `rel.belongsTo(Customer, { from: 'customerEmail', to: 'email', optional: true })`. The other side, in `Customer`, is then:

```ts
totals: rel.hasOne(CustomerTotals, { by: 'customerEmail', localFields: 'email' })
```

When you declare both sides of a relation, they have to join on the same fields. The build refuses the relation if they don't, and names the fields to write. A foreign key that the junction or the other table states counts as a side too.

A many-to-many relation goes through a junction, a model whose rows link the two others. The junction has to be a table. `from` and `to` name its fields, `localFields` the fields of this model that `from` refers to, and `targetFields` the fields of the other model that `to` refers to:

```ts
// CustomerRegion is a table with customerId, year and region
regions: rel.manyToMany(RegionTotals, {
  through: CustomerRegion,
  from: 'customerId',
  to: ['year', 'region'],
  targetFields: ['year', 'region'],
})
```

## Create the view

Prisma leaves a step for your SQL in the migration:

1. Run `prisma migration plan --name customer_totals`. The migration has the table changes, and at the end one step for each new view that isn't `'observed'`, with `placeholder('the SQL of view "public"."customer_totals"')`.
2. In its `migration.ts`, replace the `placeholder(...)` with a string that holds your SQL, and remove `placeholder` from the import if nothing else uses it:

   ```ts
   sql: `CREATE OR REPLACE VIEW "public"."customer_totals" AS
     SELECT customer_id, count(*) AS orders, sum(price) AS spent
     FROM "public"."order" GROUP BY customer_id`,
   ```

   For a materialized view write `CREATE MATERIALIZED VIEW IF NOT EXISTS … AS SELECT …`. Add the view's grants, and the indexes of a materialized view, to the same string, separated by semicolons. Both statements also run on a database that already has the view with the same columns; `IF NOT EXISTS` then keeps the view as it is, with its old SQL.
3. Run the file with `node`, which writes the migration's operations.
4. Run `prisma db migrate`. It creates the tables and the view in one transaction, and rolls back if the view doesn't match its declaration.

If the database has the view already and you don't use migrations there, run `prisma db sign`. It checks the view, and records in the database that it matches the contract.

`prisma db init` and `prisma db update` never create a view. When a view is missing or different, they refuse before they change anything and say how to go on, or only warn if the view is `'observed'`. So `db init` alone can't build an empty database for a contract with an `'external'` view; migrations can.

## Read the view

A view has every method that reads, in the ORM client and in the SQL query builder. With `contract.ts` you can pass the contract itself to the client:

```ts
import postgres from '@prisma/orm-postgres/runtime';
import { contract } from './contract.ts';

const db = postgres({ contract, url: process.env['DATABASE_URL']! });

const customers = await db.orm.public.Customer.include('totals').all();
const big = await db.orm.public.CustomerTotals.where((t) => t.orders.gt(10n)).include('customer').all();
const rows = await db.query(db.sql.public.customer_totals.select('customer_id', 'orders').build());
```

Methods that write, such as `create`, `updateAll` and `deleteAll`, or `insert` in the SQL query builder, don't compile on a view. If you bypass the types, they throw before any SQL is sent. Write to the tables the view reads.

Prisma doesn't refresh a materialized view. Do it with raw SQL when you need to: `` await db.execute(db.raw.sql`REFRESH MATERIALIZED VIEW "public"."customer_totals"`.affectedCount().build()) ``.

## Change the view

### Its columns change

This is for a column that is added, removed or renamed, or gets another type. A change to `.optional()` or `.unique()` alone needs nothing from the database, and its migration has no steps.

Change the declaration, then run `prisma contract emit` and `prisma migration plan`. The migration has a step for the view with a `placeholder(...)`, and a comment that shows the statements to put there. They drop the view and create it again, because PostgreSQL's `CREATE OR REPLACE VIEW` can only add columns at the end:

```ts
sql: `DROP VIEW "public"."customer_totals";
  CREATE VIEW "public"."customer_totals" AS
  SELECT customer_id, count(*) AS orders, sum(price) AS spent, max(price) AS largest
  FROM "public"."order" GROUP BY customer_id`,
```

- Dropping a view also drops its grants, and the indexes of a materialized view. `db verify` checks neither, so create them again in the same string.
- If the database was right all along and only the declaration was wrong, delete the step.

### Only its SQL changes

When the columns stay the same, the contract does too, so `migration plan` has nothing to plan. Start from the SQL the database has now, which `SELECT pg_get_viewdef('customer_totals'::regclass, true)` gives: when a column was renamed since, the last migration has the old name.

If you are about to write a migration anyway, add a [step of your own](#write-a-step-of-your-own) to it. Every `db migrate` runs it, so this is the simpler way.

To ship the change alone, write a migration that starts and ends at the current contract. A plain `db migrate` skips such a migration and reports "Already up to date", because the database is already at that contract. So the change gets an id, and the ref you deploy to requires that id. A ref is a name such as `production` for the contract an environment should be at; `prisma migration ref list` shows yours, and `prisma migration ref set production <migration>` makes one.

1. Run `prisma migration new --name skip_free_orders --from <migration>`, with the name of the directory of your newest migration.
2. In its `migration.ts`, write the SQL in a data transform. That is the kind of step that can carry an id, its `invariantId`. `End` and `endContract` are imported by the generated file already; add the two other imports and `db`:

   ```ts
   import postgres from '@prisma/orm-postgres/runtime';
   import { contractFromJson } from '@prisma/orm-postgres/static';

   const db = postgres({ contract: contractFromJson<End>(endContract) });
   ```

   ```ts
   // in the list that `operations` returns
   this.dataTransform(this.endContract, 'skip-free-orders', {
     invariantId: 'skip-free-orders',
     run: () =>
       db.raw.sql`CREATE OR REPLACE VIEW "public"."customer_totals" AS
         SELECT customer_id, count(*) AS orders, sum(price) AS spent
         FROM "public"."order" WHERE price > 0 GROUP BY customer_id`
         .affectedCount()
         .build(),
   }),
   ```

   A materialized view can't be replaced, so give `run` a list with one function for each statement:

   ```ts
   run: [
     () => db.raw.sql`DROP MATERIALIZED VIEW "public"."customer_totals"`.affectedCount().build(),
     () => db.raw.sql`CREATE MATERIALIZED VIEW "public"."customer_totals" AS SELECT …`.affectedCount().build(),
     () => db.raw.sql`CREATE UNIQUE INDEX ON "public"."customer_totals" (customer_id)`.affectedCount().build(),
   ],
   ```
3. Run the file with `node`.
4. Run `prisma migration ref invariant add production skip-free-orders`, and then `prisma db migrate --to production`.

From then on, move the ref after each later migration with `prisma migration ref set production <migration>`, and migrate every database with `--to production`: your own, and those that tests and CI build from nothing. One that a plain `db migrate` takes past this migration keeps the old SQL without a word, and a later `db migrate --to production` refuses it with `MIGRATION.NO_INVARIANT_PATH`.

### A table under the view changes

PostgreSQL refuses to drop a column that a view reads, or to change its type. `db migrate` then fails, changes nothing, and names the views. In that migration, drop the view in a [step of your own](#write-a-step-of-your-own) before the change, and create it again in one after it. Renaming a column or a table needs neither: the view follows. Plan it with `--rename`, as in `prisma migration plan --rename Order.price:Order.amount`.

### Write a step of your own

`rawSql`, from `@prisma/orm-postgres/migration`, is a step with SQL that you write. Put it where it has to run in the list that `operations` returns, and run the file with `node` afterwards:

```ts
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

Leave `postcheck` empty: a step whose postchecks already hold is skipped, and a check that the view exists would skip its replacement. `widening` is the class for creating, changing and dropping a view, because it holds no data of its own.

## Remove the view

Take the model out of the contract. The view stays in the database, because Prisma never drops one, and `migration plan` says so. To drop it, add a [step of your own](#write-a-step-of-your-own) to the migration, with `DROP VIEW`, or `DROP MATERIALIZED VIEW` for a materialized one.

To replace a view with a table, change `view` to `table` and give the model a primary key. The migration then has a first step in which you drop the view.

## On SQLite

A view is declared, created, read and removed in the same way, with the packages of `@prisma/orm-sqlite`. As in any SQLite contract, `requiredCapabilities` is usually `[...sqlite3_39, ...sqliteDriver]`, from `@prisma/orm-sqlite/contract-builder`; a view needs none of its own. Names have no schema, a step's `target` is `{ id: 'sqlite' }`, and there are no materialized views. The view of the example is:

```sql
CREATE VIEW IF NOT EXISTS "customer_totals" AS
  SELECT customer_id, cast(count(*) AS integer) AS orders, cast(sum(price) AS real) AS spent
  FROM "order" GROUP BY customer_id
```

**A total of a `Decimal` field is a `Float`.** SQLite stores a `Decimal` as text, and `sum()` gives a floating-point number. So declare `spent` as `type.Float()`. Without the cast, a `type.Decimal()` passes `db verify` and fails when it is read. `min()`, `max()` and comparisons take the text character by character, where `9.50` is more than `10.10`. Convert the column first: `max(cast(price AS real))`.

The rest of this section is what else differs.

### Types that SQLite doesn't report

SQLite knows the type of a view's column only when the view passes on a column of a table. For anything computed, such as `count(*)`, `sum(price)` or `max(paid_at)`, it reports none. **Prisma then checks only that the column exists.** `prisma db verify` still passes, and warns:

```text
SQLite reports no type for "orders", so Prisma checked only that it exists. To have its type checked, write a cast in the view's SQL: cast(<expression> as integer) for "orders".
```

`prisma db sign` prints no warnings, so it signs such a database without saying what it couldn't check. With a cast, SQLite reports a type and both commands compare it. Cast to the type that stores the field: `integer` for `Int`, `BigInt` and `Boolean`, `real` for `Float`, `text` for `String`, `DateTime` and `Json`, and `blob` for `Bytes`. For a field that is stored as another type, such as ``type.Raw(sql`varchar(20)`)``, there is no warning, because no cast would settle it.

SQLite reports `BLOB` for a column declared as `blob` and also for some that have no type, such as one that a `UNION` of two types gives. Prisma can't tell them apart. So a view column that returns a `blob` passes with the same warning when you declare another type.

### One statement in each string

Prisma runs only the first statement of a string on SQLite. So the step for a changed view has two placeholders, one for `DROP VIEW` and one for `CREATE VIEW`. When you need more statements, for example to create a trigger again that was dropped with the view, add an entry to `execute` for each. SQLite has no `CREATE OR REPLACE VIEW`: write `CREATE VIEW IF NOT EXISTS` to keep a view that a database has, or drop it first.

### A table under the view changes

SQLite can rename or drop a column in place, and add one that is optional or has a default. For most other changes, such as a new required column or another default, type or foreign key, Prisma recreates the table, and SQLite refuses that while a view reads the table, whatever columns the view reads. It also refuses to drop a column that a view reads. `db migrate` then fails, changes nothing, and names the views in the way, or for a dropped column the first of them. In that migration, drop them in a [step of your own](#write-a-step-of-your-own) before the change, each in an entry of its own, and create them again in a step after it. Drop every view that reads the table, also through another view:

```ts
execute: [
  { description: 'Drop the view of the best customers', sql: 'DROP VIEW "best_customers"' },
  { description: 'Drop the view of the totals', sql: 'DROP VIEW "customer_totals"' },
],
```

- **The view changes in the same migration.** The plan's own step for the view comes after the change to the table, which is too late for its `DROP VIEW`. Move that entry into your step before the change, and leave `CREATE VIEW` where it is.
- **A dropped table.** SQLite drops a table under a view without an error, and the view then fails when somebody reads it. Prisma checks for that at the end of the run and rolls back when a view that the contract declares can no longer be read. For a view that leaves the contract with the table, the migration ends with a step that reads the view and fails if it can't. Add a step with `DROP VIEW` before the table is dropped, and keep the step that reads: it passes when the view is gone. A view that you never declared isn't checked.
- **A renamed column.** The view follows, but a column that the view selects without an `AS` gets the new name too, so the view no longer has the column you declared and `db migrate` rolls back. Drop the view before the rename and create it after, with the declared name: `SELECT client_id AS customer_id`. A column that already has an `AS` keeps its name.

### Only the view's SQL changes

A data transform can't carry an `invariantId` on SQLite. Use `rawSql` from `@prisma/orm-sqlite/migration` in its place, with `operationClass: 'data'` and the id. The other steps under [Only its SQL changes](#only-its-sql-changes) are the same. To see the SQL a database has now, run `SELECT sql FROM sqlite_master WHERE name = 'customer_totals'`.

```ts
rawSql({
  id: 'skip-free-orders',
  label: 'Leave free orders out of the totals',
  operationClass: 'data',
  invariantId: 'skip-free-orders',
  target: { id: 'sqlite' },
  precheck: [],
  execute: [
    { description: 'Drop the view', sql: 'DROP VIEW "customer_totals"' },
    {
      description: 'Create the view',
      sql: `CREATE VIEW "customer_totals" AS
        SELECT customer_id, cast(count(*) AS integer) AS orders, cast(sum(price) AS real) AS spent
        FROM "order" WHERE cast(price AS real) > 0 GROUP BY customer_id`,
    },
  ],
  postcheck: [],
}),
```

### Includes from a view

A contract that lists the capabilities of `sqlite3_38` or `sqlite3_39` loads an include in one query, and a view then needs no unique key. Without those capabilities Prisma loads each relation with a query of its own. An include *from* a view then fails unless the view states a unique key whose fields are all required, and the error says so.

## Move from a table that Prisma doesn't manage

In Prisma 8.0 the way to read a view was a model declared as a table, with `control: 'external'` or `'observed'` in TypeScript. The client still reads such a model. With `'observed'`, `db verify` only warns about it; with `'external'` it fails, because it finds no table of that name. To declare the model as read from a view, change `table` to `view`, remove `.id()` and foreign keys, and plan a migration. It drops nothing. Unless the view is `'observed'`, it has a step whose comment gives the statement that keeps the view the database has.

## See also

- [ADR 360](../architecture%20docs/adrs/ADR%20360%20-%20A%20database%20view%20is%20an%20entity%20of%20the%20SQL%20family%20that%20Prisma%20verifies%20and%20never%20changes.md): why views work this way, and how the contract stores them
- [Database views in the migration system](../architecture%20docs/subsystems/7.%20Migration%20System.md#database-views): what each command plans or refuses
