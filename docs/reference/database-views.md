# Database views

Prisma 8 can read a model from a database view, plain or materialized. You declare the view's columns in your contract, and write the SQL that creates it in a migration. Prisma runs that SQL, checks that the database has the view with the columns you declared, and reads it like a table. It never creates, changes or drops a view with SQL of its own, and never writes rows through one.

- **Views work on PostgreSQL, SQLite, MySQL and MariaDB.** The examples on this page are for PostgreSQL. [On SQLite](#on-sqlite) and [On MySQL and MariaDB](#on-mysql-and-mariadb) say what differs there.
- **You declare a view in a contract written in TypeScript.** A Prisma schema can't declare one yet. In a Prisma schema you can read a view through a model with `@@map("customer_totals")` and `@@control(observed)`. Prisma then takes it for a table that someone else manages, so it leaves it alone, and `db verify` reports each difference as a warning.
- **Upgrade every application that reads the contract first.** Prisma 8.0 can't read a contract that has a view; it says that a newer release of Prisma wrote the file. Every application needs a release later than 8.0.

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

**On MySQL and MariaDB, state the size too.** There a bare `type.String()` means `varchar(191)`, and a bare `type.Decimal()` means `decimal(65,30)`. A view returns the size that its SQL gives: `sum(price)` over a `decimal(10,2)` column is a `decimal(32,2)`, so `spent` is `type.Decimal({ precision: 32, scale: 2 })`. [Types on MySQL and MariaDB](#types-on-mysql-and-mariadb) has more.

**Prisma takes your word for what is optional and what is unique.** PostgreSQL doesn't record either for a view, so Prisma can't check them, and a mistake shows up in your results:

- A field that you declare as required, but that can be null, gives you `null` where the types promise a value. `spent` is optional because `sum()` gives null when every price is null. When you aren't sure, call `.optional()`.
- A unique key that isn't unique gives you one of several rows, from `whereUnique()` and from a `rel.hasOne` to the view. State a key only when the view's SQL guarantees it. `customerId` is unique because the view groups by exactly that column. A view needs no unique key to be read, or to include its relations.

### What a view can state

| | In TypeScript |
| --- | --- |
| That rows are unique | `.unique()` on a field, or `uniques` in `.attributes()` for several fields together. `whereUnique()` and a `rel.hasOne` to the view need it, and [relations](#relations) of the view join on it by default |
| A field | Every type a table's field can have, with `.optional()`, `.many()` and `.column()` |
| Relations | `rel.belongsTo`, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` |
| How a difference is treated | `control` in `.sql()`, as below |

`control` has two values. Both mean that Prisma doesn't manage the view:

- `'external'`, the default: `db verify` fails when the view is missing or different, and a migration has a step where you write its SQL.
- `'observed'`, for a view that someone else owns and may change: `db verify`, `db init` and `db update` only warn about a difference, and migrations leave its SQL to its owner. `db migrate` and `db sign` go on without a warning, so run `db verify` to see one.

Say another team owns a view of the totals for each year and region. Two fields identify its rows together:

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

TypeScript reports most of these where you pass the model to `defineContract`. `prisma contract emit`, or any code that loads the contract, refuses all of them and says what to write instead.

### Relations

A relation to or from a view never has a foreign key, so nothing guarantees the related row. Declare a `belongsTo` with `optional: true` unless you know that the row is always there. An include of one row gives `null` when the row is missing, and never leaves out the row you asked for: a customer without orders is there, with `totals: null`.

`rel.hasMany`, `rel.hasOne` and `rel.manyToMany` join on the primary key of the model that has them. Name other fields in `localFields`. You need it in three cases.

**The model is read from a view, and the view doesn't have exactly one unique key, on one field.** With exactly one such key, the relation joins on it. Say `Order` has the fields `year` and `region` too. Then this relation of `RegionTotals` gives the orders of each row:

```ts
orders: rel.hasMany(Order, { by: ['year', 'region'], localFields: ['year', 'region'] })
```

`by` names fields of the other model, and `localFields` those of this one, in the same order. A single field needs no list.

**The model is read from a view, and the other model refers to it by another field than its unique key.** Say `CustomerTotals` also had a `region`, and `Order` one too. Then `rel.hasMany(Order, { by: 'region' })` alone would compare the region with `customerId` and give wrong rows. Write `localFields: 'region'` beside it.

**The model is a table, and the view refers to it by another field than its primary key.** Say `Customer` had a unique `email`, and `CustomerTotals` had it instead of the id, as the unique field `customerEmail`, with `rel.belongsTo(Customer, { from: 'customerEmail', to: 'email', optional: true })`. The other side, in `Customer`, is then:

```ts
totals: rel.hasOne(CustomerTotals, { by: 'customerEmail', localFields: 'email' })
```

When you declare both sides of a relation, they have to join on the same fields. Two relations are the two sides of one when they name the same fields of the model that holds the reference, in `by` and `from`. Without `localFields` in this example, `Customer` would join on its `id` while the view refers to `email`. Such a contract is refused, with the fields to write.

A many-to-many relation goes through a junction, a model whose rows link the two others. The junction has to be a table. If it has relations or foreign keys to the two models, this relation has to agree with them.

| Option | Fields of | Without it |
| --- | --- | --- |
| `from` | The junction: those that refer to this model | Required |
| `to` | The junction: those that refer to the other model | Required |
| `localFields` | This model: those that `from` refers to | Its primary key, or the one unique key of a view |
| `targetFields` | The other model: those that `to` refers to | The same |

This relation goes into `Customer`:

```ts
// CustomerRegion is a table with customerId, year and region
regions: rel.manyToMany(RegionTotals, {
  through: CustomerRegion,
  from: 'customerId',
  to: ['year', 'region'],
  targetFields: ['year', 'region'],
})
```

#### Includes from a view, with a query for each relation

Prisma loads an include in one query where [the capabilities your contract lists](capabilities.md) allow it, and otherwise with a query for each relation. The second way sends the values that the view's rows hold in the relation's fields back to the database, so a value that JavaScript doesn't hold exactly matches no related row. That happens with a timestamp with microseconds that is read as a JavaScript `Date`, which holds only milliseconds: `2026-01-02 03:04:05.678901` comes back as `03:04:05.678`.

- When the field's type states more than 3 fractional digits, as `type.TimestampJsDate(6)` does, the include fails with `ORM.ROW_IDENTITY_MISSING`.
- When it states no precision, Prisma can't tell, and the related rows are missing without an error.

Read the field with a type that keeps the digits, such as `type.TimestampTemporal(6)`, which gives a value of JavaScript's [Temporal](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal) API. Or relate the models by another field.

## Create the view

Prisma leaves a step for your SQL in the migration:

1. Run `prisma migration plan --name customer_totals`. The migration has the table changes, and at the end one step for each new view that isn't `'observed'`, with `placeholder('the SQL of view "public"."customer_totals"')` and a comment that has the statement to use. `db migrate` refuses the migration while a `placeholder(...)` is left.
2. In its `migration.ts`, replace the `placeholder(...)` with a string that holds your SQL, and remove `placeholder` from the import if nothing else uses it:

   ```ts
   sql: `CREATE OR REPLACE VIEW "public"."customer_totals" AS
     SELECT customer_id, count(*) AS orders, sum(price) AS spent
     FROM "public"."order" GROUP BY customer_id`,
   ```

   For a materialized view write `CREATE MATERIALIZED VIEW IF NOT EXISTS … AS SELECT …`.

   Add the view's grants to the same string after a semicolon, and for a materialized view its indexes, with a name and as `CREATE INDEX IF NOT EXISTS`.

   A database may have the view already, for example when you start to declare one you have used for years. This SQL runs there too, if the columns are the same. There `CREATE OR REPLACE VIEW` gives the view your SQL, and `CREATE MATERIALIZED VIEW IF NOT EXISTS` leaves it as it is.
3. Run the file with `node`, as in `node migrations/app/20270105T0930_customer_totals/migration.ts`. That writes the migration's operations.
4. Run `prisma db migrate`. It creates the tables and the view in one transaction, and rolls back if the view doesn't match its declaration.

If the database has the view already and you don't use migrations there, run `prisma db sign`. It checks the view, and records in the database that it matches the contract.

`prisma db init` and `prisma db update` never create a view. When a view is missing or different, they refuse before they change anything and say how to go on, or only warn if the view is `'observed'`. A development database that you keep up to date with `db update` therefore needs the view first, created with your own SQL. And `db init` alone can't build an empty database for a contract with an `'external'` view; migrations can.

## Read the view

A view has every method that reads, in the ORM client and in the SQL query builder. The ORM client uses the names of the fields, and the query builder those of the columns. With `contract.ts` you can pass the contract itself to the client:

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

This is for a column that is added, removed or renamed, or gets another type. A change to `.optional()` or `.unique()` alone needs nothing from the view. Plan and run its migration all the same: it has no steps, and records the new contract in the database.

Change the declaration, then run `prisma contract emit` and `prisma migration plan`. For a view that is `'observed'` the migration has no step: whoever owns the view changes it. For another view it has a step with a `placeholder(...)`. Replace the placeholder with the statements from the comment above it, completed with your `SELECT`. They drop the view and create it again, because `CREATE OR REPLACE VIEW` can change a view's columns only by adding some at the end. When that is all you do, you can use it here and keep the grants. Here `orders` becomes an `int`:

```ts
sql: `DROP VIEW "public"."customer_totals";
  CREATE VIEW "public"."customer_totals" AS
  SELECT customer_id, count(*)::int AS orders, sum(price) AS spent
  FROM "public"."order" GROUP BY customer_id`,
```

- Dropping a view also drops its grants, and the indexes of a materialized view. `db verify` checks neither, so create them again in the same string.
- If another view reads this one, drop that view in the same string first, and create it again last.
- Delete the step only if the SQL in your earlier migrations already gives the view these columns. A new database is built from them.

Then run the file with `node`, and `prisma db migrate`.

### Only its SQL changes

When the columns stay the same, the contract stays the same too, so `migration plan` has nothing to plan. You write the step yourself.

Start from the SQL that the database has now: `SELECT pg_get_viewdef('customer_totals'::regclass, true)`. The last migration may be out of date, because PostgreSQL changes a view's SQL when you rename a column that the view reads.

There are two ways to ship the change:

- **With another change to the contract.** Add a [step of your own](#write-a-step-of-your-own) with `CREATE OR REPLACE VIEW` to that migration. Every `db migrate` that applies the migration runs it, so choose this way if you can.
- **Alone.** Write a migration that starts and ends at the current contract, as follows.

A plain `db migrate` skips a migration that starts and ends at one contract, and reports "Already up to date", because the database is at that contract. So the change needs two things more:

- **An invariant:** an id for the change, which a database records when it has run it.
- **A ref that requires the invariant.** A ref is a file in your repository, such as `migrations/app/refs/production.json`. It names the contract that a deploy goes to, and the invariants that a database needs there. `db migrate --to production` runs whatever is missing for that.

1. Run `prisma migration new --name skip_refunds --from <migration>`, with the directory name of your newest migration.
2. In its `migration.ts`, write the SQL in a data transform. No data changes here, but it is the step that can carry an invariant. The generated file already imports `End` and `endContract`. Add this above the class:

   ```ts
   import postgres from '@prisma/orm-postgres/runtime';
   import { contractFromJson } from '@prisma/orm-postgres/static';

   const db = postgres({ contract: contractFromJson<End>(endContract) });
   ```

   and this to the list that `operations` returns:

   ```ts
   this.dataTransform(this.endContract, 'skip-refunds', {
     invariantId: 'skip-refunds', // the first argument names the step, and may differ
     run: () =>
       db.raw.sql`CREATE OR REPLACE VIEW "public"."customer_totals" AS
         SELECT customer_id, count(*) AS orders, sum(price) FILTER (WHERE price > 0) AS spent
         FROM "public"."order" GROUP BY customer_id`
         .affectedCount()
         .build(),
   }),
   ```

   `.affectedCount()` is how a raw statement that returns no rows is written. Each statement here is a query of its own, so several don't fit in one string. A materialized view can't be replaced, so give `run` a list:

   ```ts
   run: [
     () => db.raw.sql`DROP MATERIALIZED VIEW "public"."customer_totals"`.affectedCount().build(),
     () => db.raw.sql`CREATE MATERIALIZED VIEW "public"."customer_totals" AS SELECT …`.affectedCount().build(),
     () => db.raw.sql`CREATE UNIQUE INDEX customer_totals_key ON "public"."customer_totals" (customer_id)`.affectedCount().build(),
     () => db.raw.sql`GRANT SELECT ON "public"."customer_totals" TO reporting`.affectedCount().build(),
   ],
   ```
3. Run the file with `node`.
4. Run `prisma migration ref set production <migration>`, again with your newest migration from step 1. It makes the ref, or moves the one you have. If the ref was at an older migration, the next deploy applies every migration up to the newest one too, so move it only when they may all go out.
5. Run `prisma migration ref invariant add production skip-refunds`, and commit the ref with the migration. If you deploy to other refs as well, such as one for staging, do steps 4 and 5 for each: a database whose ref doesn't require the invariant keeps the old SQL.
6. Run `prisma db migrate --to production`, on your own database too. `--to` names the ref; it doesn't decide which database is changed.

From then on:

- **A new database,** as tests and CI build one, always needs `prisma db migrate --to production`. A plain `db migrate` builds it with the old SQL, and neither it nor `db verify` says so.
- **A database that exists** has to run it once before the next migration that changes the contract. After that, a plain `db migrate` is enough again.
- **A database that got a later contract without this change** keeps the old SQL, and `db migrate --to production` refuses it with `MIGRATION.NO_INVARIANT_PATH`. Build a test database again. For one that you can't, the error says how to write the change as another migration.
- **After each later migration,** move the ref with `prisma migration ref set production <migration>`. It keeps the invariants.

### A table under the view changes

- **A column or a table is renamed.** The view follows, and you need no step. Plan it with `--rename`, as in `prisma migration plan --rename Order.price:Order.amount`.
- **A column that the view reads is dropped, or gets another type.** PostgreSQL refuses that while the view exists. `db migrate` then fails, changes nothing, and names the views. In that migration, add a [step of your own](#write-a-step-of-your-own) that drops the view before the change, and one that creates it again after the change. If the view's declaration changes in the same migration, the step at the end is there already: leave the `DROP VIEW` out of it and use it to create the view.

A view that reads another view has to be dropped before it and created after it.

### Write a step of your own

`rawSql`, from `@prisma/orm-postgres/migration`, is a step with SQL that you write. Put it where it has to run in the list that `operations` returns, and run the file with `node` afterwards:

```ts
rawSql({
  id: 'customer-totals-skip-refunds',
  label: 'Change the SQL of view "customer_totals"',
  operationClass: 'widening',
  target: { id: 'postgres' },
  precheck: [],
  execute: [
    {
      description: 'Leave refunds out of the total',
      sql: `CREATE OR REPLACE VIEW "public"."customer_totals" AS
        SELECT customer_id, count(*) AS orders, sum(price) FILTER (WHERE price > 0) AS spent
        FROM "public"."order" GROUP BY customer_id`,
    },
  ],
  postcheck: [],
}),
```

- `id` is unique in the migration. `label` and `description` are shown when it runs.
- `operationClass` says what the step can do to your data. `widening` is right for creating, changing and dropping a view, because its rows can always be computed again.
- Leave `postcheck` empty. Prisma skips a step whose postchecks hold already, and a check that the view exists holds for the old view, so its replacement would be skipped.

## Remove the view

Take the model out of the contract, and the relations of other models to it. The view stays in the database, because Prisma never drops one. For a view that isn't `'observed'`, `migration plan` says so. To drop it, add a [step of your own](#write-a-step-of-your-own) to the migration, with `DROP VIEW`, or `DROP MATERIALIZED VIEW` for a materialized one. Then run the file with `node`, and `prisma db migrate`.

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
mismatch: database/customer_totals. SQLite reports no type for "orders", so Prisma checked only that it exists. To have its type checked, cast in the view's SQL what already gives such values, because a cast converts others: cast(<expression> as integer) for "orders".
```

Despite its first word this is no mismatch: the check passed, and the line says what it couldn't compare. `prisma db sign` doesn't print it, so it signs such a database without saying so.

With a cast SQLite reports a type, and both commands compare it. A cast also converts every value that isn't of that type, so use it where the expression already gives such values:

| The field | In the view's SQL |
| --- | --- |
| `Int`, `BigInt`, `Boolean` | `cast(count(*) AS integer)` |
| `Float`, also for a total of a `Decimal` | `cast(sum(price) AS real)` |
| `String` | `cast(max(name) AS text)` |
| `Bytes` | `cast(<expression> AS blob)` |
| `Decimal` | `cast(<expression> AS text)`, only for a stored `Decimal` that the view passes on unchanged, as in `coalesce(price, '0')`. A cast of a calculation to text would give a rounded number that looks exact |
| `DateTime`, `Json` and the other date and time types | No cast. Prisma can read values, such as the milliseconds Prisma 7 stored, that a cast to text would make unreadable. So it doesn't check the type of a computed column, and doesn't warn. When the view passes on a table's column of another type, such as `DATETIME`, `db verify` fails. Write `+paid_at` in the view: that is an expression, so SQLite reports no type, and the values stay the same |

There is also no warning for a view marked `'observed'`, because somebody else writes its SQL, and none for a list or a `type.Raw` field.

SQLite reports `BLOB` for a column declared as `blob` and also for some that have no type, such as one that a `UNION` of two types gives. Prisma can't tell them apart. So a view column that returns a `blob` passes as one without a type when you declare another type.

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
- **A change that SQLite doesn't refuse.** SQLite drops a table under a view without an error, and the view then fails when somebody reads it. A new column can break a view too, when the view uses its name without saying which table it means: write `"order".note` and not `note` in a view with a join. Prisma checks for that at the end of the run, and rolls back when a view that the contract declares can no longer be read. Drop the view before the change, and create it after with SQL that fits.
- **A dropped table.** For a view that leaves the contract with the table, the migration ends with a step that reads the view and fails if it can't, because the contract no longer tells Prisma about the view. Add a step with `DROP VIEW` before the table is dropped, and keep the step that reads: it passes when the view is gone. A view that you never declared isn't checked.
- **A renamed column.** The view follows, but a column that the view selects without an `AS` gets the new name too, so the view no longer has the column you declared and `db migrate` rolls back. Drop the view before the rename and create it after, with the declared name: `SELECT client_id AS customer_id`. A column that already has an `AS` keeps its name.

### Only the view's SQL changes

A data transform can't carry an `invariantId` on SQLite. Use `rawSql` from `@prisma/orm-sqlite/migration` in its place, with `operationClass: 'data'` and the id. Otherwise follow [Only its SQL changes](#only-its-sql-changes), without the client `db` and its imports, and add the id of your own step to the ref. To see the SQL a database has now, run `SELECT sql FROM sqlite_master WHERE name = 'customer_totals'`.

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

A contract that lists the capabilities of `sqlite3_38` or `sqlite3_39` loads an include in one query. Without those capabilities Prisma loads each relation with a query of its own, and gives the same rows, [except for some timestamps](#includes-from-a-view-with-a-query-for-each-relation).

## On MySQL and MariaDB

A view is declared, created, read and removed in the same way, with the packages of `@prisma/orm-mysql` or `@prisma/orm-mariadb`. Names have no schema, a step's `target` is `{ id: 'mysql' }` or `{ id: 'mariadb' }`, and there are no materialized views. The two databases differ only where this section says so. The view of the example is:

```sql
CREATE OR REPLACE VIEW `customer_totals` AS
  SELECT customer_id, count(*) AS orders, sum(price) AS spent
  FROM `order` GROUP BY customer_id
```

- **`CREATE OR REPLACE VIEW` can change every column,** so a changed view needs no `DROP VIEW`. It resets the view's `DEFINER`, `SQL SECURITY` and `WITH CHECK OPTION`: repeat them if the view has them. `SHOW CREATE VIEW` prints them, and the SQL that the database has now. A view's grants stay, also when it is dropped.
- **Each string of a step holds one statement.** The database refuses a string with two. Add an entry to `execute` for each further statement.
- **Only the view's SQL changes:** use `rawSql` from `@prisma/orm-mysql/migration` or `@prisma/orm-mariadb/migration`, with `operationClass: 'data'` and an `invariantId`, as [on SQLite](#only-the-views-sql-changes), with one entry that holds `CREATE OR REPLACE VIEW`.
- **The user that Prisma connects as needs the right to `SELECT` from each declared view.** Prisma asks the database to prepare a `SELECT` from the view, which reads no rows, because only that finds every view that no longer works. Without the right, `db verify` fails and says so, and nothing is signed.

### Types on MySQL and MariaDB

These databases report a type for every column of a view, and `db verify` compares it. When it differs, the message names the field type to write. These are the usual ones:

| In the view's SQL | The field |
| --- | --- |
| `count(*)` | `type.BigInt()` |
| `sum()` of an `Int` | `type.Decimal({ precision: 32, scale: 0 })` |
| `sum()` of a `Decimal` with a precision of 10 and a scale of 2 | `type.Decimal({ precision: 32, scale: 2 })` |
| `concat(first, ' ', last)` of two bare `String` fields | `type.String({ length: 383 })` |
| `a > b`, `EXISTS (…)`, `coalesce(active, false)` | `type.Boolean()` |
| `now()` | `type.DateTime({ precision: 0 })` |
| A `text` column | `type.String({ storage: 'text' })` |
| Another type of the database, such as `bigint unsigned` | `` type.Raw(sql`bigint unsigned`) `` |

- **To leave the size open,** use a type that has none: `type.NumericBigNumber()` matches a `decimal` of any size, and `type.DatetimeJsDate()` a `datetime` of any precision. A text field always states its length.
- **A `Boolean`** also matches an `int` or a `bigint`, which is what these databases return for a comparison. A value other than 0 and 1 fails when it is read.
- **A `Json`** matches any text type on MariaDB, which has no JSON type of its own. Text that isn't JSON fails when it is read. On MySQL the view has to return `json`.

You can also change the view's SQL to return the declared type. **A cast changes a value that doesn't fit, without an error,** so check the condition first:

| Cast | It keeps a value |
| --- | --- |
| `cast(… AS signed)`, for a `BigInt` | that is a whole number from -9223372036854775808 to 9223372036854775807. It rounds a fraction, and turns a larger number into the largest one |
| `cast(… AS decimal(p,s))`, for a `Decimal` | with at most `s` digits after the point and `p - s` before it |
| `cast(… AS double)`, for a `Float` | that a JavaScript number holds: a whole number up to 9007199254740991, and few decimal fractions exactly. Don't use it for money |
| `cast(… AS char(n))`, for a `String` | of at most `n` characters. It cuts off the rest |
| `cast(… AS datetime(p))`, for a `DateTime` | with at most `p` digits after the second |
| `cast(… AS date)`, for a `Date` | without a time |
| `cast(… AS json)`, for a `Json` on MySQL | that is text with valid JSON; other text is an error |

No cast gives an `Int` or an enum. Declare a `BigInt`, or a `String` with the length.

### When a table under the view changes

MySQL and MariaDB let you drop a table or a column that a view reads. The view then stays and fails when somebody reads it. So at the end of each run Prisma checks the views of the contract, and fails when it broke one:

```text
[MIGRATION.EXECUTION_FAILED] The run leaves a view that can't be read. View 'shop.customer_totals' references invalid table(s) or column(s) or function(s) or definer/invoker of view lack rights to use them.
```

These databases can't undo a change to a table, so **what the run changed stays changed,** and the database isn't signed with the new contract. Give the view SQL that fits the tables as they are now:

- **With `db migrate`,** add a [step of your own](#write-a-step-of-your-own) with `CREATE OR REPLACE VIEW` after the change in that migration, run the file with `node`, and run `db migrate` again. If you know beforehand that a migration drops what a view reads, add the step before you run it.
- **With `db update`,** run the SQL yourself, then `db update` again.

For an `'observed'` view the run fails once. When you run the command again without repairing the view, it goes on, because a difference in such a view is only a warning. `db migrate` doesn't print that warning; `db verify` does, and `db verify --schema-only` gives the reason.

When a view leaves the contract in a migration that drops a table or a column, the migration ends with a check of the view. Add a step with `DROP VIEW IF EXISTS` before the change, and keep the check: it passes when the view is gone. A view that you never declared isn't checked.

### When a run stops half-way

`db migrate` runs the pending migrations and records them together at the end. If it stops, what it had changed stays, and the next run starts with the first pending migration again. It skips the changes to tables that are there already, but **runs every `rawSql` step a second time.** That is why the comments give `CREATE OR REPLACE VIEW` and `DROP VIEW IF EXISTS`, which work twice.

One case needs your help. Say the first pending migration creates a view that reads `order.region`, the second drops that column, and then something else in the second fails. The next run creates the view of the first migration again, and stops at `Unknown column 'region'`.

- Put back what the step reads. An empty column or table is enough: ``ALTER TABLE `order` ADD COLUMN region varchar(20)``. Then run `db migrate` again. The second migration drops the column once more.
- If the database was empty before the first run, you can drop it and create it again instead.

[TML-4479](https://linear.app/prisma-company/issue/TML-4479) is about recording each migration when it is done.

## Move from a table that Prisma doesn't manage

In Prisma 8.0 the way to read a view was a model declared as a table, with `control: 'external'` or `'observed'` in TypeScript. The client still reads such a model. With `'observed'`, `db verify` only warns about it; with `'external'` it fails, because it finds no table of that name. To declare the model as read from a view:

1. Change `table` to `view`, and remove foreign keys. Write `.unique()` in place of `.id()`.
2. Run `prisma contract emit` and `prisma migration plan`. The plan drops nothing.
3. If the view isn't `'observed'`, the migration has a step for it. Complete the statement in its comment with the view's SQL. A database that has the view keeps it, and an empty one gets it.
4. Run the file with `node`, and then `prisma db migrate`.

## See also

- [ADR 360](../architecture%20docs/adrs/ADR%20360%20-%20A%20database%20view%20is%20an%20entity%20of%20the%20SQL%20family%20that%20Prisma%20verifies%20and%20never%20changes.md): why views work this way, and how the contract stores them
- [Database views in the migration system](../architecture%20docs/subsystems/7.%20Migration%20System.md#database-views): what each command plans or refuses
