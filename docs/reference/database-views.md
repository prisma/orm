# Database views

Prisma 8 can read a model from a database view, plain or materialized. You declare the view's columns in your contract, and write the SQL that creates it in a migration. Prisma runs that SQL, checks that the database has the view with the columns you declared, and reads it like a table. It never writes SQL that creates, changes or drops a view, and never writes rows through one.

- **Views work on PostgreSQL.** SQLite, MySQL and MariaDB refuse a contract that has one.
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

**Prisma takes your word for what is optional and what is unique.** PostgreSQL doesn't record either for a view, so Prisma can't check them, and a mistake shows up in your results:

- A field that you declare as required, but that can be null, gives you `null` where the types promise a value. `spent` is optional because `sum()` gives null when every price is null. When you aren't sure, call `.optional()`.
- A unique key that isn't unique gives you one of several rows, and can attach the rows of an include to the wrong parent. State a key only when the view's SQL guarantees it. `customerId` is unique because the view groups by exactly that column.

### What a view can state

| | In TypeScript |
| --- | --- |
| A row's identity | `.unique()` on a field, or `uniques` in `.attributes()` for several fields together |
| A field | Every type a table's field can have, with `.optional()`, `.many()` and `.column()` |
| Relations | `rel.belongsTo`, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` |
| Who may change it | `control` in `.sql()`, as below |

`control` has two values:

- `'external'`, the default: `db verify` fails when the view is missing or different, and a migration has a place for its SQL.
- `'observed'`, for a view that someone else owns and may change: a difference is only a warning, and migrations leave its SQL to its owner.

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

When you declare both sides of a relation, they have to join on the same fields. Without `localFields` in this example, `Customer` would join on its `id` while the view refers to `email`. Such a contract is refused, with the fields to write.

A many-to-many relation goes through a junction, a model whose rows link the two others. The junction has to be a table. If it states foreign keys, the relation has to agree with them. `from` and `to` name its fields, `localFields` the fields of this model that `from` refers to, and `targetFields` the fields of the other model that `to` refers to. Both default to the primary key, or to the only unique key of a view if it has one field. This relation goes into `Customer`:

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

   For a materialized view write `CREATE MATERIALIZED VIEW IF NOT EXISTS … AS SELECT …`.

   Add the view's grants to the same string after a semicolon, and for a materialized view its indexes, with a name and as `CREATE INDEX IF NOT EXISTS`.

   This SQL also runs on a database that already has the view with the same columns. There `CREATE OR REPLACE VIEW` gives the view your SQL, and `CREATE MATERIALIZED VIEW IF NOT EXISTS` leaves it as it is.
3. Run the file with `node`, as in `node migrations/app/20270105T0930_customer_totals/migration.ts`. That writes the migration's operations.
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

Change the declaration, then run `prisma contract emit` and `prisma migration plan`. The migration has a step with a `placeholder(...)` for a view that isn't `'observed'`. Its comment has the statements for you to complete. They drop the view and create it again, because PostgreSQL's `CREATE OR REPLACE VIEW` can add columns at the end and nothing else. Here `orders` becomes an `int`:

```ts
sql: `DROP VIEW "public"."customer_totals";
  CREATE VIEW "public"."customer_totals" AS
  SELECT customer_id, count(*)::int AS orders, sum(price) AS spent
  FROM "public"."order" GROUP BY customer_id`,
```

- Dropping a view also drops its grants, and the indexes of a materialized view. `db verify` checks neither, so create them again in the same string.
- If the database was right all along and only the declaration was wrong, delete the step.

### Only its SQL changes

When the columns stay the same, the contract does too, so `migration plan` has nothing to plan. You write the step yourself.

Start from the SQL that the database has now: `SELECT pg_get_viewdef('customer_totals'::regclass, true)`. The last migration may be out of date, because PostgreSQL changes a view's SQL when you rename a column that the view reads.

There are two ways to ship the change:

- **With another change to the contract.** Add a [step of your own](#write-a-step-of-your-own) to that migration. Every database gets it, however it is migrated, so choose this way if you can.
- **Alone.** Write a migration that starts and ends at the current contract, as follows.

A plain `db migrate` skips a migration that starts and ends at one contract, and reports "Already up to date", because the database is at that contract. So the change gets an id, called an invariant, and a ref requires it. A ref is a file in your repository that names the contract a deploy goes to and the invariants it needs, such as `production`. `prisma migration ref list` shows yours. If you have none, make one with `prisma migration ref set production <migration>`, with the directory name of your newest migration, and deploy with `prisma db migrate --to production`.

1. Run `prisma migration new --name skip_refunds --from <migration>`, also with the directory name of your newest migration.
2. In its `migration.ts`, write the SQL in a data transform. No data changes here, but it is the step that can carry an invariant. The generated file already imports `End` and `endContract`. Add this above the class:

   ```ts
   import postgres from '@prisma/orm-postgres/runtime';
   import { contractFromJson } from '@prisma/orm-postgres/static';

   const db = postgres({ contract: contractFromJson<End>(endContract) });
   ```

   and this to the list that `operations` returns:

   ```ts
   this.dataTransform(this.endContract, 'skip-refunds', {
     invariantId: 'skip-refunds',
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
4. Run `prisma migration ref invariant add production skip-refunds`, and commit the ref with the migration.
5. Run `prisma db migrate --to production`, on your own database too. `--to` names the ref; it doesn't decide which database is changed.

From then on:

- **A new database,** as tests and CI build one, always needs `prisma db migrate --to production`. A plain `db migrate` builds it with the old SQL, and neither it nor `db verify` says so.
- **A database that exists** has to run it once before the next migration that changes the contract. After that, a plain `db migrate` does as well.
- **A database that went past the change** keeps the old SQL, and `db migrate --to production` refuses it with `MIGRATION.NO_INVARIANT_PATH`. Build a test database again. For one that you can't, the error says how to write the change as another migration.
- **After each later migration,** move the ref with `prisma migration ref set production <migration>`. It keeps the invariants.

### A table under the view changes

- **A column or a table is renamed.** The view follows, and you need no step. Plan it with `--rename`, as in `prisma migration plan --rename Order.price:Order.amount`.
- **A column that the view reads is dropped, or gets another type.** PostgreSQL refuses that while the view exists. `db migrate` then fails, changes nothing, and names the views. In that migration, add a [step of your own](#write-a-step-of-your-own) that drops the view before the change, and one that creates it again after the change. If the view's declaration changes in the same migration, the step at the end is there already: leave the `DROP VIEW` out of it and use it to create the view.

A view that reads another view has to be dropped before it and created after it.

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

`execute` can hold any SQL, such as a `CREATE VIEW`. Leave `postcheck` empty. Prisma skips a step whose postchecks hold already, and a check that the view exists holds for the old view, so its replacement would be skipped. `operationClass` says what the step can do to your data. `widening` is right for creating, changing and dropping a view, because its rows can always be computed again.

## Remove the view

Take the model out of the contract. The view stays in the database, because Prisma never drops one, and `migration plan` says so. To drop it, add a [step of your own](#write-a-step-of-your-own) to the migration, with `DROP VIEW`, or `DROP MATERIALIZED VIEW` for a materialized one.

To replace a view with a table, change `view` to `table` and give the model a primary key. The migration then has a first step in which you drop the view.

## Move from a table that Prisma doesn't manage

In Prisma 8.0 the way to read a view was a model declared as a table, with `control: 'external'` or `'observed'` in TypeScript. The client still reads such a model. With `'observed'`, `db verify` only warns about it; with `'external'` it fails, because it finds no table of that name. To declare the model as read from a view:

1. Change `table` to `view`, and remove `.id()` and foreign keys.
2. Run `prisma contract emit` and `prisma migration plan`. The plan drops nothing.
3. If the view isn't `'observed'`, the migration has a step for it. Complete the statement in its comment with the view's SQL. A database that has the view keeps it, and an empty one gets it.

## See also

- [ADR 360](../architecture%20docs/adrs/ADR%20360%20-%20A%20database%20view%20is%20an%20entity%20of%20the%20SQL%20family%20that%20Prisma%20verifies%20and%20never%20changes.md): why views work this way, and how the contract stores them
- [Database views in the migration system](../architecture%20docs/subsystems/7.%20Migration%20System.md#database-views): what each command plans or refuses
