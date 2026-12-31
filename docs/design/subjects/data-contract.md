---
type: Subject Page
title: "Data contract"
description: "What the agreement between an application and its database says, how it is written, emitted, identified and verified, and why it is designed this way: models, relations and how they are stored, value objects, namespaces, required capabilities, hashes. For example: whatever would need a migration changes the storage hash. The structure of the file, the steps of emitting and the Prisma Schema Language stand on the pages below. Single types of values belong to \"Types and values\", and how a database comes to satisfy a contract belongs to \"Migrations\"."
x-presents: [POS-60420]
x-belongs-to: /design/overview.md
---

# Data contract

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The data contract, or *[contract](../glossary.md#contract)* for short, is an agreement between an application and its database. It is a file, `contract.json`, in which stands what the application needs: its models, how the database stores them, and which features the database and the connection must have.

What makes this an agreement is that it can be verified. The application carries the contract, and the database records with which contract Prisma ORM last *signed* it.[^POS-67441] This record is the *[contract signature](../glossary.md#contract-signature)*. So the two sides can be compared, and `db verify` also compares the schema of the database itself with the contract.[^POS-66590]

[^POS-67441]: **POS-67441.** The database must record with which contract Prisma ORM last signed it, so that the application's contract can be compared with this record. *Applies to:* Every database that Prisma ORM signs. The record is the contract signature.
[^POS-66590]: **POS-66590.** `db verify` must compare the schema of the database itself with the contract, and not only the hashes. *Applies to:* Every database, except with `--signature-only`, because the hashes still agree if somebody has changed a table by hand.

The other parts of Prisma ORM work from the same file.[^POS-76997] Queries take their types from it, and `migration plan` compares two contracts to work out what has to change in a database. People and agents read it, too.

[^POS-76997]: **POS-76997.** All other parts of Prisma ORM must work from the contract, and take from it what they know of the application's data. *Applies to:* Queries, migrations, checks of a database and tools. Tools read the emitted file, and a client can also get the value that `defineContract` returns. *Why:* [Databases](databases.md#databases)

The example on this page is the contract of a shop's application. It uses PostgreSQL, and stores customers, their addresses and their orders. The team has written these models:

```prisma
type Address {
  street  String
  city    String
  country String
}

model Customer {
  id      Int      @id
  email   String   @unique
  address Address?
  orders  Order[]
}

model Order {
  id         String   @id @onCreate(uuid())
  customerId Int
  customer   Customer @relation(fields: [customerId], references: [id])
}
```

## The team writes its models in the Prisma Schema Language or in TypeScript

A *[model](../glossary.md#model-entity)* describes something of which the application stores records with an identity, such as customers. A model has *fields*, and *relations* to other models.

The models above are written in the Prisma Schema Language. This is `Customer` in TypeScript, with its first two fields:

```ts
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, type }) => ({
    models: {
      Customer: model('Customer', {
        fields: {
          id: field.column(type.Int()).id(),
          email: field.column(type.String()).unique(),
        },
      }),
    },
  }),
);
```

The source also lists the [required capabilities](#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), which the Prisma schema above leaves out only to stay short, together with its first line, `// use prisma-8`.

Prisma ORM offers both languages because teams and agents differ in which of them suits their work.[^POS-11757] But a project has only one *source*, the file or files in which the team writes.[^POS-43377] The config names it.[^POS-43377] The other form can be generated from it, but only for reference.[^POS-43377]

[^POS-11757]: **POS-11757.** A team must be able to write its models in the Prisma Schema Language or in TypeScript. *Applies to:* Every contract. *Why:* [Prisma Schema Language](data-contract/prisma-schema-language.md#prisma-schema-language)
[^POS-43377]: **POS-43377.** A project must have only one source for its contract, which the config names. *Applies to:* Every project. The source can be several files. The other form can be generated from it, but only for reference.

## `contract emit` writes `contract.json`, and its types to `contract.d.ts`

The command reads the source and writes, or *[emits](data-contract/emitting.md)*, the contract, `contract.json`, and its types for TypeScript, `contract.d.ts`.[^POS-37312]

[^POS-37312]: **POS-37312.** `contract emit` must write the contract to `contract.json` and its types for TypeScript to `contract.d.ts`. *Applies to:* Every contract.

The same models and capabilities give the same `contract.json`, whichever way they were written, and the file doesn't say which it was.[^POS-33532][^POS-97115] So no other part of Prisma ORM has to know in which language the source is written, and support for a further language can be added without changing them ([ADR 006](../../architecture%20docs/adrs/ADR%20006%20-%20Dual%20Authoring%20Modes.md)).[^POS-97115]

[^POS-33532]: **POS-33532.** The same models and capabilities must give the same `contract.json`, whether they are written in the Prisma Schema Language or in TypeScript. *Applies to:* Every contract.
[^POS-97115]: **POS-97115.** `contract.json` must not say in which language or where its source was written, so that no other part of Prisma ORM has to know it. *Applies to:* Every contract. Neither a path nor a line number gets into it, and support for a further language can be added without a change to the other parts. *Why:* [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Errors](errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)

Before it writes anything, `contract emit` checks that the source makes sense in itself, for example that a relation leads to a model that exists.[^POS-54679][^POS-16031] It needs no database for this.[^POS-54679] An error names the place in the source.[^POS-35112] If somebody writes `references: [uid]` in `Order`, it points at this line, because `Customer` has no field `uid`. Emitting is fast enough to run on every save, so the team sees its mistakes while it works.[^POS-89427]

[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Applies to:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Why:* [Command line](command-line.md#the-config-names-the-contract-source-the-database-and-the-extensions), [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Errors](errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)
[^POS-16031]: **POS-16031.** `contract emit` must write no file if the contract has a mistake. *Applies to:* Every contract.
[^POS-35112]: **POS-35112.** An error of `contract emit` or of the editor must name the place in the source. *Applies to:* Every mistake whose place is known: the line in the Prisma schema, or the call in TypeScript. *Why:* [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Prisma Schema Language](data-contract/prisma-schema-language.md#the-editor-reports-the-same-mistakes-as-contract-emit), [Errors](errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent), [Writing an error or a warning](errors/writing-errors.md#warnings-of-the-same-kind-are-collected-and-shown-together)
[^POS-89427]: **POS-89427.** Emitting must be fast enough to run on every save. *Applies to:* Every contract.

## The contract separates the models from their storage

The models with their fields and relations stand in one section of `contract.json`, called `domain`.[^POS-60611] Another section, `storage`, describes what the database must have: tables, columns, keys and indexes, or on MongoDB collections.[^POS-60611] Each model also names its table, and the column of each field, so it connects the two sections.[^POS-60611] The field `email` therefore appears three times, here without what surrounds it:

[^POS-60611]: **POS-60611.** The contract must describe the models with their fields and relations in the section `domain`, and separately what the database must have in the section `storage`. *Applies to:* Every contract. The key `storage` of each model names its table and columns, or on MongoDB its collection and the stored name of each field, and so connects the two. That of an owned model names no table or collection.

```jsonc
// in the section "domain", the model Customer has a field
"email": { "nullable": false, "type": { "codecId": "pg/text@1", "kind": "scalar" } }

// still in the model, a key that is called "storage", too, names the table and the column
"storage": { "table": "Customer", "namespaceId": "public", "fields": { "email": { "column": "email" } } }

// in the section "storage", the table Customer has a column
"email": { "codecId": "pg/text@1", "dataType": "pg/text", "nullable": false }
```

Some facts stand in both sections, such as that `email` can't be missing. So whoever needs to know one of them finds it in one section.[^POS-58892] TypeScript needs to know whether a field can be `null`, and a migration whether a column allows `NULL`. `contract emit` writes both from one source, so they agree ([ADR 172](../../architecture%20docs/adrs/ADR%20172%20-%20Contract%20domain-storage%20separation.md)).[^POS-58892]

[^POS-58892]: **POS-58892.** A fact that readers of `domain` and of `storage` both need must stand in both sections, and `contract emit` must write both from one source. *Applies to:* For example whether a field can be missing. The exceptions are the definitions of a value object and of an enum type of PostgreSQL, which stand only in `storage`. *Why:* [Enums and structured data](types-and-values/enums-and-structured-data.md#the-contract-has-an-enums-names-and-values-in-domain-and-only-its-values-in-storage)

A *[relation](../glossary.md#relation)* belongs to a model, and a foreign key to a table.[^POS-48382] The team writes a relation on each model from which it wants to follow it, and gives it a name there. In the example, `customer` on `Order` leads to one customer, and also states the foreign key. `orders` on `Customer` leads back to all their orders. Queries use these names, and the database doesn't know them. So the team can rename `orders` without any change to a table.[^POS-48382]

[^POS-48382]: **POS-48382.** A relation must belong to a model and a foreign key to a table, so that a relation can be renamed without a change to a table. *Applies to:* Every relation. The database doesn't know the names of relations.

A table is called exactly what its model is called, and a column what its field is called.[^POS-13164] Prisma ORM never changes upper and lower case by itself.[^POS-13164] The team writes any other name down, with `@@map` for a table and `@map` for a column ([ADR 264](../../architecture%20docs/adrs/ADR%20264%20-%20A%20model%20names%20its%20storage%20verbatim%2C%20and%20a%20rename%20is%20an%20operation.md)).[^POS-13164]

[^POS-13164]: **POS-13164.** A table must be called exactly what its model is called, and a column what its field is called, unless the author states another name. *Applies to:* Every table and column, and on MongoDB every collection and the stored name of every field. A variant without a name of its own is stored in the table of its base. Prisma ORM never changes upper and lower case by itself. `@@map` and `@map` state another name for one of them, and for a SQL database in TypeScript, the author can also state one rule for all. *Why:* [The contents of contract.json](data-contract/contract-json.md#a-table-has-the-name-of-its-model-unless-it-is-mapped-to-another-name)

## The contract says what the database must have, not how to create it

On models and their storage, the contract describes facts and gives no instructions.[^POS-58799] Prisma ORM decides what to do with them when it plans a migration or runs a query. This is why a foreign key and its index are two entries. Prisma ORM gives the foreign key of `Order` an index on `customerId`, unless the team declines it with `index: false`.[^POS-20847] The index stands in the contract with its own name, and the foreign key refers to this name.[^POS-63298] An entry such as `index: true` at the foreign key would be an instruction to create one, and nobody could read in the contract what the index is called ([ADR 161](../../architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md)).[^POS-63298]

[^POS-58799]: **POS-58799.** On models and their storage, the contract must state facts, and give no instructions for a migration or a query. *Applies to:* The sections `domain` and `storage`. `execution` says with which generator the client makes a value.
[^POS-20847]: **POS-20847.** Prisma ORM must give each relation with a foreign key an index on its columns, unless the author declines it with `index: false` or names another index or key that serves it. *Applies to:* SQL databases, also with `constraint: false`. The index is left out if the primary key, a unique constraint or a unique index without a condition has exactly its columns. The schema of an earlier Prisma version is taken as it is. *Why:* [The contents of contract.json](data-contract/contract-json.md#a-foreign-key-names-the-index-or-key-that-covers-its-source-columns)
[^POS-63298]: **POS-63298.** A foreign key must name the index, the primary key or the unique constraint that serves it, and an index must stand in the contract as an entry with a name of its own. *Applies to:* Every foreign key on a SQL database. There is no entry such as `index: true` at the foreign key. An index or key serves the foreign key only if its first columns are those of the foreign key. The reference is missing if the author has declined the index, or if the schema of an earlier Prisma version has nothing that serves the foreign key. *Why:* [The contents of contract.json](data-contract/contract-json.md#a-foreign-key-names-the-index-or-key-that-covers-its-source-columns)

The same applies to the *[variants](../glossary.md#variant)* of a model. Suppose that the shop has a model `Payment`, with the variants `CardPayment` and `BankTransfer`. `Payment` is their *base*. The contract states the table of each, and no strategy such as "joined": the ORM client sees whether the tables are the same or have to be joined ([ADR 173](../../architecture%20docs/adrs/ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md)).[^POS-55771]

[^POS-55771]: **POS-55771.** The contract must state the table of each variant and its base, and no strategy such as "joined". *Applies to:* Every model with variants on a SQL database. The ORM client sees whether the tables are the same. *Why:* [The contents of contract.json](data-contract/contract-json.md#a-variant-lists-only-the-fields-that-it-adds-to-its-base)

The contract also states what enforces an enum, if something in the database does: for example an enum type of PostgreSQL, or a check constraint, which Prisma ORM adds there to the tables that it manages.[^POS-17520] If it left this open, the same contract could mean different schemas ([ADR 157](../../architecture%20docs/adrs/ADR%20157%20-%20Execution%20enums.md), [Types and values](types-and-values.md)).

[^POS-17520]: **POS-17520.** The contract must state what enforces an enum, if something does. *Applies to:* Every enum. On PostgreSQL, this is a native enum type, or a check constraint in the tables that Prisma ORM manages in full. On MySQL and MariaDB, it is a column of the type `enum(…)`, which an enum with text as its values gets, and which the database enforces only in strict SQL mode, its default. On MongoDB, it is the validator, in the collections that Prisma ORM manages, but not with the schema of a Prisma 6 project, nor in a collection with a field whose stored name has a meaning of its own in Extended JSON. In all other cases, nothing in the database enforces the enum, for example on SQLite and for an enum of integers on MySQL and MariaDB. *Why:* [Types and values](types-and-values.md#on-postgresql-a-check-constraint-enforces-an-enum)

The contract doesn't say how a database gets to this schema.[^POS-58799] If `Customer` was called `User` before, the team states this on the command line of `migration plan`, with `--rename User:Customer`.[^POS-58516] Whoever reads a contract doesn't have to know about migrations ([ADR 348](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md)).

[^POS-58516]: **POS-58516.** If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract. *Applies to:* Every contract source, on every target. In a terminal, the command asks, and the answer counts like the flag. `db update` doesn't ask about a loss of data that the database permits (POS-53894), and then plans a drop and a create if no statement says otherwise. On MongoDB, a model that neither its name nor a statement pairs is taken for the one that had the same collection. *Why:* [Migrations](migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration), [Planning a migration](migrations/planning.md#what-the-planner-decides-asks-and-refuses)

If the application writes a record and leaves out a field, one of three *defaults* can supply the value. A fixed value, as in `@default("open")`, and a function of the database, as in `@default(now())`, are defaults of the column. They stand in `storage`, and the database applies them.[^POS-74365] The third kind is made by the client: `@onCreate(uuid())` gives a new order its id. The database knows nothing of it, so it stands in a section of its own, `execution`, which names the field and the generator that makes the value ([Types and values](types-and-values.md)).[^POS-22880]

[^POS-74365]: **POS-74365.** A fixed default and a default from a function of the database must stand in `storage`, and the database must apply them. *Applies to:* Every default on a SQL database, such as `@default("open")` and `@default(now())`. *Why:* [Types and values](types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)
[^POS-22880]: **POS-22880.** A default that the client makes must stand in the section `execution`, with the field and the name of the generator. *Applies to:* Every such value. For example, `@onCreate(uuid(7))` becomes the generator `uuidv7`. *Why:* [Types and values](types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client), [Generated values](types-and-values/generated-values.md#the-contract-names-the-generator-and-the-client-refuses-to-start-without-it)

The contract doesn't manage the roles of the database.[^POS-34378] It can refer to one, for example in a policy that says which rows this role may read.[^POS-34378] Prisma ORM then checks that the role exists, but never creates a role or grants it privileges.[^POS-34087][^POS-34378] It could also be taken for a catalogue that says which data a company has and who is responsible for it, or for a way to combine the databases of several tenants into one. It is neither.[^POS-91822][^POS-27232]

[^POS-34378]: **POS-34378.** The contract may refer to a role of the database, but must not manage it: Prisma ORM never grants a role privileges. *Applies to:* Every role, for example in a policy that says which rows this role may read.
[^POS-34087]: **POS-34087.** Prisma ORM must check that a role that the contract names exists, and never create or change a role. *Applies to:* PostgreSQL. If the role is missing, `db verify` fails, also if the contract leaves the role to somebody else to manage. Other roles in the database are ignored. *Why:* [PostgreSQL](databases/postgresql.md#prisma-orm-drops-a-policy-only-together-with-its-table-if-the-contract-has-neither)
[^POS-91822]: **POS-91822.** The contract must not become a catalogue of who is responsible for which data. *Applies to:* Every contract.
[^POS-27232]: **POS-27232.** The contract must not become a way to combine the databases of several tenants into one. *Applies to:* Every contract.

## Models have an identity, and value objects such as an address don't

A *[value object](../glossary.md#value-object)* is data without an identity: two addresses with the same content are interchangeable.[^POS-62113] In the shop, `address` is a column of the table `Customer`, and holds the whole address as JSON.[^POS-14904] A value object has no relations and can't be queried by itself.[^POS-62113]

[^POS-62113]: **POS-62113.** A value object must have no identity, no relations and no queries of its own. *Applies to:* Every value object.
[^POS-14904]: **POS-14904.** On a SQL database, a value object must be stored whole, as JSON, in one column. *Applies to:* Every value object on a SQL database.

Each fact about a record has one place in the database where it is kept.[^POS-28169] If it had two, two parts of an application could change it separately, and nobody could rely on it. So each model is stored in one of three ways:[^POS-39298]

[^POS-28169]: **POS-28169.** Each fact about a record must have one place in the database where it is kept. *Applies to:* Every model. If several fields are copied into another model, the copy is a value object and only a snapshot.
[^POS-39298]: **POS-39298.** Each model must be stored in one of three ways: in a table or collection of its own, inside the records of its owner, or, if it is a variant, with its base. *Applies to:* Every model. A variant is stored in the table of its base, or what it adds in a second table.

- **In a table or collection of its own,** like `Customer` and `Order`. The section `roots` lists these models, because a query can begin at them.[^POS-18413] They are called *[aggregate roots](../glossary.md#aggregate-root)*.
- **Inside the records of another model, its *[owner](../glossary.md#owner)*.** A shop on MongoDB, for example, may keep the items of an order inside the document of the order. If each item has an id of its own, it is a model, and its owner is `Order`. Queries reach it through the order ([ADR 177](../../architecture%20docs/adrs/ADR%20177%20-%20Ownership%20replaces%20relation%20strategy.md)).[^POS-92904]
- **With its base, if it is a variant.** What all payments have in common, such as the amount, is kept only in the table of `Payment`.[^POS-39298] What `CardPayment` adds is kept either in the same table or in a second one, which the ORM client joins. `Payment` is the aggregate root, and not `CardPayment`.[^POS-18413]

[^POS-18413]: **POS-18413.** The section `roots` must list the models at which a query can begin, the aggregate roots, and a variant is none. *Applies to:* Every model with a table or collection of its own. The SQL ORM client also offers a variant, as the collection of its base narrowed to it.
[^POS-92904]: **POS-92904.** An application must reach the records of an owned model only through their owner. *Applies to:* Owned models on MongoDB, such as comments that are stored inside a post. *Why:* [MongoDB](databases/mongodb.md#the-contract-says-which-data-is-embedded-in-a-document-and-which-is-referenced)

If the application copies several fields of one model into another, to read them faster, the copy is a value object, and only a snapshot.[^POS-28169] The original remains the model.

Value objects are defined in the section `storage`, because the names of their fields are stored in every row.[^POS-31465] If `street` becomes `line1`, the existing rows still say `street`, and the application finds no `line1` in them. In `storage`, a migration sees this change like the renaming of a column ([ADR 309](../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).[^POS-31465]

[^POS-31465]: **POS-31465.** Value objects must be defined in the section `storage`, so that a migration sees a changed field name. *Applies to:* Every value object, because the names of its fields are stored in every row or document. *Why:* [Enums and structured data](types-and-values/enums-and-structured-data.md#on-postgresql-a-value-object-is-a-jsonb-column-with-a-check-constraint)

## Two models can have the same name in different namespaces

A *[namespace](../glossary.md#namespace)* is a group of models and tables. On PostgreSQL it is a schema, and on MySQL and MongoDB a database. Suppose that the shop takes over a support system, which keeps its own customers in the schema `support`. Its model `Customer` can then stand in the contract beside the shop's.[^POS-18801] `support.Customer` and `public.Customer` are two models with two tables.

[^POS-18801]: **POS-18801.** Two models may have the same name if they are in different namespaces. *Applies to:* Contracts for PostgreSQL, where a namespace is a schema. A contract for MySQL, MariaDB, SQLite or MongoDB has only one namespace.

Prisma ORM tells them apart because it identifies everything in the contract by its namespace, its kind and its name, and by whether it stands in `domain` or `storage`.[^POS-35012] If the team names no namespace, `contract emit` writes the default of the *[target](../glossary.md#target)*, the support of Prisma ORM for one database.[^POS-89320] For PostgreSQL, this is `public`.

[^POS-35012]: **POS-35012.** Prisma ORM must identify everything in the contract by its section, `domain` or `storage`, its namespace, its kind and its name. *Applies to:* Every entry of a contract, and its path in `contract.json` follows this address. *Why:* [The contents of contract.json](data-contract/contract-json.md#each-entry-has-an-address-its-section-its-namespace-its-kind-and-its-name)
[^POS-89320]: **POS-89320.** If the author names no namespace, `contract emit` must write the default namespace of the target into the contract. *Applies to:* Every contract. For PostgreSQL, it is `public`.

On PostgreSQL, a query always names the namespace.[^POS-66817] On a database with a single one, such as SQLite, it writes only `Customer`.[^POS-17899] This is decided by the database, and never by the contract ([ADR 238](../../architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)).[^POS-17899] In a Prisma schema, a name without its namespace means the nearest model: first the one in the same namespace, then the one at the top level.[^POS-69843] Elsewhere, for example in `--rename`, Prisma ORM doesn't choose if several models could be meant, but reports an error ([ADR 223](../../architecture%20docs/adrs/ADR%20223%20-%20Target-owned%20default%20namespace.md)).[^POS-97324]

[^POS-66817]: **POS-66817.** On PostgreSQL, a query must always name the schema of a table, even if the contract has only one. *Applies to:* Every query in the ORM client and the query builder on PostgreSQL, such as `db.sql.public.users`. *Why:* [Databases](databases.md#databases), [Plans, and new ways to write a query](queries/plans.md#the-schema-of-a-table-is-chosen-when-the-query-is-written-and-never-looked-up-again)
[^POS-17899]: **POS-17899.** Whether a query has to name the schema must depend on the database, and never on the contract. *Applies to:* Every database. On one with a single namespace, such as SQLite or MongoDB, the schema is left out, as in `db.sql.users` on SQLite. *Why:* [Plans, and new ways to write a query](queries/plans.md#the-schema-of-a-table-is-chosen-when-the-query-is-written-and-never-looked-up-again)
[^POS-69843]: **POS-69843.** In a Prisma schema, a name without its namespace must mean the nearest declaration: in the same namespace, then at the top level, then among the types of the target and the extensions. *Applies to:* Every name in a Prisma schema. The name of a mixin after `+` never means a type: there, the supplied mixins such as `postgres18` come last. Other namespaces are never searched.
[^POS-97324]: **POS-97324.** If a name without its namespace could mean several models, Prisma ORM must not choose one, but report an error. *Applies to:* Every use of a model's name without its namespace outside a Prisma schema, for example in `--rename`. In a Prisma schema, the nearest declaration is meant. On PostgreSQL, a query always names the namespace.

## The team lists the required capabilities, and Prisma ORM adds none

A *[capability](../glossary.md#capability)* is a feature that not every database or connection has, such as `db.lateral` for lateral joins, or `conn.interactiveTransactions`.[^POS-39994] The contract lists those that the application requires.[^POS-60726] A feature that needs a capability is available only if the capability is on the list.[^POS-35885] So this follows from the contract, and not from the database to which the application happens to be connected.

[^POS-39994]: **POS-39994.** A feature that not every database or connection offers must be a capability. *Applies to:* Every feature of a SQL database or its connection that Prisma ORM uses only where it exists. Operations and data types are none, and neither are the kinds of objects that a target itself adds to the contract, such as policies and extensions of PostgreSQL. Lists as columns and `@@check` do need a capability. A difference only in the words of a statement, which the adapter knows, is none either. *Why:* [Databases: The contract lists the capabilities that the application requires, such as `RETURNING`](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Capabilities](databases/capabilities.md#capabilities), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-60726]: **POS-60726.** The contract must list the capabilities that the application requires. *Applies to:* Every contract for a SQL database. *Why:* [Databases](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#capabilities), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)
[^POS-35885]: **POS-35885.** A feature whose capability the contract doesn't list must be refused, by TypeScript wherever the types can show it, and otherwise by an error that names the capability. *Applies to:* Features of queries, `transaction()`, and what a contract can contain, such as `@@check`, on SQL databases. The exception is what the ORM client can do in another way. *Why:* [Databases](databases.md#if-the-contract-lacks-a-capability-the-orm-client-takes-another-way-or-refuses-the-call), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection), [Queries](queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it)

The team writes the list, and Prisma ORM adds nothing to it.[^POS-14665] There is no default: for an SQL database, `contract emit` refuses a source without a list.[^POS-33714] Nobody has to write each capability by hand. There are ready lists for the versions of a database, and for the driver.[^POS-89890] A Prisma schema includes them as *[mixins](../glossary.md#supplied-mixin)*:

[^POS-14665]: **POS-14665.** Prisma ORM must never add a capability to those that the author of a contract has listed. *Applies to:* Every contract. So every key in a message can be found in the author's own source. *Why:* [Databases](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)
[^POS-33714]: **POS-33714.** A contract for a SQL database must have a list of capabilities, and Prisma ORM must refuse one without it. *Applies to:* The packages for SQL databases, and a source that the config builds itself with `prismaContract` or `prisma7Contract`. There is no default. The exception is whoever calls the contract builders of the SQL family directly: the contract then requires nothing. *Why:* [The contents of contract.json](data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it), [Capabilities](databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)
[^POS-89890]: **POS-89890.** Prisma ORM must supply lists of capabilities, for versions of a database and for each driver, which the author of a contract can include. *Applies to:* SQL databases, for example `postgres18` and `postgresDriver`. PostgreSQL has a list for each supported version. The others have one for their oldest supported version, and a further one only when a feature needs a newer version, so MySQL has only `mysql8_4`. *Why:* [Databases](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)

```prisma
capabilities {
  +postgres18
  +postgresDriver
}
```

So if a message says that the database lacks a capability, it comes from a line that the team itself has written.[^POS-14665]

Before Prisma ORM signs a database, it checks that the database provides its capabilities, and refuses if one is missing.[^POS-88275] The client compares the capabilities of its connection with the contract.[^POS-61587] If one is missing, TypeScript reports an error where it knows the type of the contract, and at run time the client only warns ([ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md), [Databases](databases.md)).[^POS-61587]

[^POS-88275]: **POS-88275.** A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema. *Applies to:* `db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473). *Why:* [Databases](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection), [Running a migration](migrations/running.md#before-the-first-operation), [Supported platforms](supported-platforms.md#prisma-orm-uses-newer-sql-only-if-the-contract-lists-the-capability)
[^POS-61587]: **POS-61587.** The client must check the capabilities of its connection against the contract: if one is missing, creating the client is a type error, and at run time it logs a warning. *Applies to:* Keys that begin with `conn.`, on SQL databases, when the client is first used. The type error needs TypeScript to know the type of the contract. The application can turn the warning off with `verifyContractSignature: false`. *Why:* [Databases](databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection), [Creating and closing a client](runtime-and-middleware/client.md#the-client-logs-to-the-console-if-the-application-passes-no-logger)

## Targets and extensions can add column types and database objects to the contract

What every SQL database has makes up the common part of a contract: tables, columns, keys, and indexes that consist only of columns.[^POS-51411] The rest comes from a target, or from an *[extension](../glossary.md#extension)*, a package that adds something to Prisma ORM: column types, special kinds of indexes, or new kinds of entries, such as the policies for row-level security on PostgreSQL.[^POS-67617][^POS-51411]

[^POS-51411]: **POS-51411.** The common part of a SQL contract must hold only what the SQL databases have in common, such as tables, columns, keys and plain indexes. *Applies to:* Every SQL contract. Column types, special kinds of indexes and new kinds of entries come from a target or an extension.
[^POS-67617]: **POS-67617.** A target must add the kinds of objects that only its database has through interfaces that every target and extension can use, and the framework and the family must have no word for them. *Applies to:* Every such kind in the contract and in migrations, for example the policies for row-level security on PostgreSQL. *Why:* [Databases](databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities), [PostgreSQL](databases/postgresql.md), [PostgreSQL: Row-level security policies are part of the contract, and only the PostgreSQL target interprets them](databases/postgresql.md#row-level-security-policies-are-part-of-the-contract-and-only-the-postgresql-target-interprets-them)

Suppose that the shop wants to show on a map where its customers live. PostgreSQL has a type for places on the globe only with PostGIS, which is an extension of PostgreSQL. To use this type in the contract, the shop needs two things. It adds the package `@prisma/orm-extension-postgis`, an extension of Prisma ORM, to its config. And it declares in the contract that its database must have PostgreSQL's extension:[^POS-42494]

[^POS-42494]: **POS-42494.** The author must declare in the contract each PostgreSQL extension that the database must have, such as `extension postgis {}`. *Applies to:* PostgreSQL. A Prisma extension that brings types for it is added to the config, and doesn't declare it. *Why:* [Extensions](extensions.md#the-contract-can-contain-column-types-and-index-types-from-an-extension)

```prisma
extension postgis {}

model Customer {
  // … the fields from before
  location postgis.Geometry(4326)?
}
```

`extension` is a kind of entry that only the PostgreSQL target has. Because of it, a migration can install PostGIS before it adds the column.[^POS-94466] It is no capability, and neither are the types that an extension brings, because their codecs come with them.[^POS-39994][^POS-58086]

[^POS-94466]: **POS-94466.** A migration must install the PostgreSQL extensions that the contract declares before it creates the tables and columns that use their types. *Applies to:* PostgreSQL. The exception is an extension whose control policy is `external` or `observed`, which Prisma ORM never installs.
[^POS-58086]: **POS-58086.** Neither an adapter nor an extension may declare capabilities. *Applies to:* Every adapter and every extension. What an extension brings is there as soon as the team has added it. *Why:* [The contents of contract.json](data-contract/contract-json.md#the-prefix-of-a-capability-says-whether-the-database-or-the-connection-must-provide-it), [Capabilities](databases/capabilities.md#the-target-descriptor-declares-the-capabilities-of-a-database-and-the-driver-those-of-a-connection), [Extensions](extensions.md#an-extension-cant-replace-an-existing-type-or-function)

In `contract.json`, such an entry stands beside the tables, under the name of its kind.[^POS-38239] The core of Prisma ORM treats it like a table, without knowing what it means, so nothing in the core has to change for it ([ADR 225](../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md), [Extensions](extensions.md)).[^POS-67617][^POS-38239]

[^POS-38239]: **POS-38239.** The core of Prisma ORM must treat an entry whose kind comes from a target or an extension like a table, without knowing what it means. *Applies to:* Every such entry, so nothing in the core has to change for it. It stands beside the tables, under the name of its kind.

## Emitting is deterministic, so CI can check the committed files

`contract emit` gives the same `contract.json` for the same source and config, to the byte, on every machine.[^POS-17300] The file has no trace of where it came from, such as a path or a line number.[^POS-97115] So people and agents can reproduce a contract instead of trusting it, and a hash can stand for it.

[^POS-17300]: **POS-17300.** `contract emit` must give the same `contract.json` and `contract.d.ts` for the same source and config, to the byte, on every machine. *Applies to:* Every contract, with the same version of Prisma ORM, whatever the operating system and the version of Node.js. *Why:* [Supported platforms](supported-platforms.md#the-emitted-contract-is-the-same-on-every-operating-system-and-nodejs-version)

A source in TypeScript is code, and could give another contract each time. So it may only build plain data, and nothing in it may depend on the time or on environment variables.[^POS-13354]

[^POS-13354]: **POS-13354.** A contract source in TypeScript may only build plain data, and nothing in it may depend on the time, chance or the environment. *Applies to:* Every such source. Functions, dates and instances of classes are no plain data. Once the contract is built, nobody changes it. *Why:* [From a source to the files](data-contract/emitting.md#a-typescript-source-has-to-be-deterministic-and-build-plain-data)

`contract.json` and `contract.d.ts` are committed.[^POS-10124] In development, a plugin for the build tool can emit them after each change. CI doesn't trust them, because somebody may have forgotten to emit, or edited them by hand. It runs `contract emit` again, and fails if a file changes ([ADR 008](../../architecture%20docs/adrs/ADR%20008%20-%20Dev%20Auto%20Emit%20CI%20Explicit%20Emit.md)).[^POS-31151] So whoever forgets it finds out in the pull request, and not in production.

[^POS-10124]: **POS-10124.** `contract.json` and `contract.d.ts` must be committed. *Applies to:* Every project.
[^POS-31151]: **POS-31151.** CI must run `contract emit` again and fail if a committed file changes. *Applies to:* Every project, because somebody may have forgotten to emit or edited the files by hand. Only files that CI has checked in this way can be relied on. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [From a source to the files](data-contract/emitting.md#a-build-plugin-emits-during-development-and-ci-runs-contract-emit)

## Hashes identify a contract, and `db verify` compares the database's schema with it

When Prisma ORM signs a database, it records two hashes of the contract there.[^POS-23355] Before that, it checks that the schema *satisfies* the contract, which means that the schema has everything that the contract lists.[^POS-43362][^POS-60521] From then on, a comparison of hashes shows whether two sides agree on the storage and on the required capabilities:

[^POS-23355]: **POS-23355.** When Prisma ORM signs a database, it must record the storage hash and the profile hash of the contract there. *Applies to:* Every database that Prisma ORM signs. No signature records the execution hash. It is in a database only inside a contract that the contract store keeps, and nothing reads it there.
[^POS-43362]: **POS-43362.** A migration that doesn't do what it promises must not change the signature: the signature may name a contract only if the schema satisfies it. *Applies to:* Every contract space, on every target, in every command that signs. The exception is the Prisma contract space, because introspection hides its tables. For a contract in the middle of a path, `db migrate` relies on the checks of the operations. *Why:* [Migrations](migrations.md), [Migrations: `db migrate` checks the database before and after each operation](migrations.md#db-migrate-checks-the-database-before-and-after-each-operation), [Running a migration](migrations/running.md#running-a-migration)
[^POS-60521]: **POS-60521.** A schema must count as satisfying a contract if it has everything that the contract lists, and it may have more. *Applies to:* Every target, in every command that verifies or signs. The exception is a row-level security policy on PostgreSQL that the contract doesn't mention, on a table whose control policy is `managed` or `tolerated`. Another exception is row-level security that is on for a table whose model has no `@@rls`. An object with the control policy `observed` may also be missing or differ. `db verify --strict` also reports what else the contract doesn't list, except extensions and roles of PostgreSQL, what is extra on an `external` table, and extra columns on a `tolerated` one.

- Before a migration runs, `db migrate` compares the signature with the contract from which the migration starts, and stops if they differ.[^POS-72669]
- When an application first uses an SQL database, the runtime compares the signature with its own contract, and warns ([Runtime and middleware](runtime-and-middleware.md)).[^POS-35519]
- Each plan of a query carries a hash of the contract for which it was built.[^POS-88755]

[^POS-72669]: **POS-72669.** `db migrate` must compare the signature with the `from`-contract of each migration before it runs the migration, stop if they differ, and write the `to`-contract into the signature after it. *Applies to:* Every migration on the path, in each contract space, on every target. A contract space without a signature counts as satisfying only the empty contract. After the last migration, it writes the signature only once the schema has been compared (POS-43362), except in the Prisma contract space. *Why:* [Migrations](migrations.md#db-migrate-checks-the-database-before-and-after-each-operation), [Running a migration: The signature is updated after each migration](migrations/running.md#the-signature-is-updated-after-each-migration), [Running a migration: If a run stops halfway](migrations/running.md#if-a-run-stops-halfway)
[^POS-35519]: **POS-35519.** When an application first uses a SQL database, the runtime must compare the contract signature with its own contract, and only warn if they differ. *Applies to:* Every client on a SQL database, unless the application turns it off with `verifyContractSignature: false`. *Why:* [Errors](errors.md#prisma-orm-warns-about-a-problem-that-neednt-stop-the-work), [Runtime and middleware](runtime-and-middleware.md), [Runtime and middleware: The client warns if a SQL database was last signed for another contract, and runs the query all the same](runtime-and-middleware.md#the-client-warns-if-a-sql-database-was-last-signed-for-another-contract-and-runs-the-query-all-the-same)
[^POS-88755]: **POS-88755.** A plan must name the contract for which it was built, by its hash. *Applies to:* Every plan on every database, whatever builds it. *Why:* [Queries](queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [Plans, and new ways to write a query: A query plan says what a query means, and an execution plan has the SQL text](queries/plans.md#a-query-plan-says-what-a-query-means-and-an-execution-plan-has-the-sql-text), [Plans, and new ways to write a query: SQL and MongoDB each have their own kind of plan](queries/plans.md#sql-and-mongodb-each-have-their-own-kind-of-plan), [Plans, and new ways to write a query: A new way to write queries is free in its form, but its plans follow the rules of all plans](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans)

If somebody has changed a table by hand, the hashes still agree. So `db verify` also compares the tables, columns and indexes of the database with the contract ([Migrations](migrations.md)).[^POS-66590]

A contract has up to three hashes, and each is computed from one section of the file.[^POS-62493] So a hash changes only with its section, and Prisma ORM can tell from it what a change needs ([ADR 332](../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)):

[^POS-62493]: **POS-62493.** Each hash of a contract must be computed from one section of the file: the storage hash of `storage`, the profile hash of the required capabilities, and the execution hash of `execution`. *Applies to:* Every contract. One without the section `execution` has no execution hash, and nothing compares this hash. No hash covers anything else, such as `domain`, `meta`, `_generated`, `extensions`, `formatVersion`, the family or the target. *Why:* [The contents of contract.json](data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes)

| Change | Which hash changes | What has to follow |
| --- | --- | --- |
| `street` in `Address` becomes `line1` | the *[storage hash](../glossary.md#storage-hash)*, of the section `storage`[^POS-60420] | a migration |
| the application requires one more capability | the *[profile hash](../glossary.md#profile-hash)*, of the list of capabilities | the database is checked and signed again, with `db sign`[^POS-34207] |
| the ids of orders are made with `uuid(7)` instead of `uuid()` | the *[execution hash](../glossary.md#execution-hash)*, of the section `execution` | nothing: no signature records this hash, and nothing compares it[^POS-23355] |
| the relation `orders` is renamed to `purchases` | none, because no hash covers `domain`[^POS-62493] | nothing in the database, but code that uses `orders` has to change |

[^POS-60420]: **POS-60420.** Every change of a contract that needs a migration must change the storage hash. *Applies to:* Every change of the section `storage`, such as another name for a field of a value object. A migration that changes only data has the same contract at both ends.
[^POS-34207]: **POS-34207.** If only the list of capabilities that a contract requires has changed, `db sign` must record the hash of the new list in the signature, without a migration and without any DDL. *Applies to:* Every SQL database whose change policy permits `reconcile`, after a check that it provides the capabilities. *Why:* [Running a migration](migrations/running.md#the-signature-is-updated-after-each-migration)

A migration names its `from`-contract and its `to`-contract by their storage hash.[^POS-89381] So the rules by which hashes are computed don't change within a major version, and this also binds families and targets that others build.[^POS-72825] Otherwise, after an upgrade, the hash of the shop's contract would match no signature and no migration any more, although nobody has changed a model.

[^POS-89381]: **POS-89381.** A migration must name its `from`-contract and its `to`-contract by their storage hash. *Applies to:* Every migration. One from the empty contract has `null` as its `from`.
[^POS-72825]: **POS-72825.** The rules by which the hashes of a contract are computed must not change within a major version. *Applies to:* Every contract, also in families and targets that others build. Otherwise a contract that nobody has changed would match no signature and no migration after an upgrade.

## Queries take their types from the contract, without generated client code

`contract.d.ts` contains only types.[^POS-24901] Prisma 7 also generated the code of a client. In Prisma 8, the query builders and the ORM client create their methods while the application runs, from the contract that it gives them.[^POS-24901] This keeps the application's bundle small and the editor fast ([ADR 007](../../architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)).

[^POS-24901]: **POS-24901.** Prisma ORM must generate no client code: `contract.d.ts` contains only types, and the query builders and the ORM client create their methods from the contract while the application runs. *Applies to:* Every application. *Why:* [Supported platforms](supported-platforms.md#an-application-loads-prisma-orm-as-plain-javascript-without-a-native-binary)

The application loads the contract, names its type, and passes it to the client:

```ts
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export const db = postgres({ contract, url: process.env['DATABASE_URL']! });
```

From then on, TypeScript knows that the `address` of a customer can be `null`.

If the source is in TypeScript, `defineContract` returns the contract as a value in memory, with the same content as the file. The application can pass it to the client directly, without emitting ([ADR 274](../../architecture%20docs/adrs/ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value%2C%20so%20every%20other%20option%20is%20inferred.md)).[^POS-50891] Its types follow the same rules as those in `contract.d.ts`, so the two can't differ.[^POS-74986]

[^POS-50891]: **POS-50891.** An application whose source is in TypeScript may pass the contract to the client as a value, without emitting it. *Applies to:* Every value that `defineContract` returns, with the same content as `contract.json`.
[^POS-74986]: **POS-74986.** The types of a contract must follow the same rules whether they come from a TypeScript source or from `contract.d.ts`. *Applies to:* Every contract. *Why:* [From a source to the files](data-contract/emitting.md#contractdts-names-the-models-and-typescript-computes-most-field-types)

## Tools read `contract.json`, and never run the contract source

The commands for migrations, Studio and hosted services read this file, and never run the source, also if it is in TypeScript.[^POS-26203] It contains data and no code.[^POS-84006] So they see the same contract everywhere, and don't have to run code that they don't know ([ADR 097](../../architecture%20docs/adrs/ADR%20097%20-%20Tooling%20runs%20on%20canonical%20JSON%20only.md)).[^POS-26203]

[^POS-26203]: **POS-26203.** Tools must read `contract.json`, and never run the contract source, also if it is in TypeScript. *Applies to:* The commands that plan migrations, or that change or check a database, such as `db update` and `db verify`, and Studio and hosted services. `contract emit` and `contract print` read the source, because this is their task. Commands still load `prisma.config.ts`, and `db migrate` evaluates `migration.ts` for a check. *Why:* [Command line](command-line.md#the-config-names-the-contract-source-the-database-and-the-extensions), [Structures that recur in the code](packages-and-layering/recurring-structures.md#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory)
[^POS-84006]: **POS-84006.** A contract must contain only data and no executable logic. *Applies to:* Every contract. *Why:* [From a source to the files](data-contract/emitting.md#a-typescript-source-has-to-be-deterministic-and-build-plain-data), [Migrations](migrations.md#a-contract-describes-the-schema-that-the-application-needs), [Types and values](types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client), [Generated values](types-and-values/generated-values.md#the-contract-names-the-generator-and-the-client-refuses-to-start-without-it)



The file holds no records and no passwords, so it is safe to commit.[^POS-20160] The contract signature and the *[ledger](../glossary.md#ledger)*, the log of migrations in the database, hold no data of the application either, except values that an author wrote into an operation of a migration.[^POS-20160]

[^POS-20160]: **POS-20160.** Neither `contract.json` nor the contract signature nor the ledger may hold data of the application, and `contract.json` must hold no passwords. *Applies to:* Every contract and every database. The ledger does hold the operations that ran, with the values that their author wrote into them.

The file says in which version of the format it is written, and Prisma ORM checks this before anything else.[^POS-23366] It refuses a file in a newer format, which it could misread, and says that a newer release has written it.[^POS-29807] A file that states no version is refused, too.[^POS-29807] Each release of Prisma 8 can read what any earlier one from 8.0.0 on has written ([ADR 331](../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).[^POS-90446]

[^POS-23366]: **POS-23366.** `contract.json` must state the version of its format, and Prisma ORM must check it before anything else. *Applies to:* Every contract.
[^POS-29807]: **POS-29807.** Prisma ORM must refuse a `contract.json` in a newer format than it knows, or one that states no version. *Applies to:* Every contract. For a newer format, the message says that a newer release has written the file.
[^POS-90446]: **POS-90446.** Each release of Prisma 8 must be able to read every `contract.json` that an earlier release from 8.0.0 on has written. *Applies to:* Every release of Prisma 8. What only a family or target below GA writes is final only when it is GA.

A contract that is stored with an old migration may break a rule that was added later. The team can still plan a migration from it, but a client for a SQL database refuses it ([The contents of `contract.json`](data-contract/contract-json.md#migration-plan-accepts-a-stored-contract-that-breaks-a-newer-rule)).[^POS-24030]

[^POS-24030]: **POS-24030.** Prisma ORM must be able to plan a migration from a stored contract that breaks a rule which was added later. *Applies to:* Contracts that an earlier release from 8.0.0 on has written. Only their format version, their storage hash and their structure are checked. A client for a SQL database refuses such a contract, while one for MongoDB still runs a contract that 8.0.1 wrote. *Why:* [The contents of contract.json](data-contract/contract-json.md#migration-plan-accepts-a-stored-contract-that-breaks-a-newer-rule)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [The contents of contract.json](data-contract/contract-json.md): What stands where in contract.json, and what each part means: the sections of the file, how an entry is addressed, fields, relations, stored names, owned models, variants, foreign keys with their indexes, how db verify recognizes them in a database, what is left out as a default, and what is checked when a stored contract is read. For example: a relation or a foreign key always states the namespace to which it leads. Why the contract is designed this way belongs to "Data contract".
- [From a source to the files](data-contract/emitting.md): How contract.json and contract.d.ts come about: what a source provider has to deliver, the steps of emitting, what is checked, what contract.d.ts contains, when development and CI emit, and how the schema of an earlier Prisma version is read. For example: the emitter returns the texts of the files and writes none itself. What the files say belongs to "The contents of contract.json".
- [Prisma Schema Language](data-contract/prisma-schema-language.md): How a contract is written in the Prisma Schema Language: its fixed grammar, a Prisma schema in several files, blocks and attributes, and what targets and extensions add to them, types and aliases, raw SQL and other tagged literals, mixins, and what the editor reports. For example: an extension never changes the grammar. What a model, a relation or a default means belongs to "Data contract".

**ADR**

- [ADR 004: Storage Hash vs Profile Hash (formerly “core hash”)](../../architecture%20docs/adrs/ADR%20004%20-%20Storage%20Hash%20vs%20Profile%20Hash.md)
- [ADR 006: Dual Authoring Modes (PSL-first and TS-first) with a Single Canonical Artifact](../../architecture%20docs/adrs/ADR%20006%20-%20Dual%20Authoring%20Modes.md)
- [ADR 007: Types-Only Emission and No Runtime Client Codegen](../../architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)
- [ADR 008: Dev Auto-Emit, CI Explicit Emit](../../architecture%20docs/adrs/ADR%20008%20-%20Dev%20Auto%20Emit%20CI%20Explicit%20Emit.md)
- [ADR 010: Canonicalization Rules for contract.json](../../architecture%20docs/adrs/ADR%20010%20-%20Canonicalization%20Rules.md)
- [ADR 032: Dev Auto-Emit Integration (Vite/Next/esbuild)](../../architecture%20docs/adrs/ADR%20032%20-%20Dev%20Auto%20Emit%20Integration.md)
- [ADR 035: Dual authoring conflict resolution](../../architecture%20docs/adrs/ADR%20035%20-%20Dual%20Authoring%20Conflict%20Resolution.md)
- [ADR 096: TS-authored contract parity & purity rules](../../architecture%20docs/adrs/ADR%20096%20-%20TS-authored%20contract%20parity%20%26%20purity%20rules.md)
- [ADR 097: Tooling runs on canonical JSON only](../../architecture%20docs/adrs/ADR%20097%20-%20Tooling%20runs%20on%20canonical%20JSON%20only.md)
- [ADR 099: Contract authoring lint rules](../../architecture%20docs/adrs/ADR%20099%20-%20Contract%20authoring%20lint%20rules.md)
- [ADR 100: CI contract emission trust model](../../architecture%20docs/adrs/ADR%20100%20-%20CI%20contract%20emission%20trust%20model.md)
- [ADR 121: Contract.d.ts structure and relation typing](../../architecture%20docs/adrs/ADR%20121%20-%20Contract.d.ts%20structure%20and%20relation%20typing.md)
- [ADR 159: Definition-only contracts and separate TypeMaps for lane typing](../../architecture%20docs/adrs/ADR%20159%20-%20Definition-only%20contracts%20and%20type-only%20codec-operation%20maps.md)
- [ADR 161: Explicit foreign key constraint and index configuration](../../architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md)
- [ADR 163: Provider-invoked source interpretation packages](../../architecture%20docs/adrs/ADR%20163%20-%20Provider-invoked%20source%20interpretation%20packages.md)
- [ADR 166: Referential actions for foreign keys](../../architecture%20docs/adrs/ADR%20166%20-%20Referential%20actions%20for%20foreign%20keys.md)
- [ADR 172: Contract domain-storage separation](../../architecture%20docs/adrs/ADR%20172%20-%20Contract%20domain-storage%20separation.md)
- [ADR 173: Polymorphism via discriminator and variants](../../architecture%20docs/adrs/ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md)
- [ADR 174: Aggregate roots and relation strategies](../../architecture%20docs/adrs/ADR%20174%20-%20Aggregate%20roots%20and%20relation%20strategies.md)
- [ADR 177: Ownership replaces relation strategy](../../architecture%20docs/adrs/ADR%20177%20-%20Ownership%20replaces%20relation%20strategy.md)
- [ADR 178: Value objects in the contract](../../architecture%20docs/adrs/ADR%20178%20-%20Value%20objects%20in%20the%20contract.md)
- [ADR 179: Union field types](../../architecture%20docs/adrs/ADR%20179%20-%20Union%20field%20types.md)
- [ADR 181: Contract authoring DSL for SQL](../../architecture%20docs/adrs/ADR%20181%20-%20Contract%20authoring%20DSL%20for%20SQL%20TS%20authoring.md)
- [ADR 182: Unified contract representation](../../architecture%20docs/adrs/ADR%20182%20-%20Unified%20contract%20representation.md)
- [ADR 210: Index-type registry](../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)
- [ADR 221: Contract IR is structured as two planes (`domain` and `storage`) with a uniform entity coordinate and a pack-contributed entity-kind mechanism](../../architecture%20docs/adrs/ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md)
- [ADR 223: Target-owned default namespace](../../architecture%20docs/adrs/ADR%20223%20-%20Target-owned%20default%20namespace.md)
- [ADR 224: Namespace concretions address entities by coordinate](../../architecture%20docs/adrs/ADR%20224%20-%20Namespace%20concretions%20address%20entities%20by%20coordinate.md)
- [ADR 225: Three-layer extensibility for pack-contributed entity kinds](../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)
- [ADR 233: ContractView is a typed, by-name accessor over a contract](../../architecture%20docs/adrs/ADR%20233%20-%20ContractView%20is%20a%20typed%20by-name%20accessor%20over%20a%20contract.md)
- [ADR 250: Models and views are emitted from the contract](../../architecture%20docs/adrs/ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md)
- [ADR 252: An earlier Prisma version's schema is a contract source](../../architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version%27s%20schema%20is%20a%20contract%20source.md)
- [ADR 258: List cardinality has independent container and element nullability](../../architecture%20docs/adrs/ADR%20258%20-%20List%20cardinality%20has%20independent%20container%20and%20element%20nullability.md)
- [ADR 264: A model names its storage verbatim, and a rename is an operation](../../architecture%20docs/adrs/ADR%20264%20-%20A%20model%20names%20its%20storage%20verbatim%2C%20and%20a%20rename%20is%20an%20operation.md)
- [ADR 267: A table may hold columns its model does not map](../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md)
- [ADR 277: An emitted contract gets its type from `contractFromJson`, not from a declaration file next to the JSON](../../architecture%20docs/adrs/ADR%20277%20-%20An%20emitted%20contract%20gets%20its%20type%20from%20contractFromJson%2C%20not%20from%20a%20declaration%20file%20next%20to%20the%20JSON.md)
- [ADR 301: Prisma 8 has no `relationMode = "prisma"`](../../architecture%20docs/adrs/ADR%20301%20-%20Prisma%208%20has%20no%20relationMode%20prisma.md)
- [ADR 306: One plain-data definition and one builder per family](../../architecture%20docs/adrs/ADR%20306%20-%20One%20plain-data%20definition%20and%20one%20builder%20per%20family.md)
- [ADR 309: Value objects are storage entities, and a discriminator column names a value set](../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)
- [ADR 312: A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants](../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)
- [ADR 319: Prisma 8 never derives a back-reference](../../architecture%20docs/adrs/ADR%20319%20-%20Prisma%208%20never%20derives%20a%20back-reference.md)
- [ADR 321: An extension in the unbound namespace is found through the search_path, never in Prisma's schema](../../architecture%20docs/adrs/ADR%20321%20-%20An%20extension%20in%20the%20unbound%20namespace%20is%20found%20through%20the%20search_path%2C%20never%20in%20Prisma%27s%20schema.md)
- [ADR 324: Generated files import from the module the facade names](../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)
- [ADR 332: A hash covers what a contract means, by rules that do not change within a major](../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)
- [ADR 335: A contract lists the capabilities it requires](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)

**Design Doc**

- [Data Contract](../../architecture%20docs/subsystems/1.%20Data%20Contract.md): Decides what a contract may contain: no traces of its source files, names of tables taken exactly from models, two planes with namespaces, and who may add what. What it says of index names is old (ADR 243). Explains the structure of `contract.json`, enums and the checks derived from them, the classes in memory, and how a contract is written, emitted, signed and compared with a database.
- [Contract Emission — Canonicalization, Types, Validation](../../architecture%20docs/subsystems/2.%20Contract%20Emitter%20%26%20Types.md): Decides what emitting a contract has to guarantee: the same files for the same intent, no trace of the source in them, no file access in the emitter, and which check a contract passes before it runs. Explains the steps from a source to `contract.json` and `contract.d.ts`, how the types are generated, and how a contract is loaded again.

**Pages of other subjects that concern this one**

- [ADR 009: Deterministic Naming Scheme for Constraints](../../architecture%20docs/adrs/ADR%20009%20-%20Deterministic%20Naming%20Scheme.md) (Migrations): A constraint or index without a name gets one built from table, columns and a suffix, such as `post_user_id_fkey`. For an index, this is only the first part, and a hash of its content follows. `name:` on an index is such a first part, and `map:` is the exact name. The rules here on lower case, shortening with SHA-1 and hashes of names are not how it works today.
- [ADR 105: Contract extension encoding](../../architecture%20docs/adrs/ADR%20105%20-%20Contract%20extension%20encoding.md) (Extensions): What an extension adds to a contract stands as plain JSON under `extensions.<namespace>`, without code. Extensions don't override core types and declare no capabilities. What the record says of decorations and constructs no longer holds: what an extension adds are entities of the contract (ADR 225).
- [ADR 106: Canonicalization for extensions](../../architecture%20docs/adrs/ADR%20106%20-%20Canonicalization%20for%20extensions.md) (Extensions): What extensions put in a contract is written in one fixed form, so that the same content always gives the same hash: sorted keys, defaults left out, and a schema that says whether the order of a list matters. The rules are for the decorations and constructs of ADR 105, which no longer hold.
- [ADR 186: Codec-dispatched type rendering](../../architecture%20docs/adrs/ADR%20186%20-%20Codec-dispatched%20type%20rendering.md) (Types and values): The codec decides which TypeScript type a field has, and no family overrides this. `contract.d.ts` lists the resulting type of every field in `FieldOutputTypes`, while the field itself keeps the parameters that `contract.json` has. A type that follows from parameters, such as `Vector<1536>`, is now declared once as a type function. `renderOutputType` remains for types that only text can express.
- [ADR 212: Contract spaces](../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md) (Extensions): An extension that installs tables or other objects ships its own contract and migrations, a *contract space*. Prisma plans, applies and verifies it like the application's, but before it. The project's repository holds a copy of its files, so applying and verifying don't need the package. Each space has its own signature in the database. Removing an extension drops nothing that it created.
- [ADR 224: Control policy: a framework-locked vocabulary with family-owned dispatch](../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md) (Migrations): Each stored object in a contract has a control policy, which says whether Prisma may change it and how strictly it is checked: `managed` (the default), `tolerated`, `external` or `observed`. It comes from the object, or else from the contract's default. Only the framework adds values. Under the default `external`, no object can be managed. Columns and namespaces have no policy of their own.
- [ADR 226: Cross-contract foreign-key references](../../architecture%20docs/adrs/ADR%20226%20-%20Cross-contract%20foreign-key%20references.md) (Extensions): An application can declare a foreign key to a table that an extension owns, such as `supabase:auth.AuthUser`, in the same way as to its own. The database then enforces it. The ORM can't follow such a relation: this is a type error, and refused at run time. An extension can never refer to the application's models, and extensions can't depend on each other in a circle.
- [ADR 234: Content-addressed wire names for Postgres-normalized objects](../../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md) (Migrations): PostgreSQL rewrites the SQL text of policies and similar objects, so it can't be compared. Their name in the database is therefore the user's prefix and a hash of the content, and two objects are equal if their names are. The same hash with another prefix is a rename. An object with an exact name (`map:`, `@@map`) is compared by content. A change to how text is normalized changes names.
- [ADR 243: Name-identified indexes and exact-name adoption](../../architecture%20docs/adrs/ADR%20243%20-%20Name-identified%20indexes%20and%20exact-name%20adoption.md) (Migrations): Every SQL index is identified by its name: a prefix, written or derived, and a hash of its content. So indexes on expressions and partial indexes can be declared and checked. With `map:`, an index keeps exactly the name that it has, and is compared by content. `contract infer` writes this, to adopt a database without changes. Primary keys, foreign keys and unique constraints are outside the rule.
- [ADR 244: Check constraints are opaque wire-named expressions](../../architecture%20docs/adrs/ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md) (Migrations): The contract holds a check constraint as SQL text that Prisma never parses. Its name ends in a hash of the text, and two checks are the same if their names are. A check adopted under its existing name is compared by its text. Enums and lists get checks on PostgreSQL, only in tables that Prisma manages, and no column can opt out. A check edited in the database under the same name goes unnoticed.
- [ADR 254: Data types and casts](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md) (Types and values): Each value has a data type, such as `pg/int8`. It alone defines the type's name in the database, its parameters, and the one form of a value in the contract. A codec only converts this value for the application and the database. A written value needs the column's type, or a cast that this type declares, and is never rounded. Dates, JSON and bytes have a tag, but MongoDB's calendar date is text.
- [ADR 275: Client generators are field attributes, and a type alias is expanded into each column](../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md) (Types and values): `@default` is only what the database writes. The client's values are written `@onCreate(uuid())` or `@onUpdate(now())`, and the column's codec picks the generator. A type alias may carry these attributes, but not `@id` or `@unique`. The contract stores only the columns, not the alias. Field presets and `@updatedAt` are refused: write `@onCreate(now()) @onUpdate(now())` or `temporal.UpdatedAt`.
- [ADR 317: MongoDB indexes carry their names](../../architecture%20docs/adrs/ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md) (Migrations): Each index in a MongoDB contract has a name: the written one, MongoDB's default such as `email_1`, or Prisma 6's for a Prisma 6 schema. Two indexes of a collection with one name are refused. Migrations create, drop and check an index by name. The planner pairs indexes by content, without a hash in the name, and drops and creates one whose name changed. `db verify` reports a different name.
- [ADR 331: Stored files carry a format version, and a reader refuses one it does not know](../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) (Versions and support): Contracts, snapshots, migrations and refs carry a `formatVersion`. Every Prisma 8 release from `8.0.0` on reads what earlier ones wrote. A release refuses a newer version and unknown fields, except in named open places, so even a new optional field needs a new version, except in what only a family or target below GA writes. It writes the oldest version that holds the data. Operations that pre-releases wrote stay readable in all of Prisma 8.
- [ADR 348: Migration intent is stated on the command line, not in the contract](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md) (Migrations): If a change could mean several things, the user says which with `--rename`, `--delete`, `--convert` or `--backfill`, in the contract's names. The contract source has no hint. The planner never guesses a rename, except that MongoDB pairs models by collection. It asks before data is lost unless the database's policy permits it. SQL and values belong in `migration.ts`, not on the command line.

**Pages that aren't binding**

- [`fixtures:emit` and `fixtures:check` — what they gate (and what they don't)](../../onboarding/fixtures-emit-and-check.md): What the commands `pnpm fixtures:emit` and `pnpm fixtures:check` do. The check shows that the emitter still writes the same contracts for the repository's fixtures. It doesn't show that the migration planner still plans the same operations, and the page names the tests that do.
- [Capabilities Reference](../../reference/capabilities.md): Which capabilities are there, which version of each database provides them, how does a contract list them, and where is each one checked? Has the tables for PostgreSQL, MySQL, MariaDB and SQLite, what an empty list means, how to rewrite the contract of a release candidate, and which capabilities decide how the ORM client loads related records.

<!-- recall:end -->
