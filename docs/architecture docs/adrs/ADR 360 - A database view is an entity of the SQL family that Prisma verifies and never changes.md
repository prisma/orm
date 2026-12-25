# ADR 360 — A database view is an entity of the SQL family that Prisma verifies and never changes

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** Contract & Schema, SQL family
**Amends:** [ADR 221](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md) (the SQL family has another built-in kind), [ADR 224 on control policy](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md) (a view always stores its policy), [ADR 250](ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md) (when an optional relation is accepted) and [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) (what version 2 of a contract holds)

## At a glance

A database has a table of customers and a view that sums their orders. `price` is a `numeric` column, and `customer_id` is required but has no foreign key:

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

- **The author decides what is optional.** `spent` is, because `sum` gives null when every price is null. `orders` isn't, because `count` never does. `customerId` isn't either, because every order names a customer. The database confirms none of this.
- **`customer` is a relation without a foreign key.** A view can't have one, so nothing guarantees that the customer still exists, and the author made the relation optional.
- **`control` is written although the author wrote no policy.** It is the control policy, which says how far Prisma manages an object of the database. `external` is what a view gets: someone else creates it. Decision 5 has the other value.

[The data contract page](../subsystems/1.%20Data%20Contract.md) says how much of the following the current release does, and for which databases.

Queries read the model like any other. The write methods of the ORM client and the SQL query builder don't compile on it, because its type says that it is a view. A write that gets past the types is refused at run time before anything is sent. Prisma never creates, changes or drops the view.

`db verify` and `db sign` check that the view exists, that it is a view, and that it has every declared column with the declared type. They compare a type's parameters, such as the precision of a `numeric`, only where the declared type has one (decision 6). They don't compare nullability, unique keys, relations, or the values of an enum stored as text. On SQLite they can't compare the type of a computed column, because SQLite reports none ([below](#consequences)).

## Decision

1. **A model is marked as read from a view: `@@view` in a Prisma schema, and `view` where `table` stands in TypeScript (`.sql({ view: 'customer_totals' })`).** `@@map` and `@@control` already say how a model is stored, so this belongs beside them, not in a declaration of its own.
2. **The SQL family owns the entity kind `view`.** It is built in beside `table`, not contributed by a target or an extension.
3. **A view states nothing Prisma would create, enforce or write.** [The table below](#what-a-view-may-state) says what it may state. A property that isn't allowed yet is refused.
4. **A view's nullability, unique keys and relations are the author's word, and so are the values of an enum stored as text.** Prisma doesn't compare them with the database, because no database records all of them for every view. On PostgreSQL a check constraint holds a table to these values, and a view has none, so a value outside the enum is only found when a query reads it. On MySQL and MariaDB the members belong to the column's type, so they are compared on a view too (decision 6). The unique keys are stored as `uniqueKeys`, not as `uniques`, which on a table are constraints the database has. One thing isn't the author's choice: `Customer` could have a field `totals Totals?`, but not `totals Totals`, because a customer may have no row in the view. The same holds between two tables, for the side of a one-to-one relation that doesn't hold the reference. The order of a view's keys, and of the columns in one, means nothing, so no relation may depend on it. A many-to-many relation whose source doesn't name the columns it joins takes them from the target's key. To a view it is refused, unless the view has exactly one unique key, on one column. TypeScript follows the same rule wherever a relation joins on the view's own fields, as `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` do: `localFields` and `targetFields` name them. Two sides of one relation that join on different fields are refused, because each would give other rows and nothing in the database shows which is right. Only a relation between two tables is accepted all the same when neither side uses either option, as in 8.0 ([ADR 181](ADR%20181%20-%20Contract%20authoring%20DSL%20for%20SQL%20TS%20authoring.md)).
5. **`control` is always stored, as `external` or `observed`.** Under `external` a difference makes `db verify` and `db sign` fail, and under `observed` it is a warning ([ADR 224](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)). It is `external` unless the author writes `@@control(observed)` on the view. The contract's default policy never applies to a view ([why](#why)): the policy that counts is the one in the entry.
6. **A type parameter the author didn't state is left out, never filled in with a default.** `Decimal` is stored as a `numeric` without parameters, and `Decimal(precision: 10, scale: 2)` with both. What the written type means counts as stated; only a default that a target or a contract source would add after that is left out. Some names already stand for a type with a parameter. In a Prisma 8 schema for PostgreSQL, a bare `DateTime` is short for `TimestamptzJsDate(3)`, so 3 is stored and compared; for a view column with another precision the author writes it, as in `DateTime(precision: 6)`. That is also the type of a column without a precision, such as the result of `date_trunc` on a `timestamptz`, because PostgreSQL treats no precision as 6 ([ADR 279](ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)). The members of a MySQL column of type `enum('open','done')` are type parameters too, and are always stored.
7. **A plain and a materialized view are the same kind.** Nothing Prisma does with them differs.
8. **A relation to one row may be optional over required fields when it has no foreign key.** In TypeScript, with no foreign key declared: `rel.belongsTo(User, { from: 'authorId', to: 'id', optional: true })`. The rule is about the foreign key, not about the view, so it holds between two tables as well. In a Prisma schema a relation between two tables always has a foreign key, so there only a relation to or from a view can use the rule. The two other rules stay: a relation with a foreign key is optional exactly when one of its fields is, and a required relation over an optional field, such as `author User` over `authorId Int?`, is refused everywhere.
9. **A contract is written in format version 2 when it has a view, or a relation that decision 8 newly allows.** The [format version](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) tells an older release that it can't read the file. Every other contract stays in version 1 and keeps its hashes. For an optional relation over required fields, without a foreign key:

   | The relation | Version |
   | --- | --- |
   | From the side that holds the reference (`rel.belongsTo`), to a model of the same contract. The contract stores it with the cardinality `N:1`, and does so for a one-to-one relation too | 2 |
   | From the same side to a model in an extension's contract | 1, which always allowed it |
   | From the other side of a one-to-one relation | 1, where it is always optional |

10. **A target that doesn't support views refuses a contract that has one.** It does so in `createNamespace`, the function that every SQL target provides for making the namespaces of a contract, such as `mysqlCreateNamespace`. That function runs when a contract is built and when it is read, so both refuse. The database having views is not enough: the target must also be able to verify them. A target may accept such a contract before it can verify a view, so that its client can read one. It then refuses to compare a database with the contract, or to change or sign one, because the signature of the application's space would say that the view was checked.

### What a view may state

| | Allowed | Refused |
| --- | --- | --- |
| The view | Its columns, unique keys, relations, and the policy `external` or `observed` | A primary key, indexes, checks, foreign keys, row policies, any other policy |
| A column | Its type, its nullability, and for an enum its value set, the stored list of the enum's values | A default, in the database or in the client, and a policy of its own |
| A field | Every type a table's field can have: scalars, enums, native enums, lists, value objects, and types Prisma doesn't know. None of them gets the check constraint that an enum, a list or a value object can have on a table | |
| The model | | Taking part in [inheritance](ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md): a discriminator, a base model, variants |

Three rules concern the rest of the contract:

- A foreign key can't reference a view.
- A view can't be the junction of a many-to-many relation, the table that links the two sides, because connecting two rows writes to it.
- A table and a view of one namespace can't share a name.

## Why

**Why the SQL family owns it.** An extension or a target can add an entity that stands beside the models, such as a role or a row policy, or an attribute in the Prisma schema that adds one, such as `@@rls`. A view is what a model is read from. Which storage a model may name, how a query finds its columns and whether the client offers methods that write belong to the SQL family and its ORM client. An extension can add methods for reading, but it can change none of these. PostgreSQL, SQLite, MySQL and MariaDB all have views, so a target would not be the place either.

**Why it is not a table with a mark.** With a mark, the code that reads would not change, which is cheaper. But code that forgets the mark treats the view as a table. The migration planner could then plan `DROP TABLE` or a new column for it, and only the control policy would stand in the way. With a kind of its own, code that forgets views doesn't see them. A query then fails with an error, or a check skips the view, which is a gap that can be closed. The mark could cost data.

**Why the author's word is accepted.** A one-to-one relation needs a unique key on one side, and people join totals to a model through such a relation. PostgreSQL reports every column of a view as nullable. If only facts the database confirms were accepted, every field would be optional and no view could have a one-to-one relation. When the statement is wrong, a query returns null in a field typed as required, or one of several rows. So the advice to authors is to make a field or relation optional when they aren't sure.

**Why the contract's default policy doesn't apply.** Under the policy `managed`, Prisma creates and changes an object, and an object without a policy is `managed` when the contract has no default. If a view's policy could be missing, any code that forgets this special case would take the view for `managed`, and might change it. So the policy is always in the entry.

Copying the contract's default into the entry was the other choice. But the default is not part of the storage hash and the entry is, so changing the default would then change the hash. A view that says `observed` would also no longer show whether its author wrote that. A Postgres role stores its policy for the same reason. The price is that an author who wants `observed` for all views writes it on each of them.

A view marked `observed` stays `observed` also when the contract's default is `external`. For every other object, an `external` default overrides the object's own policy, so that Prisma never changes it ([ADR 224](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)). A view needs no such protection, because Prisma changes it under neither policy. So code reads a view's policy from its entry, or through `effectiveControlPolicy`, and never through `governingControlPolicy`, which would turn `observed` into `external`.

**Why unstated type parameters are left out.** With a default filled in, verification would refuse most views that total a `numeric` column. The sum of a `numeric` column is a `numeric` without parameters. But in a Prisma 7 schema, which Prisma 8 accepts too ([ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)), a bare `Decimal` on a table stands for `numeric(65,30)`, because that is what Prisma 7 creates. Prisma creates no view, so on a view the same `Decimal` is stored as a plain `numeric`. The default would claim something that nobody said.

**Why an optional relation needs no foreign key.** A foreign key on required columns guarantees the related row, so "optional" would contradict it. Without one the row can be missing whatever the columns are, so the author has to be able to say so, and an include then gives the row or null.

**Why format version 2.** An older release refuses a view, and an optional relation that decision 8 newly allows, whatever version the file has. In a version 1 file it would report them as mistakes in the contract, which sends the user looking for an error that isn't there. For a version 2 file it says that a newer release wrote it, and to upgrade. [ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) has the rules.

## The normal form

The storage hash covers a view's entry in this form, which can't change within a major ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)):

- `control` is kept, also when it is `external`.
- An empty `uniqueKeys` is left out, and so is an empty `view` slot of a namespace.
- In a column, `many: false` and an empty `typeParams` are left out, as on a table.
- The columns within a unique key are ordered: a key on `[region, customer_id]` is stored as `[customer_id, region]`. On a table the order means something, because the database builds an index in that order. On a view the key only says that rows are unique, so swapping its columns changes nothing in the database, and must not change the hash or ask for a migration.
- Names are compared by their UTF-16 code units, so the order doesn't depend on a locale.
- The keys are ordered in the same way, by the JSON of each key, with its properties in order: `[customer_id]` comes after `[customer_id, region]`, because `]` comes after `,`.

Two keys on the same columns, in whatever order, are one statement written twice. The second is refused.

## Consequences

- **An older release refuses a contract in version 2,** and says to upgrade. A project whose contract stays in version 1 is not affected.
- **`SqlModelStorage`, the type of a model's `storage` in a SQL contract, stands for a table only.** Code that has to handle every model uses `SqlTableOrViewModelStorage`, which stands for either (both are in `packages/2-sql-family/1-core/contract/src/`), and code that reads columns looks in the table or the view the model names.
- **`ContractView` has no accessor for database views.** The object `ContractView` returns for reading a contract by name ([ADR 233](ADR%20233%20-%20ContractView%20is%20a%20typed%20by-name%20accessor%20over%20a%20contract.md)) gives tables, value sets and value objects an accessor of their own, as in `contractView.namespace.public.table.customer`. A database view is under `entries`: `contractView.namespace.public.entries.view.customer_totals`. The list of kinds with an accessor is part of a published type that users may key other types by, so a kind joins it only in a major version.
- **An extension can't use an entity kind named `view`.** [ADR 221](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md) has the rule that keeps such names apart: an extension prefixes its kinds. [ADR 342](ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md) says why the extension's name can't win here. Prisma reads what is under `entries.view` as database views. So the TypeScript builder refuses to attach an entity of an extension there, and a contract that has one anyway is refused when it is read.
- **A new allowed property that is stored is a change to the contract's format.** The places to change are:
  - in `packages/2-sql-family/2-authoring/contract-ts/src/`: the type `ViewModelNode`, or for a property of a field `ViewFieldNode` or `ViewValueObjectFieldNode` (`contract-definition.ts`), and the list of allowed properties and the function that passes them on (`describe-view.ts`). Then `pnpm schemas:generate` in that package writes the JSON schema of `contract.json` again;
  - in `packages/2-sql-family/1-core/contract/src/`: the class `StorageView` (`ir/storage-view.ts`), the schema of the entry (`ir/storage-entry-schemas.ts`) and the content of the new version (`format-version-content.ts`);
  - in `packages/2-sql-family/3-tooling/emitter/src/index.ts`: the type of a view in `contract.d.ts`.

  It can come in a minor release, since an entry without it keeps its form and its hash. It needs a format version that no release reads yet ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).
- **A name can clash between the application and an extension.** Each has a contract of its own, and the rule that a table and a view don't share a name is checked within one. If the application declares a table `events` in the schema `audit` and an extension declares a view `audit.events`, nothing finds it before the database does.
- **`db init` and `db update` check the application's views before they change anything.** They refuse to start when one is missing or different, and only warn when it is marked `observed`. They don't look at a view that only an extension declares, because the application's author can't create it. `db verify` compares the views of extensions too.
- **On SQLite, the type of a computed column isn't checked.** SQLite reports the type of a view's column only when the view passes on a column of a table, or casts to `integer`, `real`, `text` or `blob`. Otherwise Prisma checks that the column exists. `db verify` warns about such columns, once for each view, where the author can settle it without changing a value: with a cast for a number, a text, a boolean or bytes, and for a `Decimal` with the advice to declare a total as a `Float`, because SQLite calculates with floating-point numbers. It says nothing about a date, a time or a document, whose stored values a cast could make unreadable, about a raw type, or about an `observed` view, whose SQL is somebody else's. The warning never fails the check. `db sign` prints no warnings, so it signs without saying so. To refuse such a column was the alternative. But then every count and sum would need a cast before the database could be signed, although the view is right.
- **On MySQL and MariaDB, a declared type can match several reported ones, and a bare name can state a size.** A `Boolean` also matches `tinyint`, `int` and `bigint`, because these databases return an integer for every comparison and no cast gives a `tinyint(1)`. The client reads 0 and 1 and refuses any other value with an error, as it does on a table, so a wrong declaration shows at the first read. A `Json` matches every text type on MariaDB, which has no JSON type. And a bare `String`, `Decimal` or `DateTime` is short for `varchar(191)`, `decimal(65,30)` and `datetime(3)`, so by decision 6 these sizes are stored and compared. Refusing a bare `String` on a view, so that its author has to state the length, was the alternative. The builder can't tell a bare `String` from a written 191, and `db verify` names the length to write.
- **MySQL and MariaDB drop a table or a column that a view reads, and can't undo it.** So the runner looks at the declared views before the first operation and before each signature, and fails without signing when one can no longer be read. The next run finds the view broken. For an `external` view that is a difference, which fails again until the view is repaired. For an `observed` view it is a warning, so the second run signs. `db migrate` can't print that warning, because a runner's success value has no place for one, so the error of the first run says what the second does.
- **SQLite drops a table that a view reads.** PostgreSQL refuses that. SQLite leaves a view that fails when it is read, also after some other changes, such as a new column that makes a name in the view ambiguous. So a run fails, and rolls back, when it leaves a declared view unreadable. Where a view leaves the contract and the plan drops a table, the migration ends with a step that reads the view.
- **`migration plan` leaves a step for a view's SQL.** An `external` view that is new to the contract, or that gains, loses or renames a column or changes a column's type, gets a step in `migration.ts` that the user fills in. It is an ordinary `rawSql` operation. A method of its own, such as `this.viewSql(…)`, would be shorter, but it would stay for the whole major version and do nothing that `rawSql` doesn't. An `external` view that leaves the contract gets no step: the plan says that it stays. When a table that Prisma creates, renames or moves takes the name of such a view, or of an `observed` one, there is one, before everything else, because the table can't have the name while the view has it. [The migration system page](../subsystems/7.%20Migration%20System.md#database-views) has the details.
- **After `db init`, `db update` or `db migrate`, the signature of an extension's space says which contract the space was brought to, not that its tables and views were compared.** That holds on PostgreSQL and SQLite, where these commands compare only the application's space after a change ([Post-apply schema verification](../subsystems/7.%20Migration%20System.md#post-apply-schema-verification)). On MySQL and MariaDB they compare every space, as `db verify` and `db sign` do on every database.
- **Correcting what the author said changes the storage hash.** Making a column optional, or adding a unique key, changes nothing in the database, but it changes the entry. The database then has to be signed again, or gets a migration without operations. A table under `external` behaves the same way.
- **`db init` alone can't build an empty database for an application that declares an `external` view.** The view reads tables that don't exist yet, so it can't be there beforehand. Such a database is built with `db migrate`: the migration creates the tables, and the user puts the SQL that creates the view in it. That is the user's statement: Prisma only runs it.

## Room for views that Prisma creates

A later release may let Prisma create views. It would add optional fields to the entry, such as the view's SQL and whether it is materialized, and allow `control: "managed"`, in a new format version. An entry without them keeps its meaning: a view someone else creates.

## Alternatives considered

- **A `view X { … }` block, as in Prisma 7.** Rejected: [ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md) doesn't keep that grammar for Prisma 8 schemas, and a block with field lines would need a change to the grammar of Prisma 8 schemas, which the framework owns. Entity Framework Core (`ToView`) and Django (`managed = False`) also mark an ordinary model.
- **An extension that contributes views.** Rejected for the reasons in "Why the SQL family owns it".
- **A separate kind for materialized views.** Rejected: a Prisma 7 schema doesn't say which one a view is, and the two would be handled the same everywhere.
- **Keep `@@control(external)` on a table as the way to describe a view.** Rejected: such a model usually has an `@id` and relations, so the contract claims a primary key and foreign keys that no view can have, and `db verify` reports each of them as missing.
- **Keep the author's word about nullability and unique keys in the model, outside the storage hash.** Rejected: a correction would then not change the hash, but the model's shape belongs to the framework, and reading a column's nullability or a one-to-one relation's key would need another place for a view than for a table.
- **Fill in a type's default parameters, as for a table.** Rejected for the reason in "Why unstated type parameters are left out".
- **Allow an optional relation over required fields only when one side is a view.** Rejected: what makes the row uncertain is the missing foreign key, and a relation between two tables can lack one too.
