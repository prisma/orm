# ADR 360 — A database view is an entity of the SQL family that Prisma verifies and never changes

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** Contract & Schema, SQL family
**Amends:** [ADR 221](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md), [ADR 224 on control policy](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md), [ADR 250](ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md) (when an optional relation is accepted) and [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) (what version 2 of a contract holds)

## At a glance

A database has a table of customers and a view that sums their orders:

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
        "spent": { "dataType": "pg/numeric", "codecId": "pg/numeric@1", "nullable": true }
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

Queries read the model like any other. Prisma checks that the view exists and has these columns, and never creates, changes or drops it.

`db verify` and `db sign` have to compare a declared view with the database, because a signature says that the database matches the contract. A target that can't hold views refuses a contract that has one, both when the contract is built and when it is read.

## Decision

1. **A model is marked as read from a view: `@@view` in a Prisma schema, and `view` where `table` stands in TypeScript (`.sql({ view: 'customer_totals' })`).** A model is what the application sees, and `@@map` and `@@control` already say how it is stored.
2. **The SQL family owns the entity kind `view`.** It is built in beside `table`, not contributed by a target or an extension.
3. **A view states nothing Prisma would create, enforce or write.** What it may state is one list, and a property not on the list is refused until someone adds it. It states its columns, each with a type, nullability and a value set; its unique keys; its relations; and its control policy. A field may be an enum, a native enum, a list, a value object or of a type Prisma doesn't know. Each means what it means on a table, but gets no check constraint. A value object is allowed because a view can return a JSON column as a table can. A primary key, an index, a check, a foreign key, a default and a row policy are refused, and so is a discriminator or a base model. A foreign key can't reference a view, and a view can't be the junction of a many-to-many relation. A table and a view of one namespace can't share a name.
4. **A view's nullability, unique keys and relations are the author's word.** No database records them for a view, so `db verify` doesn't compare them. The unique keys are stored as `uniqueKeys`, not as `uniques`, which on a table are constraints the database has.
5. **`control` is always stored, as `external` or `observed`.** It is `external` unless the author writes `observed`. The contract's default policy doesn't apply, not even when it is `observed`.
6. **A type parameter the author didn't state is left out, never filled in with a default.** An enum column's members are not a default: a MySQL enum column lists them on a view as on a table.
7. **A plain and a materialized view are the same kind.** Nothing Prisma does with them differs.
8. **A to-one relation without a foreign key may be optional over required fields.** The rule is about the foreign key, not about the view, so it holds between two tables as well. A relation with a foreign key follows its fields, and a required relation over an optional field is refused everywhere.
9. **A contract with a view, or with such an optional relation, is written in format version 2.** Every other contract stays in version 1 and keeps its hashes.

## Why

**Why the SQL family owns it.** A pack can add an entity that stands beside the models, such as a role or a row policy, or an attribute that adds one. A view is what a model is read from. Which storage a model may name, how a query finds its columns and which methods a collection has belong to the SQL family and its ORM client, and an extension can change none of them. All four SQL databases have views, so a target would not be the place either.

**Why it is not a table with a mark.** With a mark, the code that reads would not change, which is cheaper. But code that forgets the mark treats the view as a table: a foreign key to it would pass validation, and only the control policy would stop the planner from writing DDL. With a kind of its own, code that forgets views doesn't see them. On the reading side that costs a check or gives an error. On the planning side the mark could cost data.

**Why the author's word is accepted.** A one-to-one relation needs a unique key on one side, and people join totals to a model through such a relation. PostgreSQL reports every column of a view as nullable. If only facts the database confirms were accepted, every field would be optional and no view could have a one-to-one relation. When the statement is wrong, a query returns null in a field typed as required, or one of several rows. So the advice to authors is to make a field or relation optional when they aren't sure.

**Why the contract's default policy doesn't apply.** Code that reads the policy of every entity must find one that never writes, so the policy has to be in the entry. The default that comes from the config arrives after the contract is built and hashed. If it were copied into the entry, changing the default would change the storage hash, and a view could no longer tell the default from its author's own `observed`. A Postgres role stores its policy for the same reason. Whoever describes a schema that someone else owns and changes writes `observed` on each view.

**Why unstated type parameters are left out.** `sum()` gives a plain `numeric`. For a table, a bare `Decimal` may stand for `numeric(65,30)`, because that is what Prisma creates. Prisma creates no view, so filling in a default would claim something about the view that nobody said, and verification would refuse most views with totals.

**Why an optional relation needs no foreign key.** A foreign key on required columns guarantees the related row, so "optional" would contradict it. Without one the row can be missing whatever the columns are, and the honest type of an include is the row or null.

**Why format version 2.** A release that reads only version 1 refuses an entity kind it doesn't know, and an optional relation over required fields, with a validation error. With version 2 it says that a newer release wrote the file. [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) has the rules.

## The normal form

The storage hash covers a view's entry in this form, which can't change within a major ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)):

- `control` is kept, also when it is `external`.
- An empty `uniqueKeys` is left out, and so is an empty `view` slot of a namespace.
- `uniqueKeys` are ordered by their content. The columns within a key are ordered too. On a table their order means something, because the database builds an index in that order. On a view the key only says that rows are unique, so swapping its columns changes nothing in the database, and must not change the hash or ask for a migration. Two keys on the same columns, in whatever order, are one statement written twice, and the second is refused, as a repeated unique constraint is on a table.
- In a column, `many: false` and an empty `typeParams` are left out, as on a table.

## Consequences

- **An older release refuses a contract with a view,** and says to upgrade. A project whose contract has none is not affected.
- **`SqlModelStorage` still means a model stored in a table.** Code that has to handle every model uses `SqlTableOrViewModelStorage`, and code that reads columns looks in the table or the view the model names.
- **A contract view doesn't promote it.** A contract view ([ADR 233](ADR%20233%20-%20ContractView%20is%20a%20typed%20by-name%20accessor%20over%20a%20contract.md)) gives tables, value sets and value objects an accessor of their own, as in `view.table.customer`. A database view is under `entries`: `view.entries.view.customer_totals`. The list of promoted kinds is part of a published type that users may key other types by, so a kind joins it only in a major version.
- **An extension can't add an entity kind named `view`.** Such a pack is refused when the kinds are put together.
- **Two contract spaces can name one relation in two ways.** The rule that a table and a view don't share a name is checked within one contract. When the application declares a table and an extension declares a view with the same name in the same schema, nothing finds it before the database does.
- **A view that only an extension declares is compared by `db verify`, and not before `db init` and `db update` run.** Those commands compare the application's own views first, because they are the ones its author can create.

## Room for views that Prisma creates

A later release may let Prisma create views. It would add optional fields to the entry, such as the view's SQL and whether it is materialized, and allow `control: "managed"`, in a new format version. An entry without them keeps its meaning: a view someone else creates.

## Alternatives considered

- **A `view X { … }` block, as in Prisma 7.** Rejected: [ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md) doesn't keep that grammar for Prisma 8 schemas, and a block with field lines would need a change to the framework's parser and symbol table. Entity Framework Core (`ToView`) and Django (`managed = False`) also mark an ordinary model.
- **A pack that contributes views.** Rejected for the reasons in "Why the SQL family owns it".
- **A separate kind for materialized views.** Rejected: a Prisma 7 schema doesn't say which one a view is, and the two would be handled the same everywhere.
- **Keep `@@control(external)` on a table as the way to describe a view.** Rejected: the contract then claims a primary key and foreign keys that no view can have, and `db verify` reports each of them as missing.
- **Fill in a type's default parameters, as for a table.** Rejected for the reason in "Why unstated type parameters are left out".
- **Allow an optional relation over required fields only when one side is a view.** Rejected: what makes the row uncertain is the missing foreign key, and a relation between two tables can lack one too.
