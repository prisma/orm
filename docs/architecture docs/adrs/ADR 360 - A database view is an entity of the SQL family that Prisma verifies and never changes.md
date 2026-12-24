# ADR 360 — A database view is an entity of the SQL family that Prisma verifies and never changes

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** Contract & Schema, SQL family
**Amends:** [ADR 221](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md) (the SQL family has another built-in kind), [ADR 224 on control policy](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md) (a view always stores its policy), [ADR 250](ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md) (when an optional relation is accepted) and [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) (what version 2 of a contract holds)

## At a glance

A database has a table of customers and a view that sums their orders. `price` is a `numeric` column:

```sql
CREATE VIEW customer_totals AS
  SELECT customer_id, count(*) AS orders, sum(price) AS spent FROM "order" GROUP BY customer_id;
```

The application declares a model that is read from the view:

```prisma
model Totals {
  customerId Int       @unique @map("customer_id")
  orders     BigInt
  spent      Decimal?
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
  @@view
}
```

The contract stores the view beside the tables, under its own kind:

```jsonc
"entries": {
  "table": { "customer": { "...": "..." } },
  "view": {
    "customer_totals": {
      "columns": {
        "customer_id": { "dataType": "pg/int4", "codecId": "pg/int4@1", "nullable": false },
        "orders": { "dataType": "pg/int8", "codecId": "pg/int8@1", "nullable": false },
        "spent": { "dataType": "pg/numeric", "codecId": "pg/numeric-bignumber@1", "nullable": true }
      },
      "uniqueKeys": [{ "columns": ["customer_id"] }],
      "control": "external"
    }
  }
}
```

and the model says that it is read from a view, where a model stored in a table has `table`:

```jsonc
"storage": { "view": "customer_totals", "namespaceId": "public", "fields": { "...": "..." } }
```

- **The author decides what is optional.** `spent` is, because `sum` gives null when every price is null. `orders` isn't, because `count` never does. `customerId` isn't either, because every order has a customer. The database confirms none of this.
- **`customer` is a relation without a foreign key.** A view can't have one, so nothing guarantees the customer, and the author made the relation optional.
- **`control` is written although the author wrote no policy.** `external` is what a view gets: someone else creates it. Decision 5 has the other value.

Queries read the model like any other. It has no methods that write, in the types or at run time, neither in the ORM client nor in the SQL query builder. Prisma never creates, changes or drops the view.

`db verify` and `db sign` check that the view exists, that it is a view, and that it has every declared column with the declared type. They compare a type's parameters, such as the precision of a `numeric`, only where the author states them. They don't compare nullability, unique keys or relations.

[The data contract page](../subsystems/1.%20Data%20Contract.md) says how much of this the current release does.

## Decision

1. **A model is marked as read from a view: `@@view` in a Prisma schema, and `view` where `table` stands in TypeScript (`.sql({ view: 'customer_totals' })`).** `@@map` and `@@control` already say how a model is stored, so this belongs beside them, not in a declaration of its own.
2. **The SQL family owns the entity kind `view`.** It is built in beside `table`, not contributed by a target or an extension.
3. **A view states nothing Prisma would create, enforce or write.** The table below says what it may state. A property that isn't allowed yet is refused.
4. **A view's nullability, unique keys and relations are the author's word.** Prisma doesn't compare them with the database, because no database records all of them for every view. The unique keys are stored as `uniqueKeys`, not as `uniques`, which on a table are constraints the database has. The author can't make everything required: in a one-to-one relation, the model that the other one refers to always has an optional field. `Customer` could have a field `totals Totals?`, but not `totals Totals`, because a customer may have no row in the view. That holds between tables too.
5. **`control` is always stored, as `external` or `observed`.** Under `external` a difference makes `db verify` fail, and under `observed` it is a warning ([ADR 224](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)). It is `external` unless the author writes `observed` on the view. The contract's default policy never applies to a view ([why](#why)).
6. **A type parameter the author didn't state is left out, never filled in with a default.** `Decimal` is stored as a `numeric` without parameters, and `Decimal(precision: 10, scale: 2)` with both. The members of an enum are not a default, so they are always stored. MySQL keeps them in the type of the column, as `enum('open','done')`, and there they are type parameters, on a view as on a table.
7. **A plain and a materialized view are the same kind.** Nothing Prisma does with them differs.
8. **A to-one relation without a foreign key may be optional over required fields.** The rule is about the foreign key, not about the view, so it holds between two tables as well: `rel.belongsTo(User, { from: 'authorId', to: 'id', optional: true })` in TypeScript, with no foreign key declared. In a Prisma schema a relation between two tables always has a foreign key, so there only a relation to or from a view can be optional in this way. A relation with a foreign key follows its fields. A required relation over an optional field is refused everywhere.
9. **A contract with a view is written in format version 2. So is one with an optional many-to-one relation over required fields, without a foreign key, between two of its own models.** Two similar relations don't count, because version 1 already allows them to be optional: one to a model in an extension's contract, and the side of a one-to-one relation that decision 4 describes. Every other contract stays in version 1 and keeps its hashes.
10. **A target that doesn't support views refuses a contract that has one.** It does so in `createNamespace`, the function that every SQL target provides for making the namespaces of a contract, such as `sqliteCreateNamespace`. That function runs when a contract is built and when it is read, so both refuse. The database having views is not enough: the target must also be able to verify them.

What a view may state:

| | Allowed | Refused |
| --- | --- | --- |
| The view | Its columns, unique keys, relations, and the policy `external` or `observed` | A primary key, indexes, checks, foreign keys, row policies, any other policy |
| A column | Its type, its nullability, and for an enum its value set, the stored list of the enum's values | A default, in the database or in the client, and a policy of its own |
| A field | Every type a table's field can have: scalars, enums, native enums, lists, value objects, and types Prisma doesn't know | A check constraint, which a table's enum or list can have |
| The model | | A discriminator, a base model, variants |

Three rules concern the rest of the contract:

- A foreign key can't reference a view.
- A view can't be the junction of a many-to-many relation, the table that links the two sides, because connecting two rows writes to it.
- A table and a view of one namespace can't share a name.

## Why

**Why the SQL family owns it.** An extension or a target can add an entity that stands beside the models, such as a role or a row policy, or an attribute in the Prisma schema that adds one, such as `@@rls`. A view is what a model is read from. Which storage a model may name, how a query finds its columns and whether the client offers methods that write belong to the SQL family and its ORM client. An extension can add methods for reading, but it can change none of these. PostgreSQL, SQLite, MySQL and MariaDB all have views, so a target would not be the place either.

**Why it is not a table with a mark.** With a mark, the code that reads would not change, which is cheaper. But code that forgets the mark treats the view as a table. The migration planner could then plan `DROP TABLE` or a new column for it, and only the control policy would stand in the way. With a kind of its own, code that forgets views doesn't see them. A query then fails with an error, or a check skips the view, which is a gap that can be closed. The mark could cost data.

**Why the author's word is accepted.** A one-to-one relation needs a unique key on one side, and people join totals to a model through such a relation. PostgreSQL reports every column of a view as nullable. If only facts the database confirms were accepted, every field would be optional and no view could have a one-to-one relation. When the statement is wrong, a query returns null in a field typed as required, or one of several rows. So the advice to authors is to make a field or relation optional when they aren't sure.

**Why the contract's default policy doesn't apply.** Under the policy `managed`, Prisma creates and changes an object, and an object without a policy is `managed` when the contract has no default. If a view's policy could be missing, any code that forgets this special case would take the view for `managed`, and might change it. So the policy is always in the entry.

It could have been copied there from the contract's default. But the default can come from the config, which is applied after the contract is built and hashed. Changing the default would then change the storage hash. And a view that says `observed` would no longer show whether its author wrote that. A Postgres role stores its policy for the same reason. The price is that an author who wants `observed` for all views writes it on each of them.

A view marked `observed` stays `observed` also when the contract's default is `external`. For every other object, an `external` default overrides the object's own policy, so that Prisma never changes it ([ADR 224](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)). A view needs no such protection, because Prisma changes it under neither policy.

**Why unstated type parameters are left out.** With a default filled in, verification would refuse most views with totals. The sum of a `numeric` column is a `numeric` without parameters. But in a Prisma 7 schema, which Prisma 8 accepts too ([ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)), a bare `Decimal` on a table stands for `numeric(65,30)`, because that is what Prisma 7 creates. Prisma creates no view, so the same default there would claim something that nobody said.

**Why an optional relation needs no foreign key.** A foreign key on required columns guarantees the related row, so "optional" would contradict it. Without one the row can be missing whatever the columns are, so the author has to be able to say so, and an include then gives the row or null.

**Why format version 2.** A release that reads only version 1 refuses both kinds of content in any case. In a version 1 file it would report them as mistakes in the contract, which sends the user looking for an error that isn't there. For a version 2 file it says that a newer release wrote it, and to upgrade. [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) has the rules.

## The normal form

The storage hash covers a view's entry in this form, which can't change within a major ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)):

- `control` is kept, also when it is `external`.
- An empty `uniqueKeys` is left out, and so is an empty `view` slot of a namespace.
- In a column, `many: false` and an empty `typeParams` are left out, as on a table.
- The columns within a unique key are ordered: a key on `[region, customer_id]` is stored as `[customer_id, region]`. On a table the order means something, because the database builds an index in that order. On a view the key only says that rows are unique, so swapping its columns changes nothing in the database, and must not change the hash or ask for a migration.
- Names are compared by their UTF-16 code units, so the order doesn't depend on a locale.
- The keys are ordered in the same way, by the canonical JSON of each key: `[customer_id]` comes after `[customer_id, region]`, because `]` comes after `,`.

Two keys on the same columns, in whatever order, are one statement written twice. The second is refused, as a repeated unique constraint is on a table.

## Consequences

- **An older release refuses a contract in version 2,** and says to upgrade. A project whose contract has neither a view nor an optional relation that decision 9 names is not affected.
- **`SqlModelStorage`, the type of a model's `storage` in a SQL contract, stands for a table only.** Code that has to handle every model uses `SqlTableOrViewModelStorage`, which stands for either (both are in `packages/2-sql-family/1-core/contract/src/`), and code that reads columns looks in the table or the view the model names.
- **`ContractView` has no accessor for database views.** The object `ContractView` returns for reading a contract by name ([ADR 233](ADR%20233%20-%20ContractView%20is%20a%20typed%20by-name%20accessor%20over%20a%20contract.md)) gives tables, value sets and value objects an accessor of their own, as in `contractView.namespace.public.table.customer`. A database view is under `entries`: `contractView.namespace.public.entries.view.customer_totals`. The list of kinds with an accessor is part of a published type that users may key other types by, so a kind joins it only in a major version.
- **An extension can't add an entity kind named `view`.** Such a pack is refused when the kinds are put together.
- **A new allowed property that is stored is a change to the contract's format.** It is added to the list in `packages/2-sql-family/2-authoring/contract-ts/src/describe-view.ts` and to the schema of the entry. It needs a format version that no release reads yet ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).
- **A name can clash between the application and an extension.** Each has a contract of its own, and the rule that a table and a view don't share a name is checked within one. If the application declares a table `events` in the schema `audit` and an extension declares a view `audit.events`, nothing finds it before the database does.
- **`db init` and `db update` check the application's views before they change anything.** They refuse to start when one is missing or different, and only warn when it is marked `observed`. They don't look at a view that only an extension declares, because the application's author can't create it. `db verify` compares both.
- **`db init` alone can't build an empty database for a contract with a view.** The view reads tables that don't exist yet, so it can't be there beforehand. Such a database is built with `db migrate`: the migration creates the tables, and the user puts the SQL of the view in it.

## Room for views that Prisma creates

A later release may let Prisma create views. It would add optional fields to the entry, such as the view's SQL and whether it is materialized, and allow `control: "managed"`, in a new format version. An entry without them keeps its meaning: a view someone else creates.

## Alternatives considered

- **A `view X { … }` block, as in Prisma 7.** Rejected: [ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md) doesn't keep that grammar for Prisma 8 schemas, and a block with field lines would need a change to the grammar of Prisma 8 schemas, which the framework owns. Entity Framework Core (`ToView`) and Django (`managed = False`) also mark an ordinary model.
- **An extension that contributes views.** Rejected for the reasons in "Why the SQL family owns it".
- **A separate kind for materialized views.** Rejected: a Prisma 7 schema doesn't say which one a view is, and the two would be handled the same everywhere.
- **Keep `@@control(external)` on a table as the way to describe a view.** Rejected: the contract then claims a primary key and foreign keys that no view can have, and `db verify` reports each of them as missing.
- **Fill in a type's default parameters, as for a table.** Rejected for the reason in "Why unstated type parameters are left out".
- **Allow an optional relation over required fields only when one side is a view.** Rejected: what makes the row uncertain is the missing foreign key, and a relation between two tables can lack one too.
