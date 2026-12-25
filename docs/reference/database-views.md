# Database views

Prisma 8 can read a model from a database view, plain or materialized. You declare the view's columns in your contract, and write the SQL that creates it in a migration. Prisma runs that SQL, checks that the database has the view with the columns you declared, and reads it like a table. It never creates, changes or drops a view with SQL of its own, and never writes rows through one.

- **Views work on PostgreSQL and SQLite.** MySQL and MariaDB refuse a contract that has one. The examples on this page are for PostgreSQL; [On SQLite](#on-sqlite) says what differs there.
- **You declare a view in a Prisma schema with `@@view`, or in a TypeScript contract with `.sql({ view: '…' })`.** Both say the same and store the same contract. An extension can have [a `@@view` of its own](#an-extension-with-a-view-attribute-of-its-own), which then wins in a Prisma schema.
- **Before you declare a view, upgrade every application that reads the contract.** Prisma 8.0 can't read a contract that has a view; it says that a newer release of Prisma wrote the file. Every application needs a release later than 8.0.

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

`customer` is optional because no foreign key guarantees that the customer exists; see [Relations](#relations). For a `view` block from a Prisma 7 schema, see [Move a view from a Prisma 7 schema](#move-a-view-from-a-prisma-7-schema).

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

**Give each field the type the view returns.** These differ from what you may expect:

| In the view's SQL | PostgreSQL returns | Declare |
| --- | --- | --- |
| `count(*)` | `bigint` | `BigInt`. To get a `number`, write `count(*)::int` in the SQL and declare `Int` |
| `sum(…)` over a `numeric` | `numeric` without precision | `Decimal` without arguments |
| `date_trunc('day', …)` or `max(…)` over a `timestamptz` | `timestamptz` without precision | `DateTime(precision: 6)`, in TypeScript `type.DateTime({ precision: 6 })`. A bare `DateTime` stands for `timestamptz(3)` |

If a type is wrong, `prisma db verify` names the type the view returns, and says to change either the field or the view's SQL.

**Prisma takes your word for what is optional and what is unique.** PostgreSQL doesn't record either for a view, so Prisma can't check them, and a mistake shows up in your results:

- A field that you declare as required, but that can be null, gives you `null` where the types promise a value. `spent` is optional because `sum()` gives null when every price is null. When you aren't sure, make the field optional.
- A unique key that isn't unique gives you one of several rows, from `whereUnique()` and through a one-to-one relation to the view. State a key only when the view's SQL guarantees it. `customerId` is unique because the view groups by exactly that column. A view needs no unique key to be read, or to include its relations.

### What a view can state

| | In a Prisma schema | In TypeScript |
| --- | --- | --- |
| That rows are unique, for `whereUnique()` and for a one-to-one relation to the view | `@unique` on a field, or `@@unique([…])` for several fields together | `.unique()` on a field, or `uniques` in `.attributes()` |
| A field | Every type a table's field can have, with `?`, `[]` and `@map` | Every type a table's field can have, with `.optional()`, `.many()` and `.column()` |
| Relations | `@relation` with `fields`, `references` and a name, and the list or single field on the other side | `rel.belongsTo`, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` |
| How a difference is treated | `@@control`, as below | `control` in `.sql()`, as below |

`external` and `observed` are the two control policies a view can have. A control policy says how far Prisma manages something in the database, and it creates or changes a view under neither. A default policy that you set for the whole contract doesn't apply to views.

- `external`, the default: `db verify` fails when the view is missing or different, and a migration has a step where you write its SQL.
- `observed`, for a view that someone else owns and may change: a difference is only a warning, and migrations leave its SQL to its owner. `prisma db verify` lists such a view, and `prisma db verify --schema-only` says what differs.

Say another team owns a view of the totals for each year and region. Two fields identify its rows together:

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
- a table: `table` beside `view` in `.sql()`
- an index or a check: `@@index` and `@@check`, or `indexes` and `checks` in `.sql()`
- a foreign key: `onDelete`, `onUpdate`, `map` and `index` in `@relation`, or `foreignKeys` in `.sql()` and `.sql({ fk })` on a relation
- a default or a generated value, also from a type such as `temporal.UpdatedAt`
- a name for a unique key
- inheritance, with `@@discriminator` or `@@base`
- row-level security, or what an extension attaches to a table

`prisma contract emit`, or any code that loads the contract, refuses all of them and says what to write instead. For a Prisma schema your editor shows the same where you wrote it. TypeScript reports most of them where you pass the model to `defineContract`. A view can't have the name of a table or another view of the same PostgreSQL schema either.

### Relations

A relation to or from a view never has a foreign key, so nothing guarantees the related row. Make a relation to one row optional, with `?` in a Prisma schema or `optional: true` in TypeScript, unless you know that the row is always there. An include of one row gives `null` when the row is missing, and never leaves out the row you asked for: a customer without orders is there, with `totals: null`.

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

A many-to-many relation goes through a junction, a model whose rows link the two others. The junction has to be a table, with a relation to each side. Its `@@id` has exactly the fields of the two relations. The relation to the view is optional, because the view can lose a row that the junction still names. A list leaves such a row out:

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

When the model has another relation to the same view, the many-to-many relation needs a name. Say a customer can follow the totals of other customers. `Customer` has `totals` already, so `followed` gets a name, and so does the relation from the junction to the customer who follows:

```prisma
model Customer {
  // …
  totals   CustomerTotals?
  followed CustomerTotals[] @relation("Followed")
}

model Following {
  followerId Int
  customerId Int
  follower   Customer        @relation("Followed", fields: [followerId], references: [id])
  totals     CustomerTotals? @relation(fields: [customerId], references: [customerId])

  @@id([followerId, customerId])
}
```

`Following.totals` needs no name, because only the side that refers to the model with the list has to say which list it belongs to. Without the name, `followed` would match the relation `CustomerTotals.customer`, as `totals` does, and hold the customer's own row. `contract emit` refuses that for a view.

#### In TypeScript

`rel.hasMany`, `rel.hasOne` and `rel.manyToMany` join on the primary key of the model that has them, or for a view on its unique key, if it has exactly one and that key is one field. Name other fields in `localFields`. You need it in three cases.

**The model is read from a view that has no unique key, several, or one of several fields.** With the fields `year` and `region` in `Order`, this relation of `RegionTotals` gives the orders of each row:

```ts
orders: rel.hasMany(Order, { by: ['year', 'region'], localFields: ['year', 'region'] })
```

`by` names fields of the other model, and `localFields` those of this one, in the same order. A single field needs no list.

**The model is read from a view, and the other model refers to it by another field than its unique key.** Say `CustomerTotals` also had a `regionId`, and `Order` one too. Then `rel.hasMany(Order, { by: 'regionId' })` alone would compare the region's id with `customerId` and give wrong rows. Write `localFields: 'regionId'` beside it.

**The model is a table, and the view refers to it by another field than its primary key.** Say `Customer` had a unique `email`, and `CustomerTotals` had it instead of the id, as the unique field `customerEmail`, with `rel.belongsTo(Customer, { from: 'customerEmail', to: 'email', optional: true })`. The other side, in `Customer`, is then:

```ts
totals: rel.hasOne(CustomerTotals, { by: 'customerEmail', localFields: 'email' })
```

When you declare both sides of a relation, they have to join on the same fields. Here `by` in `Customer` and `from` in `CustomerTotals` both name `customerEmail`, so Prisma takes them for two sides of one relation. Without `localFields`, `Customer` would join on its `id` while the view refers to `email`. Such a contract is refused, with the fields to write.

A view can always include its relations, with one exception. Where [the capabilities your contract lists](capabilities.md) don't allow an include in one query, Prisma loads it with a second query, and a relation can't join on a column whose values the database doesn't compare for equality, such as `json` in PostgreSQL. The include then fails with [`ORM.ROW_IDENTITY_MISSING`](error-reference.md). `jsonb` works.

For a many-to-many relation, `through` is the junction, which has to be a table. If it has relations or foreign keys to the two models, this relation has to agree with them.

| Option | Fields of | Without it |
| --- | --- | --- |
| `from` | The junction: those that refer to this model | Required |
| `to` | The junction: those that refer to the other model | Required |
| `localFields` | This model: those that `from` refers to | Its primary key, or for a view its unique key, if it has exactly one and that is one field |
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

## Create the view

Prisma leaves a step for your SQL in the migration:

1. Run `prisma migration plan --name customer_totals`. The migration has the table changes, and at the end one step for each new view that isn't `observed`, with `placeholder('the SQL of view "public"."customer_totals"')` and a comment that has the statement to use. `db migrate` refuses the migration while a `placeholder(...)` is left.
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

`prisma db init` and `prisma db update` never create a view. When a view is missing or different, they refuse before they change anything and say how to go on, or only warn if the view is `observed`. A development database that you keep up to date with `db update` therefore needs the view first, created with your own SQL. If the view reads a table that is new too, declare the table and run `db update`, create the view, and then declare the view. And `db init` alone can't build an empty database for a contract with an `external` view; migrations can.

## Read the view

A view has every method that reads, in the ORM client and in the SQL query builder. The ORM client uses the names of the fields, and the query builder those of the columns. With a Prisma schema, pass the emitted contract to the client:

```ts
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract.d.ts';
import contractJson from './contract.json' with { type: 'json' };

const db = postgres({
  contract: contractFromJson<Contract>(contractJson),
  url: process.env['DATABASE_URL']!,
});
```

With `contract.ts` you can pass the contract itself:

```ts
import postgres from '@prisma/orm-postgres/runtime';
import { contract } from './contract.ts';

const db = postgres({ contract, url: process.env['DATABASE_URL']! });
```

The queries are the same with both:

```ts
const customers = await db.orm.public.Customer.include('totals').all();
const big = await db.orm.public.CustomerTotals.where((t) => t.orders.gt(10n)).include('customer').all();
const rows = await db.query(db.sql.public.customer_totals.select('customer_id', 'orders').build());
```

Methods that write, such as `create`, `updateAll` and `deleteAll`, or `insert` in the SQL query builder, don't compile on a view. If you bypass the types, they throw before any SQL is sent. Write to the tables the view reads.

Prisma doesn't refresh a materialized view. Do it with raw SQL when you need to: `` await db.execute(db.raw.sql`REFRESH MATERIALIZED VIEW "public"."customer_totals"`.affectedCount().build()) ``.

## Change the view

### Its columns change

This is for a column that is added, removed or renamed, or gets another type. A change to what is optional or unique alone needs nothing from the view. Plan and run its migration all the same: it has no steps, and records the new contract in the database.

Change the declaration, then run `prisma contract emit` and `prisma migration plan`. For a view that is `observed` the migration has no step: whoever owns the view changes it. For another view it has a step with a `placeholder(...)`. Replace the placeholder with the statements from the comment above it, completed with your `SELECT`. They drop the view and create it again, because `CREATE OR REPLACE VIEW` can change a view's columns only by adding some at the end. If you only add columns at the end, use `CREATE OR REPLACE VIEW` here, which keeps the grants. Here `orders` becomes an `int`:

```ts
sql: `DROP VIEW "public"."customer_totals";
  CREATE VIEW "public"."customer_totals" AS
  SELECT customer_id, count(*)::int AS orders, sum(price) AS spent
  FROM "public"."order" GROUP BY customer_id`,
```

- Dropping a view also drops its grants, and the indexes of a materialized view. `db verify` checks neither, so create them again in the same string.
- If another view reads this one, drop that view in the same string first, and create it again last.
- Keep the step even if your own database already has the changed view: a new database is built from the migrations. Delete it only if the SQL in an earlier migration already gives the view these columns, for example when you had declared a type wrongly.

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
4. Run `prisma migration ref set production <migration>`, with the directory name that you gave to `--from` in step 1. It makes the ref, or moves the one you have. If the ref was at an older migration, the next deploy applies every migration up to the newest one too, so move it only when they may all go out.
5. Run `prisma migration ref invariant add production skip-refunds`, and commit the ref with the migration. If you deploy to other refs as well, such as one for staging, do steps 4 and 5 for each: a database whose ref doesn't require the invariant keeps the old SQL.
6. Run `prisma db migrate --to production`, on your own database too. `--to` names the ref; it doesn't decide which database is changed.

From then on:

- **A new database,** as tests and CI build one, always needs `prisma db migrate --to production`. A plain `db migrate` builds it with the old SQL, and neither it nor `db verify` says so.
- **A database that exists** has to run it once before the next migration that changes the contract. After that, a plain `db migrate` is enough again.
- **A database that got a later contract without this change** keeps the old SQL, and `db migrate --to production` refuses it with `MIGRATION.NO_INVARIANT_PATH`. Build a test database again. For one that you can't, the error says how to write the change as another migration.
- **After each later migration,** move the ref with `prisma migration ref set production <migration>`. It keeps the invariants.

### A table under the view changes

- **A column or a table is renamed.** The view follows, and you need no step. Plan it with `--rename`, as in `prisma migration plan --rename Order.price:Order.amount`.
- **A column that the view reads is dropped, or gets another type.** PostgreSQL refuses that while the view exists. `db migrate` then fails, changes nothing, and names the views. In that migration, add a [step of your own](#write-a-step-of-your-own) that drops the view before the change, and one that creates it again after the change. If the view's declaration changes in the same migration, `migration plan` has already put a step for the view at the end: leave the `DROP VIEW` out of that one, and create the view in it.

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
- `operationClass` says what the step can do to your data. `widening` is right for a step that changes or drops a view, because its rows can always be computed again. One that only creates a view can be `additive`.
- Leave `postcheck` empty. Prisma skips a step whose postchecks hold already, and a check that the view exists holds for the old view, so its replacement would be skipped.

## Remove the view

Take the model out of the contract, and the relations of other models to it. The view stays in the database, because Prisma never drops one. For a view that isn't `observed`, `migration plan` says so. To drop it, add a [step of your own](#write-a-step-of-your-own) to the migration, with `DROP VIEW`, or `DROP MATERIALIZED VIEW` for a materialized one. Then run the file with `node`, and `prisma db migrate`.

To replace a view with a table, remove `@@view`, or change `view` to `table`, and give the model a primary key. The migration then has a first step in which you drop the view.

## On SQLite

A view is declared, created, read and removed in the same way, with the packages of `@prisma/orm-sqlite`. The contract lists the capabilities of SQLite, as any does: `+sqlite3_39` and `+sqliteDriver` in the `capabilities` block of a Prisma schema, or `[...sqlite3_39, ...sqliteDriver]` in TypeScript. A view needs none of its own. Names have no schema, a step's `target` is `{ id: 'sqlite' }`, and there are no materialized views. The model of the example is:

```prisma
model CustomerTotals {
  customerId Int       @unique @map("customer_id")
  orders     BigInt
  spent      Float?
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
  @@view
}
```

and its view:

```sql
CREATE VIEW IF NOT EXISTS "customer_totals" AS
  SELECT customer_id, cast(count(*) AS integer) AS orders, cast(sum(price) AS real) AS spent
  FROM "order" GROUP BY customer_id
```

**A total of a `Decimal` field is a `Float`.** SQLite stores a `Decimal` as text, and `sum()` gives a floating-point number. So `spent` is a `Float`. Without the cast, a `Decimal` passes `db verify` and fails when it is read. `min()`, `max()` and comparisons take the text character by character, where `9.50` is more than `10.10`. Convert the column first: `max(cast(price AS real))`.

The rest of this section is what else differs.

### Types that SQLite doesn't report

SQLite knows the type of a view's column only when the view passes on a column of a table. For anything computed, such as `count(*)`, `sum(price)` or `max(paid_at)`, it reports none. **Prisma then checks only that the column exists.** `prisma db verify` still passes, and lists the view as a warning, without saying why:

```text
⚠ Schema warnings
└─ ⚠ database/customer_totals
```

`prisma db verify --schema-only` gives the explanation:

```text
mismatch: database/customer_totals. SQLite reports no type for "orders", so Prisma checked only that it exists. To have its type checked, cast in the view's SQL what already gives such values, because a cast converts others: cast(<expression> as integer) for "orders".
```

Despite its first word this is no mismatch: the check passed, and the line says what it couldn't compare. `prisma db sign` prints neither, so it signs such a database without saying so.

With a cast SQLite reports a type, and both commands compare it, except for `BLOB`, as said below. A cast also converts every value that isn't of that type, so use it where the expression already gives such values:

| The field | In the view's SQL |
| --- | --- |
| `Int`, `BigInt`, `Boolean` | `cast(count(*) AS integer)` |
| `Float`, also for a total of a `Decimal` | `cast(sum(price) AS real)` |
| `String` | `cast(max(name) AS text)` |
| `Bytes` | `cast(<expression> AS blob)` |
| `Decimal` | `cast(<expression> AS text)`, only for a `Decimal` that is stored as text, as Prisma 8 stores it, and that the view passes on unchanged, as in `coalesce(price, '0')`. A cast of a calculation, or of a number in a `DECIMAL` column such as Prisma 7 creates, would give digits that look exact and aren't. Declare those as `Float` |
| `DateTime`, `Json` and the other date and time types | No cast. Prisma can read values, such as the milliseconds Prisma 7 stored, that a cast to text would make unreadable. So it doesn't check the type of a computed column, and doesn't warn. When the view passes on a table's column of another type, such as `DATETIME`, `db verify` fails. Write `+paid_at` in the view: that is an expression, so SQLite reports no type, and the values stay the same. SQLite then uses no index of the table for a filter on that column |

There is also no warning for an `observed` view, because somebody else writes its SQL, and none for a list or a field of type `Raw`.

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
- **A change that SQLite doesn't refuse.** SQLite drops a table under a view without an error, and the view then fails when somebody reads it. A new column can break a view too, when the view uses its name without saying which table it means: write `"order".note` and not `note` in a view with a join or a subquery. In a subquery the name can also begin to mean the new column, which gives other values and no error. Prisma checks for that at the end of the run, and rolls back when a view that the contract declares can no longer be read. Drop the view before the change, and create it after with SQL that fits.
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

A contract that lists the capabilities of `sqlite3_38` or `sqlite3_39` loads an include in one query. Without those capabilities Prisma loads each relation with a query of its own, and gives the same rows.

## Move from a table that Prisma doesn't manage

In Prisma 8.0 the way to read a view was a model declared as a table, with the policy `external` or `observed`. The client still reads such a model. With `observed`, `db verify` only warns about it; with `external` it fails, because it finds no table of that name. To declare the model as read from a view:

1. Add `@@view`, or in TypeScript change `table` to `view`. State a unique key in place of the primary key, and remove what describes a foreign key.
2. Run `prisma contract emit` and `prisma migration plan`. The plan drops nothing.
3. If the view isn't `observed`, the migration has a step for it. Complete the statement in its comment with the view's SQL. An empty database gets the view. In one that has it, `CREATE OR REPLACE VIEW` gives a plain view this SQL, and `IF NOT EXISTS` leaves a materialized one as it is.
4. Run the file with `node`, and then `prisma db migrate`.

## Move a view from a Prisma 7 schema

A Prisma 8 schema has no `view` block. Change yours like this:

1. Write `model` instead of `view`, and add `@@view`. Keep the names of the fields, `@map` and `@@map`.
2. Give each field its Prisma 8 type. There is no `@db.…`: write the type itself. A bare `DateTime` was a `timestamp(3)` in Prisma 7 and is a `timestamptz(3)` in Prisma 8. For a `timestamp(3)`, write `DateTime(storage: timestamp)`. `prisma db verify` tells you when a type is wrong.
3. Keep `@unique` and `@@unique`, without a name for the key. Remove `@default` and `@updatedAt`, and in `@relation` everything but the name, `fields` and `references`. `prisma contract emit` names whatever else [a view can't state](#what-a-view-can-state).
4. For a materialized view, look up its indexes in the database. A Prisma 7 schema couldn't state them, so write them in the SQL of the [migration that creates the view](#create-the-view).

## Move a contract from TypeScript to a Prisma schema

`prisma contract print` writes a contract as a Prisma schema, views included. It refuses a contract with something that a schema can't say, and the error says what to change, or to keep the contract in TypeScript. A schema names the fields of a relation once, so it refuses a many-to-many relation to or from a view in these cases:

- The junction has no relation to one of the two sides, or several to the other model that could each be meant.
- The other model is a table, and the junction doesn't refer to its primary key.
- The relation joins other fields than the junction's own relations do, or names them in another order.
- The primary key of the junction isn't exactly the fields of its two relations.

It also refuses a `rel.hasMany` or `rel.hasOne` when the other model has no `rel.belongsTo` back that names the same fields in the same order. And it refuses two such relations that join the same fields of a view.

## An extension with a `@@view` attribute of its own

An extension may have had a `@@view` before Prisma added this one. In a project with such an extension, `@@view` keeps the extension's meaning, so a Prisma schema there can't declare a database view. A TypeScript contract can, and `prisma contract print` refuses to write that contract as a Prisma schema. (If the extension stores entries of a kind named `view` in the contract, Prisma refuses them.)

If your `prisma.config.ts` calls `defineConfig` from one of Prisma's database packages, such as `@prisma/orm-postgres/config`, you have nothing to do. With another config, the commands work but the editor may not: it shows no errors, completions, hover texts or colours for the schema, and the language server reports `Duplicate attribute spec registration for "view"`. That happens when the config lists `family`, `target` and `adapter` itself, or comes from the `defineConfig` of another database package that doesn't call `sqlFamilyFor`. In your own config, call it to let the extension's attribute win in the editor too:

```ts
import sql, { sqlFamilyFor } from '@prisma/orm-family-sql/family/control';

// where the config has `family: sql` and `extensions: [acme]`
family: sqlFamilyFor(sql, [acme]),
```

If the commands fail too, with `Duplicate authoring attributeSpecs entry "model.view"`, the same change repairs them. That happens with an extension that registers the attribute only in `authoring.attributeSpecs`.

## See also

- [ADR 360](../architecture%20docs/adrs/ADR%20360%20-%20A%20database%20view%20is%20an%20entity%20of%20the%20SQL%20family%20that%20Prisma%20verifies%20and%20never%20changes.md): why views work this way, and how the contract stores them
- [Database views in the migration system](../architecture%20docs/subsystems/7.%20Migration%20System.md#database-views): what each command plans or refuses
