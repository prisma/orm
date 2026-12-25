# Database views

Prisma 8 can read a model from a database view, plain or materialized. You declare the view in your contract and write its SQL yourself, in a migration. Prisma checks that the database has the view with the columns you declared, reads it like a table, and never creates, changes, drops or writes to it.

Views work on PostgreSQL. SQLite, MySQL and MariaDB refuse a contract that has one. You declare a view in a contract written in TypeScript; a Prisma schema can't declare one yet. There you can still read a view through a model with `@@control(observed)`, as described under [Move from `@@control(external)` or `@@control(observed)`](#move-from-controlexternal-or-controlobserved).

## Declare a view

Say you have customers and their orders, and want the number of orders and the total for each customer. A model with `.sql({ view: '…' })` is read from the view of that name. `view` stands where `table` stands for a model stored in a table:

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
        price: field.column(type.Decimal()),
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

**Give each field the type the view returns.** In PostgreSQL `count(*)` is a `bigint`, so `orders` is a `type.BigInt()`; to get a `number`, cast it in the view's SQL (`count(*)::int`) and declare `type.Int()`. `sum()` over a `numeric` column returns a `numeric` without precision, so `spent` is a bare `type.Decimal()`. If a type is wrong, `prisma db verify` names the type the view returns and both ways to settle it.

**Whether a field is optional, and what is unique, is your word.** No database records either for a view, so Prisma can't check them, and a mistake shows up in your results:

- A field that you declare as required, but that can be null, gives you `null` where the types promise a value. When you aren't sure, call `.optional()`.
- A unique key that isn't unique gives you one of several rows, and on databases that load an include with a query of its own it can attach rows to the wrong parent. State a key only when the view's SQL guarantees it, for example with `GROUP BY` on exactly those columns.

### What a view can state

| | In TypeScript |
| --- | --- |
| A row's identity | `.unique()` on a field, or `uniques` in `.attributes()` for several fields together. A view has no primary key, so `.id()` is refused |
| A field | Every type a table's field can have, with `.optional()`, `.many()` and `.column()` |
| Relations | `rel.belongsTo`, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany`, without `.sql({ fk })` |
| The policy | `control: 'observed'` in `.sql()` for a view that someone else owns and may change: a difference is then a warning, and migrations leave no step for it |

A view can't state what Prisma would create, enforce or write: `table` beside `view`, indexes, checks, foreign keys, defaults and generated values, names for unique keys, row-level security, or another `control`. TypeScript reports most of these where you pass the model to `defineContract`, and the build refuses all of them and says what to write instead.

### Relations

A relation to or from a view never has a foreign key, so nothing guarantees the related row. Declare a `belongsTo` with `optional: true` unless you know that the row is always there. An include gives `null` for a missing row and never leaves out the row you asked for.

`rel.hasMany`, `rel.hasOne` and `rel.manyToMany` join on the primary key of the model that has them. A view has none. When it has exactly one unique key, on one field, they use that field. Otherwise name the fields in `localFields`, in the order of `by`:

```ts
orders: rel.hasMany(Order, { by: ['year', 'region'], localFields: ['year', 'region'] })
```

A table needs `localFields` too when the view refers to it by another field than its primary key:

```ts
// CustomerTotals has: rel.belongsTo(Customer, { from: 'customerEmail', to: 'email', optional: true })
totals: rel.hasOne(CustomerTotals, { by: 'customerEmail', localFields: 'email' })
```

When both sides of a relation are declared, they have to join on the same fields; the build refuses the relation if they don't. In `rel.manyToMany`, `localFields` names the fields that `from` refers to, and `targetFields` the fields of the other model that `to` refers to. The junction, the model in `through`, has to be a table.

## Create the view

Prisma leaves a step for your SQL in the migration:

1. Run `prisma migration plan --name customer_totals`. The migration has the table changes, and at the end one step for each new view, with `placeholder('the SQL of view "public"."customer_totals"')`.
2. In its `migration.ts`, replace the `placeholder(...)` with a string that holds your SQL, and remove `placeholder` from the import:

   ```ts
   sql: `CREATE OR REPLACE VIEW "public"."customer_totals" AS
     SELECT customer_id, count(*) AS orders, sum(price) AS spent
     FROM "public"."order" GROUP BY customer_id`,
   ```

   For a materialized view write `CREATE MATERIALIZED VIEW IF NOT EXISTS … AS SELECT …`. Both also work on a database that has the view already.
3. Run the file with `node`, which writes the migration's operations.
4. Run `prisma db migrate`. It creates the tables and the view in one transaction, and rolls back if the view doesn't match its declaration.

If the database has the view already and you don't use migrations there, run `prisma db sign`, which checks the view and records the contract.

`prisma db init` and `prisma db update` never create a view. They refuse before they change anything when a view is missing or different, and say how to go on. So `db init` alone can't build an empty database for a contract with a view; migrations can.

## Read the view

A view has every method that reads, in the ORM client and in the SQL query builder:

```ts
const customers = await db.orm.public.Customer.include('totals').all();
const big = await db.orm.public.CustomerTotals.where((t) => t.orders.gt(10n)).include('customer').all();
const rows = await db.query(db.sql.public.customer_totals.select('customer_id', 'orders').build());
```

Methods that write don't compile on a view, and fail before they reach the database when the types are bypassed. Write to the tables the view reads.

Prisma doesn't refresh a materialized view. Do it with raw SQL when you need to: `` await db.execute(db.raw.sql`REFRESH MATERIALIZED VIEW "public"."customer_totals"`.affectedCount().build()) ``.

## Change the view

**When its columns change,** change the declaration, run `prisma contract emit` and `prisma migration plan`. The migration has a step for the view, whose comment gives the SQL: drop the view and create it again, in one string. PostgreSQL's `CREATE OR REPLACE VIEW` can only add columns at the end. Dropping a view also drops its grants, and the indexes of a materialized view, and `db verify` checks neither, so create them again in the same step. If the database was right all along and only the declaration was wrong, delete the step.

**When only its SQL changes** and its columns stay the same, the contract stays the same too, so `migration plan` has nothing to plan. Put the SQL in the next migration you write, as a `rawSql` step of your own. To ship it alone, write a migration that starts and ends at the current contract:

1. Run `prisma migration new --name paid_orders_only --from <migration>`, with the name of the directory of your newest migration.
2. Write the SQL as a data transform with an `invariantId`. The id is how a database records that it has the change:

   ```ts
   import postgres from '@prisma/orm-postgres/runtime';
   import { contractFromJson } from '@prisma/orm-postgres/static';

   const db = postgres({ contract: contractFromJson<End>(endContract) });

   // in `operations`:
   this.dataTransform(this.endContract, 'paid-orders-only', {
     invariantId: 'paid-orders-only',
     run: () =>
       db.raw.sql`CREATE OR REPLACE VIEW "public"."customer_totals" AS
         SELECT customer_id, count(*) AS orders, sum(price) AS spent
         FROM "public"."order" WHERE price > 0 GROUP BY customer_id`
         .affectedCount()
         .build(),
   }),
   ```

   A materialized view has no `CREATE OR REPLACE`. Give `run` a list with one function for each statement: drop the view, create it, and create its indexes and grants again.
3. Run the file with `node`.
4. Add the id to the ref you deploy to, with `prisma migration ref invariant add production paid-orders-only`, and run `prisma db migrate --to production`. Without a ref that requires the id, `db migrate` reports the database as up to date and doesn't run the migration.

**When a table under the view changes,** PostgreSQL refuses to drop a column that a view reads, or to change its type. `db migrate` then fails, changes nothing, and names the views. In that migration, drop the view in a `rawSql` step before the change, and create it again in one after it.

## Remove the view

Take the model out of the contract. `migration plan` says that the view stays in the database, because Prisma never drops one. To drop it, add a `rawSql` step with `DROP VIEW` to the migration.

To replace a view with a table, change `view` to `table` and give the model a primary key. The migration then has a first step in which you drop the view.

## Move from `@@control(external)` or `@@control(observed)`

On 8.0 the way to read a view was a model declared as a table that Prisma doesn't manage. Such a contract still works. To declare the view as one, change `table` to `view`, remove `.id()` and foreign keys, and plan a migration. It drops nothing, and has a step whose comment gives SQL that keeps the view the database has.

An application on 8.0 can't read a contract that has a view; it says that a newer release of Prisma wrote the file. Upgrade every application that reads the contract first.

## See also

- [ADR 360](../architecture%20docs/adrs/ADR%20360%20-%20A%20database%20view%20is%20an%20entity%20of%20the%20SQL%20family%20that%20Prisma%20verifies%20and%20never%20changes.md): why views work this way, and how the contract stores them
- [Database views in the migration system](../architecture%20docs/subsystems/7.%20Migration%20System.md#database-views): what each command plans or refuses
