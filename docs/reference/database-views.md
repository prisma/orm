# Database views

Prisma 8 can read a model from a database view, plain or materialized. You declare the view's columns in your contract, and write the SQL that creates it in a migration. Prisma runs that SQL, checks that the database has the view with the columns you declared, and reads it like a table. It never writes SQL that creates, changes or drops a view, and never writes rows through one.

- **Views work on PostgreSQL.** SQLite, MySQL and MariaDB refuse a contract that has one.
- **You declare a view in a Prisma schema with `@@view`, or in a TypeScript contract with `.sql({ view: '…' })`.** Both say the same and store the same contract. An extension can have [a `@@view` of its own](#an-extension-with-a-view-attribute-of-its-own), which then wins in a Prisma schema.
- **Upgrade every application that reads the contract first.** Prisma 8.0 can't read a contract that has a view; it says that a newer release of Prisma wrote the file.

## Declare a view

Say you have customers and their orders, and want the number of orders and the total for each customer. The view will be:

```sql
CREATE VIEW customer_totals AS
  SELECT customer_id, count(*) AS orders, sum(price) AS spent
  FROM "order" GROUP BY customer_id;
```

A plain and a materialized view are declared in the same way.

### In a Prisma schema

A model with `@@view` is read from a view. `@@map` names the view; without it, the view has the name of the model.

```prisma
model Customer {
  id     Int             @id
  name   String
  totals CustomerTotals?

  @@map("customer")
}

model Order {
  id         Int      @id
  customerId Int      @map("customer_id")
  price      Decimal?

  @@map("order")
}

model CustomerTotals {
  customerId Int       @unique @map("customer_id")
  orders     BigInt
  spent      Decimal?
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
  @@view
}
```

In Prisma 7 you wrote `view CustomerTotals { … }`. Write `model` instead of `view`, and add `@@view`.

### In TypeScript

A model with `.sql({ view: '…' })` is read from the view of that name. `view` stands where `table` stands for a model stored in a table:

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

### What to write in the fields

Run `prisma contract emit` when you have declared the view. `prisma contract infer` and `prisma db schema` don't show views yet, so you write the fields by hand.

**Give each field the type the view returns.** In PostgreSQL `count(*)` is a `bigint`, so `orders` is a `BigInt`; to get a `number`, cast it in the view's SQL (`count(*)::int`) and declare an `Int`. `sum()` over a `numeric` column returns a `numeric` without precision, so `spent` is a `Decimal` without arguments. A bare `DateTime` stands for a `timestamptz(3)`; for a column without a precision, such as the result of `date_trunc`, write `DateTime(precision: 6)`. If a type is wrong, `prisma db verify` names the type the view returns, and says to change either the field or the view's SQL.

**Prisma takes your word for what is optional and what is unique.** No database records either for a view, so nothing checks them, and a mistake shows up in your results:

- A field that you declare as required, but that can be null, gives you `null` where the types promise a value. `spent` is optional because `sum()` gives null when every price is null. When you aren't sure, make the field optional.
- A unique key that isn't unique gives you one of several rows, and can attach the rows of an include to the wrong parent. State a key only when the view's SQL guarantees it. `customerId` is unique because the view groups by exactly that column.

### What a view can state

| | In a Prisma schema | In TypeScript |
| --- | --- | --- |
| A row's identity | `@unique` on a field, or `@@unique([…])` for several fields together | `.unique()` on a field, or `uniques` in `.attributes()` |
| A field | Every type a table's field can have, with `?`, `[]` and `@map` | Every type a table's field can have, with `.optional()`, `.many()` and `.column()` |
| Relations | `@relation` with `fields` and `references`, a list, and a name | `rel.belongsTo`, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` |
| How strictly it is checked | `@@control(external)` or `@@control(observed)` | `control: 'external'` or `'observed'` in `.sql()` |

`external` is the default: `db verify` fails when the view is missing or different. `observed` is for a view that someone else may change: a difference is only a warning, and migrations leave no step for the view. The default control policy of the contract doesn't apply to a view.

A view of the totals for each year and region, which another team owns, uses the last two:

```prisma
model RegionTotals {
  year   Int
  region String
  spent  Decimal?

  @@unique([year, region])
  @@map("region_totals")
  @@view
  @@control(observed)
}
```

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

- a primary key: write `@unique` or `.unique()` instead
- an index, a check, or a foreign key: in a Prisma schema `@@index`, `@@check`, and `onDelete`, `onUpdate`, `map` and `index` in `@relation`; in TypeScript `indexes`, `checks` and `foreignKeys` in `.sql()`, and `.sql({ fk })` on a relation
- a default or a generated value, also from a type such as `temporal.UpdatedAt`
- a name for a unique key
- inheritance: `@@discriminator` and `@@base`
- row-level security, or what an extension attaches to a table

`contract emit` refuses all of them and says what to write instead. In a Prisma schema your editor shows the same at the place. TypeScript reports most of them where you pass the model to `defineContract`. A view can't have the name of a table or another view of the same PostgreSQL schema either.

### Relations

A relation to or from a view never has a foreign key, so nothing guarantees the related row. Make a relation to one row optional, with `?` or `optional: true`, unless you know that the row is always there. An include of one row gives `null` when the row is missing, and never leaves out the row you asked for.

#### In a Prisma schema

Relations are written as between tables: one side has `fields` and `references`, which name the fields that both sides join on. Nothing checks that the fields in `references` identify one row of a view. If they don't, a relation to one row gives you one of several. Say `Order` has the fields `year` and `region` too. Then `RegionTotals` gets the orders of each row like this:

```prisma
model Order {
  // …
  year   Int
  region String
  totals RegionTotals? @relation(fields: [year, region], references: [year, region])
}

model RegionTotals {
  // …
  orders Order[]
}
```

A many-to-many relation goes through a junction, a model whose rows link the two others. The junction has to be a table, with a relation to each side. Its `@@id` has exactly the fields of the two relations:

```prisma
model Customer {
  // …
  regions RegionTotals[]
}

model CustomerRegion {
  customerId Int
  year       Int
  region     String
  customer   Customer      @relation(fields: [customerId], references: [id])
  totals     RegionTotals? @relation(fields: [year, region], references: [year, region])

  @@id([customerId, year, region])
}
```

#### In TypeScript

`rel.hasMany`, `rel.hasOne` and `rel.manyToMany` join on the primary key of the model that has them. A view has none. When it has exactly one unique key, on one field, they join on that field. Otherwise name the fields in `localFields`. With `year` and `region` in `Order`, this relation of `RegionTotals` gives the orders of each row:

```ts
orders: rel.hasMany(Order, { by: ['year', 'region'], localFields: ['year', 'region'] })
```

`by` names fields of the other model, and `localFields` those of this one, in the same order. A single field needs no list.

A table needs `localFields` too when the view refers to it by another field than its primary key. Say `CustomerTotals` had the customer's e-mail address instead of the id, as the unique field `customerEmail`, with `rel.belongsTo(Customer, { from: 'customerEmail', to: 'email', optional: true })`. The other side, in `Customer`, is then:

```ts
totals: rel.hasOne(CustomerTotals, { by: 'customerEmail', localFields: 'email' })
```

When you declare both sides of a relation, they have to join on the same fields. The build refuses the relation if they don't.

For a many-to-many relation, `through` is the junction, which has to be a table. `from` and `to` name its fields, `localFields` the fields of this model that `from` refers to, and `targetFields` the fields of the other model that `to` refers to:

```ts
// CustomerRegion is a table with customerId, year and region
regions: rel.manyToMany(RegionTotals, {
  through: CustomerRegion,
  from: 'customerId',
  to: ['year', 'region'],
  targetFields: ['year', 'region'],
})
```

### An extension with a `@@view` attribute of its own

An extension may have had a `@@view` before Prisma added this one. In a project with such an extension, `@@view` keeps the extension's meaning, so a Prisma schema there can't declare a database view. A TypeScript contract can. An error at `@@view` names the extension.

This works in a config made with `defineConfig` from your database package. If you compose the config from the packages behind it, `contract emit` names the two packages that clash. Then set `family: sqlFamilyFor(sql, extensions)`, with `sqlFamilyFor` from `@prisma/orm-family-sql/family/control`.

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

A view has every method that reads, in the ORM client and in the SQL query builder. With a contract in TypeScript you can pass the contract itself to the client. With a Prisma schema, pass the emitted `contract.json`, as for any model:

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

This is for a column that is added, removed or renamed, or gets another type. A change to what is optional or unique alone needs nothing from the database, and its migration has no steps.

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

To replace a view with a table, remove `@@view`, or change `view` to `table`, and give the model a primary key. The migration then has a first step in which you drop the view.

## Move from a table that Prisma doesn't manage

In Prisma 8.0 the way to read a view was a model declared as a table that Prisma doesn't manage, with `@@control(external)` or `@@control(observed)`, or the same `control` in TypeScript. The client still reads such a model. With `observed`, `db verify` only warns about it; with `external` it fails, because it finds no table of that name. To declare the model as read from a view, add `@@view`, or change `table` to `view`. Replace the primary key with a unique key, remove what describes a foreign key, and plan a migration. It drops nothing. Unless the view is `observed`, it has a step whose comment gives the statement that keeps the view the database has.

## Move a contract from TypeScript to a Prisma schema

`prisma contract print` writes a contract as a Prisma schema, views included. It refuses a contract with something that a schema can't say. For a view that is a many-to-many relation whose junction has no relation to each side, or whose `to` and `targetFields` are in another order than the junction's own relation has them.

## See also

- [ADR 360](../architecture%20docs/adrs/ADR%20360%20-%20A%20database%20view%20is%20an%20entity%20of%20the%20SQL%20family%20that%20Prisma%20verifies%20and%20never%20changes.md): why views work this way, and how the contract stores them
- [Database views in the migration system](../architecture%20docs/subsystems/7.%20Migration%20System.md#database-views): what each command plans or refuses
