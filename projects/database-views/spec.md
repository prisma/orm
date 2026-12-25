# Database views — project spec

Tickets: [TML-3269](https://linear.app/prisma-company/issue/TML-3269), [prisma/orm#31367](https://github.com/prisma/orm/issues/31367).

## Problem

A Prisma 7 schema with a `view` block cannot be read by Prisma 8. `prisma7Schema(...)` refuses the whole schema with `PSL.PRISMA7_VIEW_UNSUPPORTED`, so the project cannot run Prisma 7 and 8 side by side, which is how people upgrade. Prisma 8 schemas have no way to declare a view either.

People use views mainly for computed or aggregated values joined to a model through a relation, such as totals per user. When Prisma 6.13 removed relations on views, users called it a blocker, and 6.14 brought them back. The original request (prisma/orm#678) has 221 thumbs up. Users write the view's SQL by hand in a migration, and use materialized views through the same `view` block.

Declaring the view as a model with `@@control(external)` reads correctly today, but `db verify` and `db sign` call every part of it missing, the contract claims a primary key and foreign keys that no view can have, and `create` is offered and fails in the database (tried on 8.0.1). `@@control(observed)` can be signed, but only because it turns every difference into a warning.

## What settles the behaviour

- `planning/decisions.md` on `planning/prisma-8-ga`, "Upgrade path": views come after GA. "Principles": everything Prisma 8 manages can be verified, every design accounts for all four databases, and the Prisma 7 source describes a database.
- [ADR 252](../../docs/architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md): a refusal is a reason to build the feature, and everything is described exactly or refused.
- [ADR 224](../../docs/architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md): `external` storage is verified and never changed.
- ADR 221: an entity kind has its own slot, named for what it is. ADR 331: an added field is a format change, and a writer uses the oldest version that holds the data.

Three points are design choices, not settled by those records, and the new ADR has to argue them:

- **The syntax.** ADR 252 leaves it open.
- **The SQL family owns views, not a pack.** ADRs 221, 224 and 225 use materialized views as an example of what a pack adds. See "Why this is not an extension".
- **A view's nullability, uniqueness and relations are the author's word.** This is an exception to ADR 252's meaning of "exactly", which includes both, because no database records them for a view.

## Outcome

A project with views in its Prisma 7 schema emits a contract, signs its database with no findings once the view's fields state the types the view really has, and reads its views through the Prisma 8 client, relations included. The same views can be declared in a Prisma 8 schema and in TypeScript.

## Design

### Declaring a view

```prisma
model StockMetadata {
  stockId   String  @unique
  stock     Stock   @relation(fields: [stockId], references: [id])
  delivered Boolean

  @@map("stock_metadata")
  @@view
}
```

```ts
model('StockMetadata', { fields, relations }).sql({ view: 'stock_metadata' })
```

A model is what the application sees, and `@@map`, `@@control` and `@@rls` already say how it is stored. In TypeScript `view` stands where `table` stands, and giving both is refused. EF Core (`ToView`) and Django (`managed = False`) also mark an ordinary model; Drizzle (`pgView(...).existing()`) and TypeORM (`@ViewEntity`) use a separate declaration.

Prisma 7 users expect `view X { … }`. Their existing file keeps working through `prisma7Schema`, `contract print` writes the new form, and the error for a `view` block in a Prisma 8 schema shows the `@@view` form. A `view` block with field lines is rejected because ADR 252 says Prisma 8 does not intend to keep that grammar, and because it would change the framework's parser and symbol table.

### What a view may state

Three rules, implemented as one list of what is allowed, so that a new attribute is refused until someone decides otherwise:

1. **A view has nothing Prisma would create or enforce.** Refused: `@id` (with advice to use `@unique`), indexes, checks, `@@control(managed)` and `@@control(tolerated)`, `map` on `@unique`, foreign-key arguments of `@relation`, attributes that a target or extension contributes (`@@rls`, `@@fullTextIndex`), and row policies that target the view.
2. **A view is not written.** Refused: `@default`, `@updatedAt`, `@@base`, `@@discriminator`, and being the base of a variant.
3. **`@unique` and `@@unique` are the exception.** They are the author's statement that rows are unique, which a one-to-one relation needs.

Enum, native enum, list and `Unsupported` fields are allowed and mean what they mean on a table, without a check constraint. `@@control(observed)` is allowed, for views in a database someone else owns. TypeScript refuses the same things, in types where that is cheap and otherwise when the contract is built. A view and a table with one name in one namespace are refused.

**Relations.** A relation with a view on either side creates no foreign key, in the contract or the database, and uses the shape the contract already has for a relation without one (`constraint: false` in TypeScript). It may be optional over required fields, because without a foreign key the related row can be missing. That holds for every relation without a foreign key, also between two tables. A required relation over an optional field stays an error everywhere, as in Prisma 7 (both tried on 7.10.1). The other side of a one-to-one relation is always optional, as on tables. Nothing guarantees the related row, so an include returns null where it is missing and never drops the row that has the relation. A view can't be the junction of a many-to-many relation, and a many-to-many relation without a model for its junction is refused, as Prisma 7 refuses it.

In TypeScript, `rel.hasMany`, `rel.hasOne` and `rel.manyToMany` get an optional `localFields`, the fields of the model itself that the relation joins on, and `rel.manyToMany` an optional `targetFields`, those of the target. A Prisma schema can already say this. Today TypeScript takes the primary key, which a view doesn't have, and a table is often related to a view by another column. Without the option a table behaves as in 8.0. A view uses its unique key when it has exactly one, on one column; otherwise the build is refused and names the option. Two sides that name different fields are refused, because they would join wrongly without an error. The exception is a relation between two tables that uses neither option, which 8.0.1 accepts (TML-4570).

### Reading

A view has the read methods of a model on every query surface: the ORM client, includes and relation filters from both sides, and `select` in the SQL query builder. It can't be written. The write methods of the ORM client and the SQL query builder don't compile on a view, by the same means that refuse `updateFirst` on a collection without a filter: the names stay visible in completion, but the rule then holds after `select()` and `variant()`, in a fragment and in a custom collection class, costs less type checking than leaving the methods out, and keeps a view's collection usable by helper functions that take a `Collection`. In the SQL query builder it also keeps code compiling that is generic over the contract and assigns a table to `TableProxy`. The refusal doesn't depend on the values, so an empty list and data of type `any`, such as a parsed request body, are refused too. A relation from a model to a view offers no nested writes; there a value of type `any` does compile, because `any` fits every field, and is refused at run time. A run-time write attempt, possible only past the types, fails before reaching the database with an error that names the view.

Methods that extensions add for reading, such as pgvector's nearest-neighbour search, work on a view. One that names an index, such as full-text search, has none to name.

Including relations from a view works on every target the contract supports, whether or not the view states a unique key. Where a database loads includes with one query per relation, the related rows are matched by the values in the relation's columns, and the database compares them. The values go back as the driver returned them, not through JavaScript, so none is changed on the way. An include on a column whose type has no equality in the database, such as JSON on MySQL, is refused.

### Commands

Prisma never writes DDL for a view.

| Command | What it does with a declared view |
|---|---|
| `db verify`, `db sign` | Fail when the view is missing, is a table, lacks a declared column, or has a column of another type. Extra columns are accepted. Under `observed` the same findings are warnings |
| `migration plan` | Where the contract gains a view, or a declared column is added, removed, renamed or changes type, writes a step into `migration.ts` whose SQL is left for the user, with the existing `placeholder(...)`. It writes none for a change to nullability or unique keys alone, nor under `observed` |
| `db migrate` | Refuses a migration whose placeholder isn't filled, as today. Otherwise runs the user's SQL and verifies |
| `db init`, `db update`, and their dry runs | Compare the declared views before changing anything, and refuse if one is missing or doesn't match, because the check after the change would fail anyway. Under `observed` they warn |

A view the contract doesn't declare is never planned for dropping, and `db verify` doesn't mention it.

**What verification compares.** The column's type, exactly. Its parameters, such as the precision of `numeric(10,2)`, only where the author states them. A default that a type constructor or a target fills in doesn't count as stated and isn't stored. Two cases follow from recorded decisions: a bare `DateTime` in a Prisma 8 schema means `TimestamptzJsDate(3)` (ADR 279), so it does state a precision; and a type that requires a parameter, such as MySQL's `varchar`, needs it stated on a view too. `sum()` gives a plain `numeric`, and a contract that insisted on Prisma 7's default `numeric(65,30)` would refuse most views with totals. Nullability and unique keys are not compared. A computed column on SQLite has no type, so only its presence is checked. A type mismatch names the type the database has and the edit that states it, valid in the user's schema language: `count(*)` is a `bigint`, so the field has to be `BigInt`, or the view has to cast it (`count(*)::int`). The advice gives both, because during side-by-side use the first changes what the Prisma 7 client returns too.

**Where the user's SQL goes.** The step comes after the table changes. Its comment and the docs give SQL that is right for the case:

- **A new view** may exist already, for example when the project starts declaring one. `CREATE OR REPLACE VIEW` works either way on PostgreSQL, MySQL and MariaDB, and `IF NOT EXISTS` for a materialized view and on SQLite.
- **A changed view** is dropped and created again. PostgreSQL's `CREATE OR REPLACE VIEW` can only add columns at the end, and `IF NOT EXISTS` would leave the old view in place without a word.
- **A corrected declaration,** where the database was right all along, needs no SQL: the user deletes the step.
- **A view removed from the contract** gets no step, because Prisma never drops one. `migration plan` says that the view stays in the database, and that the user can add a `DROP VIEW` to the migration.

Each view has a step of its own, which names it. While Prisma 7 owns the migrations there is no step at all: after a Prisma 7 migration the project runs `contract emit` and `db sign`, as for tables.

The step has no postcheck, because a check that the view exists would skip a replacement. A project that leaves Prisma 7 gets the steps in its first migration, the baseline, so that an empty database can be built from it.

**A database without the view.** Today a missing `external` table makes `db init` and `db update` fail after applying and roll everything back (tried on 8.0.1), so the tables the view reads are never created and the user can't create the view first. The refusal instead gives the way that fits:

- No table change is pending: create or replace the view, then run the command again.
- Table changes are pending and the project has migrations, or can start with them: plan a migration, fill in the view's SQL, run `db migrate`. It creates tables and views in one transaction. This is also how an empty database is built.
- Table changes are pending and the project uses only `db update`: take the view out of the contract, run `db update`, create the view, put it back, run `db update`.

Applying the tables and leaving the database unsigned was rejected: these commands promise that a failed run changes nothing. The docs say that `db init` alone can't build an empty database for a contract with a view; Prisma 7's `db push` couldn't either.

**A change to a table under a view.** PostgreSQL refuses to drop a column a view reads, or change its type. The command fails, changes nothing, and names the views (tried on 8.0.1). For a declared view the advice becomes: in the migration, drop the view before the change and create it again after it. The present advice, to drop it by hand and run `db update` again, would lead to the refusal above. The docs warn that recreating a materialized view also loses its indexes and grants, which `db verify` doesn't check.

**A change to a view's SQL that leaves its columns alone.** The contract doesn't change, so nothing is planned. The SQL can go into the next migration, or into one of its own that starts and ends at the same contract, as a data transform with an invariant that the ref requires (tried on 8.0.1, it works). The docs show it.

**A model declared as a table over a view.** On 8.0 people read a view through a model with `@@control(observed)` or `@@control(external)`. When they declare it as a view, no `DROP TABLE` is planned, because the table was never Prisma's, and the step says how to keep the view the database has.

**A model that moves between a table and a view.** Table to view: the table is dropped, with the usual question about its data, and the view's step comes after. View to table: `CREATE TABLE` fails while the view holds the name, so the plan leaves a step before everything else, in which the user drops the view. A rename statement that names a view is refused.

**Refreshing** a materialized view stays raw SQL.

### In the contract

The SQL family gains an entity kind `view`, stored beside `table`:

```jsonc
"entries": {
  "table": { "stock": { … } },
  "view": {
    "stock_metadata": {
      "columns": { "stockId": { … }, "delivered": { … } },
      "uniqueKeys": [{ "columns": ["stockId"] }],
      "control": "external"
    }
  }
}
```

A model stored in a view says so: `"storage": { "view": "stock_metadata", "namespaceId": "public", "fields": { … } }`, where a table-backed model has `table`.

- `control` is always written, as for a Postgres role, because code that reads the policy of every entity must find one that never writes. It is `external` unless the author writes `observed`. As for a role, the contract's default doesn't apply, not even `observed`: the default from the config arrives after the contract is built and hashed, so a view could no longer tell the default from the author's own words, and changing the default would change the storage hash. Whoever describes another owner's schema writes `@@control(observed)` on each view. A stored view without it, or with another value, is refused.
- `uniqueKeys` is not called `uniques`, because on a table that is a constraint the database has.
- A column holds its type, nullability and value set. A default or a policy on a column is refused. Type parameters the author didn't state are left out, never filled in with a default.
- The normal form orders `uniqueKeys` and leaves out what is empty, by the rules for tables where they apply. These rules can't change after the first release (ADR 332), so the hash tests with fixed answers get view cases in the same pull request. A contract without views keeps its hash.
- A plain and a materialized view are the same kind. A Prisma 7 `view` block doesn't say which it is, and nothing Prisma does with it differs.
- The published type `SqlModelStorage` stays as it is and means a model stored in a table. A view counterpart and a union get new names.

**Finding what a model is read from.** One function in the SQL contract package gives everything a model can be read from, with its columns and its kind. Reading, codec checks, type parameters, column validation and the emitted types use it. Code that creates or changes tables keeps reading `entries.table`. Every present use of `entries.table` and `storage.table` is sorted into one of the two, because code that misses a view on the reading side drops a check without saying so.

**Rejected: a marker on the table entry.** It is cheaper, because the reading side would not change. But code that forgets the marker treats the view as a table: `contract print` would lose it, a foreign key onto a view would pass validation, and only the control policy would stop the planner from writing DDL. A forgotten place on the reading side costs a check or an error; one on the planning side costs data.

**Room for managed views.** A later release may let Prisma create views. It would add optional fields to the entry, such as `definition` and `materialized`, and allow `control: "managed"`, in a new format version. An entry without them keeps today's meaning: a view someone else creates, plain or materialized. In PSL, `@@view` could take the SQL as an argument. ADRs 221, 224 and 225 use a separate `materializedView` kind as an example; they are updated to use another one.

**Why this is not an extension.** A pack can add an entity that stands beside the models (ADR 225), or an attribute that adds one (ADR 236). A view is what a model is read from. The storage a model may point at, how a query finds its columns, and which methods a collection has all belong to the SQL family and its ORM client, and no extension can change them.

### Format version 2

Released 8.0.x refuses anything unknown in a contract, so a contract with a view is written as `formatVersion: 2`, and 8.0.x says a newer release wrote it. The same goes for a contract with an optional relation over required fields, which 8.0.x also refuses. Every other contract and snapshot is still written as version 1. One function in the SQL family says which version a contract needs; the writer uses it, and the reader refuses a file whose version is lower than that. MongoDB keeps writing version 1.

The framework change is version 2 in the list in `packages/1-framework/0-foundation/contract/src/format-version.ts`, with a conversion that returns the document untouched, `formatVersion` included. If it set 2, the snapshot store would write every project's snapshots as version 2. The coordinator told Will about this change on 2026-12-24, before it was built.

The index operator class (dali-65's work) uses version 2 as well. Its content is fixed by the first release that reads it; a feature that misses that release needs version 3. ADR 331 says so.

### The Prisma 7 reader

It reads a `view` block as the same view. `@unique`, `@@unique`, `@map`, `@@map` and `@@schema` mean what they mean on a model. A field with `@ignore` or `Unsupported(…)`, and a view with `@@ignore`, are left out of the contract. A table keeps such a column in storage, so that no plan drops it; Prisma never drops one from a view, and verification accepts extra columns. Prisma 7 itself refuses `@id` and `@@index` on a view, and creates no foreign key for a relation with a view on either side (tried on 7.10.1).

A field without a native type gets its type without Prisma 7's default parameters: those say what Prisma 7 creates for a table, and it creates no view. `@default`, `@updatedAt` and referential actions on a view are read and left out. `map` and `sort` on a key are refused, as Prisma 7 does. Prisma 7 creates nothing for them, so the contract still describes the database exactly; the update to ADR 252 says so.

fionn-56's work on `relationMode = "prisma"` (TML-4404) comes first and lets the same reader leave out a relation's foreign key and its derived index. Views extend that one condition to a relation with a view on either side.

## Non-goals

- Creating, altering, dropping or refreshing views, and reading a view's SQL. `db verify` therefore can't tell that a view's SQL, indexes or grants changed.
- `contract infer` and `db schema` don't write views, and say nothing about them, as today. The docs on views say so and show how to declare one. Naming them would need a change to the framework. Nobody in the evidence asks for that, and an inferred view would make the contract version 2 and stop `db init` from building an empty database, for people who never asked. That is [TML-4431](https://linear.app/prisma-company/issue/TML-4431).
- Planning around a view that blocks a table change, or warning about it in `migration plan`, which works without the database and can't know.
- Finding a view and a table of one name in two contract spaces.
- Foreign tables, writing through updatable views, a view as a junction, views on MongoDB, new syntax for a relation without a foreign key between two tables.

## Contract, adapter and documentation impact

- **Contract:** new kind `view`, new model storage key `view`, format version 2, also in the published JSON schema for `contract.json`.
- **Adapters:** introspection of declared views on PostgreSQL first, then SQLite, MySQL and MariaDB.
- **Close-out:** an answer on prisma/orm#31367 naming the release.
- **Docs:** a new ADR; updates to ADRs 126, 153, 221, both 224s, 225, 250, 252 and 331, the ADR index, and the subsystem docs on the data contract and on extensions, which describe views as something a pack adds; the error reference; READMEs of the Prisma 7 reader and the Postgres facade; the `prisma-8` skill, and the upgrade guide from Prisma 7. The docs say, where a view is declared, that a field or relation should be optional when unsure. `PSL.PRISMA7_VIEW_UNSUPPORTED` is removed as a refusal.

## Failure states

`db init` and `db update` find a view that is missing or doesn't match before they change anything. `db migrate` runs in a transaction on PostgreSQL, so a wrong view leaves the database as it was. On MySQL and MariaDB, DDL commits as it runs: the error names the state, as it does for any failed migration.

## Acceptance criteria

1. The schema in prisma/orm#31367, with a plain and a materialized view, emits through `prisma7Schema`, and `db verify` and `db sign` report nothing on the database Prisma 7 built.
2. On that contract, includes from both sides and filters through the relation return the right rows for both views.
3. No write to a view compiles (negative type tests, also with an empty list and with data of type `any`), nor does a nested write, unless its value is of type `any`, and one made past the types is refused at run time before it reaches the database.
4. `db verify` reports each of: a missing view, a table in its place, a missing column, a column of another type. It reports nothing for nullability, unique keys, parameters the author didn't state, or an undeclared view.
5. A Prisma 7 view with `count`, `sum`, a truncated date and a passed-through `varchar(255)`: each mismatch names an edit that Prisma 7 accepts, and the schema with those edits verifies clean.
6. No command writes DDL for a view, declared or not. Both moves between a table and a view work with the user's SQL. The migration for a new view runs on an empty database and on one that already has the view. A changed materialized view gets its new SQL. A removed view stays, and the plan says so. A plan with several views has one named step for each. Signing a database whose migrations Prisma 7 owns asks for no step.
7. Each way forward that a refusal gives is followed in a test to a signed database: from an empty database, from one moved by `db update`, and in a project adopted with `db sign` that builds an empty test database.
8. A test follows a project from side by side to leaving Prisma 7: emit and sign, change the view in a Prisma 7 migration, emit and sign again, `contract print`, a first Prisma 8 migration, an empty database built from the migrations, and a change to the view's SQL only.
9. A contract with neither a view nor an optional relation over required fields is byte-identical to the one 8.0.1 emits, with the same hashes, and is `formatVersion: 1`. So is every snapshot that `migration plan`, `migration new`, `db sign`, `db update` and `contract emit` write for it. Release 8.0.1 refuses a contract with a view with `CONTRACT.FORMAT_VERSION_NEWER`.
10. Every refusal in "What a view may state" has a test in PSL and in TypeScript, and a view row with no related row is returned with null.
11. A view column whose codec isn't registered fails at startup as a table's does, and a contract with a view and pgvector starts and searches the view.
12. `contract print` of a Prisma 7 schema with views gives a Prisma 8 schema that emits the same storage.
13. The same reading and verification tests pass on SQLite, MySQL and MariaDB.
14. Type-checking of the ORM client's type tests and of a large contract is measured in a trial before the kind is added, again when the client reads views, and again when TypeScript declares them, and does not get noticeably slower.

## Assumptions

- **Riskiest:** looking up a model's columns in two places does not slow type checking noticeably. A trial measures it before the stored shape is built.
- The catalogue of each database lists a view's columns and types. SQLite's computed columns are the known exception.
