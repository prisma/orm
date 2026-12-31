---
type: Subject Page
title: "Data contract"
description: "What the contract between an application and its database binds each of them to, what Prisma ORM refuses or reports if one of them breaks it, how `contract emit` makes the contract from your models and how a database is signed with it, what belongs in a contract, and what a change to it means for the database. For example: a new name for a relation changes nothing in the database, and a new name for a field of a value object does. The keys of the file are on \"The contents of contract.json\", and how a database is changed so that it satisfies a contract is on \"Migrations\"."
x-belongs-to: /design/overview.md
---

# Data contract

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The *[contract](../glossary.md#contract)*, in full the *data contract*, lists the tables, columns, types and *capabilities*, features that not every database has, on which your application depends, and binds both the application and its database. The database must provide everything on the list, the application may use nothing else, and Prisma ORM enforces both. It can't prevent every breach: if you write a query as SQL text, for example, nobody checks the names in it before the database runs it.

An application has one contract, the file `contract.json`. With two, nobody would know which one counts. So no part of Prisma ORM looks elsewhere for the application's models, tables or required capabilities: not in a setting, not in your models, and not in the connected database. (An extension of Prisma ORM that needs tables of its own brings a contract for these.)

Even a new name for a field can change what the database must have. The example on this page is a shop on PostgreSQL. It stores customers, their addresses and their orders:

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

An address is stored in a single column, as JSON. So the names of its fields are in every row that has an address: `{"street": "Main St", "city": "Oslo", "country": "Norway"}`. When the shop begins to deliver to post boxes, you rename `street` to `line1`. In the code, this looks harmless. But production has thousands of addresses that say `street`.

## The database must have everything that the contract lists, your application may use nothing else, and Prisma ORM enforces both

On a SQL database, **your code** can name only the models, fields, tables and columns that the contract lists, except in *raw SQL*, a statement that you write as text. TypeScript refuses any other name. So once the contract says `line1`, your editor marks the places in the code that still say `street`. In raw SQL, nobody checks the names before the database runs it. (On MongoDB, too, the ORM client works with the models and fields of the contract, [Queries on MongoDB](queries/mongodb.md).)

Prisma ORM offers a feature that not every SQL database or connection has, a *[capability](databases/capabilities.md)*, only if the contract lists it. So your application doesn't come to depend on something that nobody has agreed on. PostgreSQL, for example, can return the rows that an `INSERT` has written. If your contract doesn't list this capability, `db.returning`, Prisma ORM doesn't use it, and the ORM client reads the new rows with a second statement. Where there is no such other way, the feature is refused, by TypeScript if the types can show it, and else by an error that names the capability. You write the list yourself, and Prisma ORM never adds to it, so each capability in it comes from what you have written. Only in raw SQL does Prisma ORM not notice which capabilities you use.

**The database** must have every table, column, key and index that the contract lists, and the capabilities that the contract requires of it. Then it *satisfies* the contract. There is one exception: if the contract marks a table as `observed`, because somebody else may change it at any time, a difference there is only a warning. The database may also have more than the contract lists, such as an index that somebody has added by hand. But row-level security that somebody has added usually counts as a difference, because it can change which rows a query reads ([Verifying and signing a database](migrations/verifying.md#a-database-may-have-more-than-its-contract-lists)).

**Prisma ORM** checks the database before it *signs* it, that is, before it records in the database which contract it has checked it against. `db verify` checks it again whenever you want, for example in each deploy:

| Part of the contract | Whom it binds | What Prisma ORM does if it is broken |
| --- | --- | --- |
| Models, fields and relations | your code | On a SQL database, TypeScript refuses the code, except in raw SQL |
| Tables, columns, keys and indexes | the database | The database isn't signed, and `db verify` fails |
| Capabilities of the database, such as `db.returning` | the database | The same |
| Capabilities of the connection, such as transactions | the connection that your application opens | Creating the client is a type error, if TypeScript knows the contract. When the client is first used, Prisma ORM also logs a warning |

## `contract emit` writes the contract from the models in your code

The command `contract emit` reads your models and writes two files, which you commit: the contract, `contract.json`, and its types for TypeScript, `contract.d.ts`. A *[model](../glossary.md#model-entity)*, such as `Customer`, describes something of which the application stores records with an identity. You write the models in the Prisma Schema Language, as above, or in TypeScript. This is `Customer` in TypeScript, with two fields:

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

`requiredCapabilities` is the list of capabilities, which a contract for a SQL database needs. Prisma ORM supplies `postgres18`, a list of those that PostgreSQL 18 has, and `postgresDriver`, a list of those that the driver's connection has. (A Prisma schema has such a list, too, and begins with the line `// use prisma-8`. Both are left out above, to keep the example short.)

A project has a single *contract source*, the file or files with your models in one of the two languages, and its config names it. Both give the same contract, and nothing after `contract emit` depends on your choice.

`contract emit` also checks the contract source, and needs no database for this. If you misspell the model to which a relation leads, you learn it at once ([Emitting the contract](data-contract/emitting.md)).

In `contract.json`, the field `email` is in the section on models and in the section on the database:

```jsonc
// a field of the model Customer
"email": { "nullable": false, "type": { "codecId": "pg/text@1", "kind": "scalar" } }

// a column of the table Customer
"email": { "codecId": "pg/text@1", "dataType": "pg/text", "nullable": false }
```

The first entry says what your code gets: an email address that is never missing. The second says what the database must have: a column of the type `text` that doesn't allow `NULL`. Both name the *[codec](../glossary.md#codec)* `pg/text@1`, which converts the value between the database and your code.

## A signature in the database names the contract against which Prisma ORM has checked it

Prisma ORM *signs* a database when it has checked that the database has everything in the contract: it writes the *[contract signature](../glossary.md#contract-signature)* into it, which says which contract this was. Only `db sign` and the commands that change the schema do so. `db sign` compares the schema with the contract and, on a SQL database, checks that the version of the server has the required capabilities. `db migrate`, which runs migrations, checks the capabilities before it changes your tables, and compares the schema at the end of its run.

A database has to be signed again when a new contract requires something else of it. If its schema doesn't satisfy the new contract, it is changed first ([Migrations](migrations.md)).

In the shop, production is signed with the contract that says `street`. The contract that says `line1` is so far only a file in your repository, and no database has been signed with it.

## Prisma ORM refuses a query for another contract than the application's, and a migration from another one than the database's

A *plan* describes a query before it runs, and names the contract for which it was planned. Prisma ORM doesn't run a plan that was made for another contract than the application's ([Runtime and middleware](runtime-and-middleware.md)). In the same way, `db migrate` doesn't start a migration on a database that is signed with another contract than the one at which the migration starts.

For both, two contracts are the same if they require the same tables, columns and other stored things. Contracts that differ only in the name of a relation, or in the list of capabilities, don't count as different here. (What is compared is the [storage hash](#if-the-storage-hash-of-a-contract-stays-the-same-the-tables-of-the-database-can-stay-as-they-are).)

An application on a SQL database that is signed with another contract only gets a warning. Prisma ORM compares the two contracts, this time with the capabilities, when the application first uses the database. You can turn the warning off. An application must never stop serving its users over a record that Prisma ORM keeps for itself ([ADR 333](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)).

Unless you tell it otherwise, `db verify` compares the tables themselves with the contract, and not only the signature. So it fails even if the signature is right, when somebody has changed a table by hand and the database no longer satisfies the contract. [Verifying and signing a database](migrations/verifying.md#if-db-verify-fails-its-message-and-migration-status-show-why) says what to do then.

If you deploy the shop's new version without its migration, the application logs the warning and goes on, while production still says `street`. Unlike a missing column, the old name in the JSON makes no query fail: the application looks for `line1`, finds nothing, and shows the address without its first line. Only when a customer enters a new address do you get an error. For the column `address`, Prisma ORM has created a check constraint in PostgreSQL, which still demands the fields of the old contract. If your deploy had run `db verify`, the command would have failed and stopped it before anybody noticed either.

## The contract lists the models separately from the tables and columns in which they are stored

The contract lists your models in one section, and what the database must have for them in another. The section `domain` has the models, their fields and the relations between them, in the terms of your application. The section `storage` has the tables, columns, keys and indexes, or on MongoDB the collections. What the application is about matters more in a contract than how it is stored. You can set everything about the storage, but it is secondary, and stays apart from the description of the models. There are three reasons:

- **You can read in `domain` what an application is about.** You see that the shop has customers with orders, without knowing a table.
- **The models carry over to another database.** Each contract is made for one database, but if the shop moved to another one, its models would still be customers with orders.
- **`domain` has the same structure on every database.** A tool can list the models of any application, whether it uses PostgreSQL or MongoDB. Only the names of the codecs differ, and the key `storage` described below.

A key `storage` in each model connects the two sections. It is set apart from the fields, and names the table of the model and the column of each field:

```jsonc
// in the model Customer
"storage": { "table": "Customer", "namespaceId": "public", "fields": { "email": { "column": "email" } } }
```

A table has exactly the name of its model, and a column that of its field, unless you write another name with `@@map` or `@map`.

A few facts are in both sections, such as that `email` is never missing. TypeScript needs to know whether the field can be `null`, and a migration whether the column allows `NULL`. `contract emit` writes both from the same contract source, so they agree ([ADR 172](../../architecture%20docs/adrs/ADR%20172%20-%20Contract%20domain-storage%20separation.md)).

A relation belongs to a model, and a foreign key to a table. This line in the model `Order` gives you both:

```prisma
customer   Customer @relation(fields: [customerId], references: [id])
```

Your code gets a relation called `customer`, and the database a foreign key. The database never learns the name of the relation. So you can rename `orders` in the model `Customer`, and no table changes.

The fields of an address are defined in `storage`, because their names are stored in the rows. An address is a *[value object](../glossary.md#value-object)*: it has no identity, so two addresses with the same content are interchangeable, and it is always part of a record. `domain` only refers to its definition. So a migration sees that `street` is now `line1`, just as it sees that a column has another name ([ADR 309](../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).

## The contract is data and no code, and also says which tables Prisma ORM may change

An entry has a place in the contract only if it can be written as data that says the same to everybody who reads it. So a person, a program or an agent can read the whole contract without running any of your code. Functions are only named in it. For `@onCreate(uuid())`, the contract names the generator, and the client runs it when you create an order. For `@default(now())`, it names a function that the database runs. SQL, such as the condition of an index, is a text that Prisma ORM doesn't interpret.

Most entries say on what the application depends, and a few say what Prisma ORM may do. For an enum, for example, the contract lists the values that the application uses, and says what enforces them in the database, if anything does. For a table, its *control policy* says whether Prisma ORM may change it. If you state there that another team manages a table, no migration plan touches it ([Planning a migration](migrations/planning.md)).

On models and their storage, the contract states facts, and gives no instructions for a migration or a query. Prisma ORM decides what to do with the facts. Some models come in several kinds, for example, such as payments by card and by bank transfer. The contract has no entry such as "join the tables of the two". It names the table of each kind, and the ORM client sees from this whether it has to join them. An instruction such as "create an index for this foreign key" wouldn't say which index the database has, not even by its name.

The common part of a contract for SQL has only what all SQL databases share, such as tables, columns, keys and plain indexes. Column types, special kinds of indexes and new kinds of entries, such as PostgreSQL's policies, come from a *[target](../glossary.md#target)*, the support for one database, or from an *[extension](extensions.md)*. The core of Prisma ORM treats such an entry like a table, without knowing what it means. So nothing in the core has to change for a new kind.

These have no place in a contract:

- **How a database gets there.** That `line1` was once called `street` isn't in the contract. You say it on the command line when you plan the migration.
- **The address of the database, and passwords.** You give them to the client and to the commands. So the contract can be committed.
- **Data of the application,** also rows on which your code depends, such as a list of countries.
- **Where the contract source is, and in which language it was written.**
- **The management of roles.** The contract can name a role of the database, for example in a policy. Prisma ORM then checks that the role exists, but never creates it or gives it rights.
- **Who is responsible for which data.** Data contracts on data platforms often say this, but not a contract of Prisma ORM.
- **How several databases belong together.** If each of your customers has a database of their own, a contract can't combine these into one that you query as a whole. It lists what an application needs of one database.

## The client works from the contract while your application runs, without generated code

Your application passes the contract to the client, which creates its methods from it. `contract.d.ts` contains only types, so Prisma ORM generates no client code, which keeps your bundle small and your editor fast ([ADR 007](../../architecture%20docs/adrs/ADR%20007%20-%20Types%20Only%20Emission.md)):

```ts
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export const db = postgres({ contract, url: process.env['DATABASE_URL']! });
```

From the types, TypeScript knows that the `address` of a customer can be `null`, and that it has a `line1`. If your contract source is in TypeScript, you can also pass the value that `defineContract` returns, which has the same content as the file.

The commands for migrations, Studio and hosted services read `contract.json`, and never run the contract source. So they see the same contract everywhere, and don't have to run code that they don't know ([ADR 097](../../architecture%20docs/adrs/ADR%20097%20-%20Tooling%20runs%20on%20canonical%20JSON%20only.md)). Your own tools can read it, too, because it is only data, and the version of its format tells them whether they understand it.

## If the storage hash of a contract stays the same, the tables of the database can stay as they are

A contract has up to three *hashes*, each of one section of the file, and a hash changes only if its section does. The *storage hash* covers `storage`. The *profile hash* covers the list of capabilities. The *execution hash* covers the values that the client generates, such as the `id` of an order. The signature of a database records the first two. No hash covers `domain`, so two contracts with the same hashes can still have different names for a relation.

The storage hash is only about what the database stores: the schema, and also the names of the fields in a value object. Every change of the contract that needs a migration changes it. So if it is still the same after `contract emit`, the database can keep its tables and rows as they are. (You find it in `contract.json`, as `storageHash` in the section `storage`.)

| Change | Which hash changes | What has to follow |
| --- | --- | --- |
| `street` in `Address` becomes `line1` | the storage hash | The database has to change, by a migration or with `db update`. A field of a value object can't keep its old name in the database. |
| `email` in `Customer` becomes `contactEmail` | the storage hash | The column gets the new name, too, by a migration or with `db update`, and you state the rename with `--rename`, as for `street`. If you write `@map("email")` at the field, the column keeps its name, no hash changes, and only your code has to change. |
| Your application requires one more capability | the profile hash | The schema stays as it is, but the database is checked and signed again, with `db sign`. A database that allows only migrations refuses this command. There, the new list goes along with the next migration that changes something. Until then, each deploy that runs `db verify` stops ([Verifying and signing a database](migrations/verifying.md#if-db-verify-fails-its-message-and-migration-status-show-why)). |
| The ids of orders are made with `uuid(7)` instead of `uuid()` | the execution hash | Nothing. No signature records this hash. |
| The relation `orders` is renamed to `purchases` | none | Nothing in the database. The code that uses `orders` has to change. |

The same contract source and config always give the same `contract.json`, to the byte, on every machine with the same version of Prisma ORM. So your CI can check that the committed files are right: set it up to emit them again, and to fail if one of them changes ([Emitting the contract](data-contract/emitting.md#a-build-plugin-emits-during-development-and-ci-runs-contract-emit)).

`migration plan` compares two contracts to find out what has to change in a database, without connecting to one. It can, because contracts are only data.

The rules by which hashes are computed don't change within a major version of Prisma ORM. This also binds whoever builds the support for another database. A migration names the contract before it and the one after it by their storage hash. With other rules, a contract that nobody has touched would match no signature and no migration after an upgrade ([ADR 332](../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).

The renamed field gives the shop a new storage hash, so production needs a migration. You plan it with `--rename Address.street:Address.line1`. It rewrites the address in every row that has one, and production is then signed with the contract that says `line1`. Until the new version of the application has replaced the old one, the old one shows addresses without their first line, and can't store any, because the check constraint now demands `line1`. An old version goes on working only if the database still has everything that it uses, and if it can still store its data ([Overview](../overview.md)).
