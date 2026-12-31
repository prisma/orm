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

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [The contents of contract.json](data-contract/contract-json.md): What stands where in contract.json, and what each part means: the sections of the file, how an entry is addressed, fields, relations, stored names, owned models, variants, foreign keys with their indexes, what identifies an index and a key, what is left out as a default, and what is checked when a stored contract is read. For example: a relation or a foreign key always states the namespace to which it leads. Why the contract is designed this way belongs to "Data contract".
- [Emitting the contract](data-contract/emitting.md): How contract.json and contract.d.ts come about: what a contract provider has to deliver, the steps of emitting, what is checked, what contract.d.ts contains, when development and CI emit, and how a project with a database gets its contract source. For example: the emitter returns the texts of the files and writes none itself. What the files say belongs to "The contents of contract.json".
- [Prisma Schema Language](data-contract/prisma-schema-language.md): How you write your models in the Prisma Schema Language: its fixed grammar, a Prisma schema in several files, blocks and attributes, and what targets and extensions add to them, types and aliases, SQL text and other tagged literals, mixins, and what the editor reports. For example: an extension never changes the grammar. What a model, a relation or a default means belongs to "Data contract".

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
