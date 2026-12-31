---
type: Subject Page
title: "The contents of contract.json"
description: "What stands where in contract.json, and what each part means: the sections of the file, how an entry is addressed, fields, relations, stored names, owned models, variants, foreign keys with their indexes, what identifies an index and a key, what is left out as a default, and what is checked when a stored contract is read. For example: a relation or a foreign key always states the namespace to which it leads. Why the contract is designed this way belongs to \"Data contract\"."
x-presents: [POS-38643]
x-belongs-to: /design/subjects/data-contract.md
---

# The contents of `contract.json`

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Data contract](../data-contract.md). <!-- recall -->

`contract.json` is the file with the contract between an application and its database. It lists the tables, columns, types and capabilities on which the application depends. The database must provide all of this, and the application may use nothing else ([Data contract](../data-contract.md)).[^PRI-272052] `contract emit` writes it from the contract source, the file or files with your models.[^POS-16073] Nobody edits it by hand.[^POS-16073]

[^PRI-272052]: **PRI-272052.** **Contract-first** A contract binds an application and its database, and Prisma ORM enforces it: the database must provide everything that the contract lists, and the application may use nothing else. *Explained in:* [Principles](../../principles.md), [Principles: Principles](../../principles.md#principles), [Principles: Contract-first: a contract binds application and database, and Prisma ORM enforces it](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Purpose](../../purpose.md#project-intent), [Data contract: Data contract](../data-contract.md#data-contract), [Data contract: The contract lists what the database must have and your queries may use](../data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Migrations](../migrations.md#a-contract-lists-what-the-database-must-have), [Running a migration](../migrations/running.md#db-migrate-signs-the-database-only-after-a-migration-has-succeeded), [Verifying and signing a database](../migrations/verifying.md#verifying-and-signing-a-database)
[^POS-16073]: **POS-16073.** Nobody may edit `contract.json` by hand: `contract emit` writes it from the source. *Scope:* Every project.

To understand an entry, you needn't look for a setting elsewhere in the file.[^POS-33249] There is one exception, the [default control policy](#each-entry-is-found-by-section-namespace-kind-and-name).[^POS-33249] And if the family of the database, such as SQL, leaves an entry out, this always means the same, by [a fixed list](#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes).[^POS-97509] An option that only a target or an extension understands is different: if it is missing, nobody has written it.[^POS-25891]

[^POS-33249]: **POS-33249.** To understand an entry of `contract.json`, nobody must have to look for a setting elsewhere in the file. *Scope:* Every entry. The one exception is `defaultControlPolicy`, which applies to every table, collection or other stored object that states no control policy, and if it is `external`, to all of them.
[^POS-97509]: **POS-97509.** Each family must have a list of entries that mean the same as no entry, and never write them, so that the same meaning gives the same text in `contract.json`. *Scope:* Every contract. For SQL, these are for example `"many": false` and `onDelete` with the value `noAction`, but not `"unique": false` of an index. The exception is what the family doesn't understand, such as an option of an index. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#your-family-reads-earlier-contracts-and-migrations-and-refuses-unknown-properties)
[^POS-25891]: **POS-25891.** What isn't on the family's list of entries to leave out must stay in the contract as the author has written it. *Scope:* Every entry, such as an option of an index, which only the target or extension understands that brought the kind of index. An option that is written out although it is the default gives another hash, and with it a migration that changes no setting. For an index, it may only rename it, but may also build it anew. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#your-family-reads-earlier-contracts-and-migrations-and-refuses-unknown-properties)

This page is for whoever reads the file, or writes a tool that does. The examples come from the shop on the page [Data contract](../data-contract.md), with its models `Customer` and `Order`.

## `contract.json` has separate sections for models, storage and capabilities

The models are in `domain`, what the database must have for them is in `storage`[^POS-60611], and the capabilities are in `requiredCapabilities`. These are all sections of the file:

[^POS-60611]: **POS-60611.** The contract must describe the models with their fields and relations in the section `domain`, and separately what the database must have in the section `storage`. *Scope:* Every contract. The key `storage` of each model names its table and columns, or on MongoDB its collection and the stored name of each field, and so connects the two. That of an owned model names no table or collection. *Explained in:* [Glossary](../../glossary.md#model-entity), [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored)

| Section | What it says |
| --- | --- |
| `formatVersion` | the version of the format in which the file is written[^POS-23366] |
| `targetFamily`, `target` | for which kind of database, such as `sql`, and for which database, such as `postgres`, the contract is made[^POS-96247] |
| `roots` | the models at which a query can begin[^POS-18413] |
| `domain` | the models with their fields and relations[^POS-60611], and the enums[^POS-34418] |
| `storage` | what the database must have, and the storage hash |
| `execution` | which fields the client fills in before it writes, with which generator[^POS-22880], and the execution hash |
| `requiredCapabilities`, `profileHash` | the capabilities that the application requires, and their hash |
| `extensions` | which extensions the contract uses, and in which version[^POS-68459] |
| `defaultControlPolicy` | who changes the tables, and how strictly they are checked, if a table says nothing else[^POS-33249] |
| `meta`, `_generated` | notes for tools and readers, which no hash covers[^POS-62493] |

[^POS-23366]: **POS-23366.** `contract.json` must state the version of its format, and Prisma ORM must check it before anything else. *Scope:* Every contract. *Explained in:* [Data contract](../data-contract.md#the-client-reads-the-contract-at-run-time-without-generated-code)
[^POS-96247]: **POS-96247.** The contract must name its family, such as `sql`, beside its target. *Scope:* Every contract.
[^POS-18413]: **POS-18413.** The section `roots` must list the models at which a query can begin, the aggregate roots, and a variant is none. *Scope:* Every model with a table or collection of its own. The SQL ORM client also offers a variant, as the collection of its base narrowed to it. *Explained in:* [Glossary](../../glossary.md#aggregate-root)
[^POS-34418]: **POS-34418.** The contract must have the names and values of an enum in the section `domain`, and only the list of its values in `storage`. *Scope:* Every enum that is written with `enum`, except in the schema of a Prisma 7 project. A native enum type of PostgreSQL stands only in `storage`, also one that a Prisma 7 schema writes with `enum`. *Explained in:* [Enums, lists and structured data](../types-and-values/enums-and-structured-data.md#the-contract-stores-an-enums-names-only-in-domain)
[^POS-22880]: **POS-22880.** A default that the client makes must stand in the section `execution`, with the field, the name of the generator, and its parameters if it has any. *Scope:* Every such value. For example, `@onCreate(nanoid(12))` keeps the length as a parameter, and `@onCreate(uuid(7))` becomes the generator `uuidv7`, without parameters. *Explained in:* [Glossary](../../glossary.md#generator), [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client), [Generated values](../types-and-values/generated-values.md#the-client-doesnt-start-if-a-generator-is-missing)
[^POS-68459]: **POS-68459.** The section `extensions` of `contract.json` must say which extensions the contract uses, and in which version. *Scope:* Every contract. *Explained in:* [Glossary](../../glossary.md#extension)
[^POS-62493]: **POS-62493.** Each hash of a contract must be computed from one section of the file: the storage hash of `storage`, the profile hash of the required capabilities, and the execution hash of `execution`. *Scope:* Every contract. One without the section `execution` has no execution hash, and nothing compares this hash. No hash covers anything else, such as `domain`, `meta`, `_generated`, `extensions`, `formatVersion`, the family or the target. *Explained in:* [Glossary: Storage Hash](../../glossary.md#storage-hash), [Glossary: Execution Hash](../../glossary.md#execution-hash), [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)

`roots` and `domain` together show which models the application has and how they are related.[^POS-48767] Nobody has to look at `storage` for this.[^POS-48767] What a value object or an enum type of PostgreSQL contains is found only in `storage`.[^POS-48767] `roots` and `domain` have the same structure for SQL and for MongoDB, so a tool can list the models of any application and follow their relations without knowing the database.[^POS-86568] What is particular to SQL or to MongoDB is only in `storage`, in the key `storage` of each model, which names its table and columns, or on MongoDB its collection and the stored name of each field, and in the names of the codecs of the fields, such as `pg/text@1`.[^POS-86568] If a model is stored inside another one, its key `storage` names no table or collection.[^POS-60611]

[^POS-48767]: **POS-48767.** `roots` and `domain` together must show which models an application has and how they are related, without `storage`. *Scope:* Every contract. What a value object or an enum type of PostgreSQL contains is found only in `storage`. *Explained in:* [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored)
[^POS-86568]: **POS-86568.** Only the part of a contract on storage may have another form for another family. *Scope:* Every contract. A tool can read the models of any contract without knowing the database. *Explained in:* [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored), [Databases](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Adding a family of databases](../databases/adding-a-family.md#you-write-what-depends-on-your-data-model-or-query-language), [MongoDB](../databases/mongodb.md#mongodb)

## Each entry is found by section, namespace, kind and name

You find an entry by these four, its *address*, because the path in the file follows them: the table `Customer` in the namespace `public`, a PostgreSQL schema, is at `storage.namespaces.public.entries.table.Customer`.[^POS-35012] The section is `domain` or `storage`.[^POS-35012] In `storage`, a kind is called what the thing is, in the singular, and not after the package that brought it.[^POS-49745] So a tool finds an entry of any kind in the same way, also of a kind that an extension has added ([ADR 224](../../../architecture%20docs/adrs/ADR%20224%20-%20Namespace%20concretions%20address%20entities%20by%20coordinate.md)).

[^POS-35012]: **POS-35012.** Prisma ORM must identify everything in the contract by its section, `domain` or `storage`, its namespace, its kind and its name. *Scope:* Every entry of a contract, and its path in `contract.json` follows this address.
[^POS-49745]: **POS-49745.** A kind in `storage` must be called what the thing is, in the singular, and not after the package that brought it. *Scope:* Every kind of entry, also one that an extension adds.

A relation, a foreign key or a field that holds a value object refers to its target by the address, and states the namespace also if it is the same one: `{ "namespace": "public", "model": "Order" }`.[^POS-38643] If this were a text, such as `public.Order`, every reader would have to take it apart, and no name could have a dot in it.[^POS-38643]

[^POS-38643]: **POS-38643.** A relation, a foreign key, or a field that holds a value object must refer to its target by its address as an object, and always state the namespace, also if it is the same one. *Scope:* Every such reference in `contract.json`. The entries of `roots`, `variants` and `base` refer in the same way. It is never a text such as `public.Order`. The one exception is the `owner` of a model that is stored inside another one: it is only a name, and always means the model in the same namespace. *Explained in:* [Glossary](../../glossary.md#value-object)

A *[namespace](../../glossary.md#namespace)* is a group of models and tables. On PostgreSQL it is a schema, and a contract can have several. On the other databases, a contract has only one. If the shop takes over a support system, for example, which keeps its own customers in the schema `support`, its model `Customer` can be in the contract beside the shop's.[^POS-18801] `support.Customer` and `public.Customer` are two models with two tables, because their addresses differ. If you name no namespace, `contract emit` writes the default of the *[target](../../glossary.md#target)*, the support of Prisma ORM for one database.[^POS-89320] For PostgreSQL, this is `public`.

[^POS-18801]: **POS-18801.** Two models may have the same name if they are in different namespaces. *Scope:* Contracts for PostgreSQL, where a namespace is a schema. A contract for MySQL, MariaDB, SQLite or MongoDB has only one namespace. *Explained in:* [Glossary](../../glossary.md#namespace), [Prisma Schema Language](prisma-schema-language.md#a-prisma-schema-can-consist-of-several-files)
[^POS-89320]: **POS-89320.** If the author names no namespace, `contract emit` must write the default namespace of the target into the contract. *Scope:* Every contract. For PostgreSQL, it is `public`. *Explained in:* [Adding a database](../databases/adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm)

If you name a model without its namespace, for example in `--rename`, and several could be meant, Prisma ORM doesn't choose one, but reports an error ([ADR 223](../../../architecture%20docs/adrs/ADR%20223%20-%20Target-owned%20default%20namespace.md)).[^POS-97324] A Prisma schema has [a rule of its own](prisma-schema-language.md#a-prisma-schema-can-consist-of-several-files) for this.

[^POS-97324]: **POS-97324.** If a name without its namespace could mean several models, Prisma ORM must not choose one, but report an error. *Scope:* Every use of a model's name without its namespace outside a Prisma schema, for example in `--rename`. In a Prisma schema, the nearest declaration is meant. On PostgreSQL, a query always names the namespace.

Entries in `domain` can refer to `storage`, but not the reverse.[^POS-85625] So a migration can work with `storage` alone.[^POS-85625]

[^POS-85625]: **POS-85625.** Entries in `domain` may refer to `storage`, but never the reverse. *Scope:* Every contract, so that a migration can work with `storage` alone. *Explained in:* [Enums, lists and structured data](../types-and-values/enums-and-structured-data.md#the-contract-stores-an-enums-names-only-in-domain)

A setting of your contract source that concerns many entries isn't in `contract.json`, but only what follows from it.[^POS-984884] You can state in TypeScript, for example, that no relation gets a foreign key in the database. In `contract.json`, the foreign keys simply aren't there. The one exception concerns the *control policy*, which says whether Prisma ORM may change a table or another object in the database, and how strictly `db verify` checks it ([Migrations](../migrations.md)). If the table `Customer` states none, `defaultControlPolicy` applies to it.[^POS-33249] And if `defaultControlPolicy` is `external`, which means that somebody else changes the database, it applies to every table and every other object, also to one that states another policy.[^POS-33249]

[^POS-984884]: **POS-984884.** A setting of the contract source that concerns many entries must not be in `contract.json`, but only what follows from it for each entry. *Scope:* Every contract, for example the setting in TypeScript that no relation gets a foreign key. The one exception is `defaultControlPolicy`.

## Each field states its type, and whether it can be `null`

The type of a field is a scalar, a value object or a union.[^POS-20053] A *scalar* is a single value, such as a number or a text. A value object, such as an address, has fields of its own. A *union* is one of several such types, for example a number or a text. For a scalar, the contract names a *[codec](../../glossary.md#codec)*, which converts the value between the application and the database ([Types and values](../types-and-values.md)).[^POS-20053]

[^POS-20053]: **POS-20053.** The type of a field must be a scalar, a value object or a union of such types. *Scope:* Every field. For a scalar, the contract names a codec.

`nullable` is always written, so nobody has to know what applies if it isn't there.[^POS-22852] A list has two such facts, because the list itself can be `null`, or an element in it: `Address[]?` or `Address?[]` ([ADR 258](../../../architecture%20docs/adrs/ADR%20258%20-%20List%20cardinality%20has%20independent%20container%20and%20element%20nullability.md)).[^POS-22852]

[^POS-22852]: **POS-22852.** `nullable` must always be written, and for a list both whether the list can be `null` and whether an element can. *Scope:* Every field in `contract.json`.

A value object can contain others, and also itself, as an item of a menu contains further items.[^POS-81312] Its fields can't have other names in the database than in the contract source.[^POS-43611] On SQL, a value object needs a column that can hold JSON.[^POS-31702] If the target has none, emitting fails.[^POS-31702]

[^POS-81312]: **POS-81312.** A value object may contain other value objects, and also itself. *Scope:* Every value object. *Explained in:* [Enums, lists and structured data](../types-and-values/enums-and-structured-data.md#a-value-object-is-a-jsonb-column-on-postgresql)
[^POS-43611]: **POS-43611.** The fields of a value object must have the same names in the database as in the source. *Scope:* Every value object. *Explained in:* [Data contract: Data contract](../data-contract.md#data-contract), [Data contract: If the storage hash stays the same, no table has to change](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)
[^POS-31702]: **POS-31702.** Emitting must fail if the contract has a value object and the target has no column that can hold JSON. *Scope:* Every contract for a SQL database.

## A model has only the relations that you have written on it

A *relation* leads from a model to another one, such as from an order to its customer, and has a name on the model where it starts. It says how many records there can be on each side, and which fields connect the two models.[^POS-49494] A relation to a model that is stored inside the other names no such fields.[^POS-49494]

[^POS-49494]: **POS-49494.** A relation must state its name on the model where it starts, how many records there can be on each side, and which fields connect the two models. *Scope:* Every relation. One to an owned model states no fields. *Explained in:* [Glossary](../../glossary.md#relation)

The model whose table has the foreign key states it in full.[^POS-79428] `Order` does this with `@relation(fields: [customerId], references: [id])`. On `Customer`, the line `orders Order[]` is the *back-reference*, which gives the same connection a name from the other side. A back-reference is optional.[^POS-31231] If it is missing, the ORM client can't load the orders of a customer.[^POS-31231] The SQL query builder still can, because it joins any columns. Prisma ORM never adds a back-reference by itself: it would have to invent the name, and if a model had two foreign keys to `Customer`, both would get the same one ([ADR 319](../../../architecture%20docs/adrs/ADR%20319%20-%20Prisma%208%20never%20derives%20a%20back-reference.md)).[^POS-31231]

[^POS-79428]: **POS-79428.** The model whose table has the foreign key must state it in full, with the fields on both sides. *Scope:* Every relation with a foreign key. In a Prisma schema, a back-reference has neither `fields` nor `references`. In TypeScript, it names the field of the other model with `by`.
[^POS-31231]: **POS-31231.** A back-reference must be optional, and Prisma ORM must never add one by itself. *Scope:* Every relation whose foreign key is on the other model. Without it, the ORM client can't load the relation from this side, and the SQL query builder still can.

A foreign key can also say what the database does with an order if its customer is deleted or gets another id, with `onDelete` and `onUpdate`. If nothing is said, the default of the database applies ([ADR 166](../../../architecture%20docs/adrs/ADR%20166%20-%20Referential%20actions%20for%20foreign%20keys.md)).[^POS-54188] With `constraint: false`, a relation has no foreign key in the database.[^POS-96286][^POS-11461] Prisma ORM then doesn't imitate one in the client ([ADR 301](../../../architecture%20docs/adrs/ADR%20301%20-%20Prisma%208%20has%20no%20relationMode%20prisma.md)).[^POS-11461]

[^POS-54188]: **POS-54188.** If a foreign key says nothing about a deletion or a changed key, the default of the database must apply. *Scope:* Foreign keys without `onDelete` or `onUpdate`.
[^POS-96286]: **POS-96286.** An author may state with `constraint: false` that a relation gets no foreign key in the database. *Scope:* SQL databases. The contract then has no entry for the foreign key, and the relation still gets its index.
[^POS-11461]: **POS-11461.** If a relation has no foreign key in the database, Prisma ORM must not imitate one in the client. *Scope:* Relations with `constraint: false`.

On a SQL database, a relation with many records on both sides goes through a table between the two.[^POS-92871] Products can have several tags, for example, and tags several products. You write a model for this table, too, such as `ProductTag`, with a foreign key to each side. From the schema of a Prisma 7 project, the model is made for you ([ADR 267](../../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md)).[^POS-92871]

[^POS-92871]: **POS-92871.** A relation with many records on both sides must go through a table for which the author writes a model. *Scope:* Every such relation on a SQL database, with a foreign key to each side. If the source is the schema of a Prisma 7 project, the model is made from it. *Explained in:* [Glossary](../../glossary.md#relation)

## A table is named after its model unless you map it

A column, too, is named after its field. Another name for a single table or column is written with `@@map` or `@map`.[^POS-13164] For a SQL database in TypeScript, you can also state one rule for all tables or columns, such as snake case. Prisma ORM applies it because you have written it, and never by itself ([ADR 181](../../../architecture%20docs/adrs/ADR%20181%20-%20Contract%20authoring%20DSL%20for%20SQL%20TS%20authoring.md)).[^POS-13164] If a contract is made from an existing database, `@@map` is written wherever the name of the model differs from the name of the table.[^POS-17776]

[^POS-13164]: **POS-13164.** A table must be called exactly what its model is called, and a column what its field is called, unless the author states another name. *Scope:* Every table and column, and on MongoDB every collection and the stored name of every field. A variant without a name of its own is stored in the table of its base. Prisma ORM never changes upper and lower case by itself. `@@map` and `@map` state another name for one of them, and for a SQL database in TypeScript, the author can also state one rule for all. *Explained in:* [Data contract: The contract lists your models separately from how they are stored](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored), [Data contract: If the storage hash stays the same, no table has to change](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)
[^POS-17776]: **POS-17776.** If a contract is made from an existing database, `@@map` must be written wherever the name of a model differs from that of its table. *Scope:* `contract infer`. *Explained in:* [Emitting the contract](emitting.md#you-can-start-from-an-existing-database-or-an-earlier-prisma-schema)

A column type can get a short name in the contract source, an *alias*. The alias isn't in `contract.json`: each column has the type itself.[^POS-18404]

[^POS-18404]: **POS-18404.** An alias for a column type must not appear in `contract.json`: each column has the type itself. *Scope:* Every alias, also one from a `types` block of a Prisma schema. *Explained in:* [Prisma Schema Language](prisma-schema-language.md#a-column-type-can-have-arguments-and-an-alias), [Generated values](../types-and-values/generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)

If the contract source is the schema of a Prisma 7 project, fields and models can be marked there with `@ignore` and `@@ignore`. The contract then has columns that belong to no field, and tables without a model. They stand only in `storage`.[^POS-72899] So migrations create and check them, but the ORM client neither returns them nor writes to them ([ADR 267](../../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md)).[^POS-72899] The languages of Prisma 8 have no way to write this.[^POS-497927]

[^POS-72899]: **POS-72899.** Migrations must create and check columns without a field and tables without a model, and the ORM client must neither return them nor write to them. *Scope:* Contracts from the schema of a Prisma 7 project, for example with `@ignore`, `@@ignore` or `Unsupported(…)`. They stand only in `storage`.
[^POS-497927]: **POS-497927.** An author can't write a column that belongs to no field, or a table without a model, in the languages of Prisma 8. *Scope:* The Prisma Schema Language and TypeScript. Only the schema of a Prisma 7 project gives a contract such columns and tables (POS-72899).

## A model has its own table or is stored with another model

A model is stored in exactly one of three ways:[^POS-39298]

[^POS-39298]: **POS-39298.** Each model must be stored in one of three ways: in a table or collection of its own, inside the records of its owner, or, if it is a variant, with its base. *Scope:* Every model. A variant is stored in the table of its base, or what it adds in a second table. *Explained in:* [Glossary](../../glossary.md#model-entity)

- **In a table of its own,** or on MongoDB in a collection of its own, like `Customer` and `Order`.[^POS-39298] Queries begin at such a model, and `roots` lists it.[^POS-18413]
- **Inside the records of another model, its *[owner](../../glossary.md#owner)*.**[^POS-39298] On MongoDB, an application reaches the records of an owned model only through this owner.[^POS-92904]
- **With its base, if it is a *[variant](../../glossary.md#variant)*.**[^POS-39298] What it adds is stored in the table of the base or in a second one.[^POS-39298] `roots` doesn't list a variant. The ORM client for SQL offers it all the same, as the collection of its base, narrowed to the variant.[^POS-18413]

[^POS-92904]: **POS-92904.** An application must reach the records of an owned model only through their owner. *Scope:* Owned models on MongoDB, such as comments that are stored inside a post. *Explained in:* [MongoDB](../databases/mongodb.md#the-contract-says-which-data-is-embedded-and-which-is-referenced)

So each fact about a record has one place in the database where it is kept.[^POS-28169] Otherwise two parts of an application could each change another copy, and nobody could rely on either. If you copy several fields into another model, for example to read them faster, this copy is a *[value object](../../glossary.md#value-object)*, and only a snapshot.[^POS-28169] A value object has no identity, no relations and no queries of its own.[^POS-62113]

[^POS-28169]: **POS-28169.** Each fact about a record must have one place in the database where it is kept. *Scope:* Every model. If several fields are copied into another model, the copy is a value object and only a snapshot.
[^POS-62113]: **POS-62113.** A value object must have no identity, no relations and no queries of its own. *Scope:* Every value object. *Explained in:* [Glossary](../../glossary.md#value-object), [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored)

## A model that is stored inside another names its `owner`

An *owned model* is one that is stored inside another, and its own entry names the other as `owner`. If a shop on MongoDB keeps the items of an order inside the document of the order, for example, the model of an item has the entry `"owner": "Order"`, which always means the `Order` in the namespace of the item.[^POS-52373] In which field of the document the items are is a question of storage. So this is in the model `Order`, in its key `storage`, under `relations`.[^POS-52373] On SQL, a column takes the place of this field. The relation from the order to its items says nothing about storage.[^POS-52373]

[^POS-52373]: **POS-52373.** A model that is stored inside another one must name that one as its `owner`, and the owner must say in its key `storage` where. *Scope:* Every owned model, on MongoDB in a field of the document, and on SQL databases in a column. The relation says nothing about storage. `owner` is only the name of the model, without a namespace, because the owner always stands in the same namespace. *Explained in:* [Glossary](../../glossary.md#owner)

An item can in turn own other models. But a record must not have a second place where it is kept[^POS-28169], so the contract refuses these:

- a model that has an owner and also a collection of its own[^POS-59110]
- a model that is stored inside another one that isn't its owner; data that several models contain is a value object[^POS-30094]
- a model that contains itself, directly or through others[^POS-25851]

[^POS-59110]: **POS-59110.** A model that has an owner must not have a table or collection of its own. *Scope:* Every owned model, which can itself own others. *Explained in:* [Glossary](../../glossary.md#owner)
[^POS-30094]: **POS-30094.** A model must be stored only inside its owner, and data that several models contain must be a value object. *Scope:* Every model that is stored inside another one.
[^POS-25851]: **POS-25851.** A model must not contain itself, directly or through others. *Scope:* Every owned model. A value object may.

## A variant lists only the fields that it adds to its base

A variant is a specialized form of another model, its base, and can add fields of its own. If the shop also stored its payments, for example, `Payment` could be the *base*, with the *variants* `CardPayment` and `BankTransfer`. The base names the field that tells them apart, the *discriminator*, and lists the variants by the values of this field.[^POS-76842] `CardPayment` names `Payment` as its base, and a reader finds the fields that all payments share there.[^POS-76842] On SQL, the values of the discriminator also stand in `storage`, because they are stored in every row.[^POS-77977] So a migration notices if one of them changes ([ADR 309](../../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).[^POS-77977]

[^POS-76842]: **POS-76842.** A variant must list only the fields that it adds and name its base, and the base must name the discriminator and list the variants by its values. *Scope:* Every model with variants. *Explained in:* [Glossary](../../glossary.md#variant)
[^POS-77977]: **POS-77977.** The values of a discriminator must also stand in `storage`, so that a migration notices if one of them changes. *Scope:* Every model with variants on a SQL database.

If the variant and its base have the same table in the contract, they share it.[^POS-55771] If `CardPayment` has a table of its own, the ORM client joins the two. On MongoDB, variants always share the collection of their base.[^POS-12510]

[^POS-55771]: **POS-55771.** The contract must state the table of each variant and its base, and no strategy such as "joined". *Scope:* Every model with variants on a SQL database. The ORM client sees whether the tables are the same. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code)
[^POS-12510]: **POS-12510.** A variant must always be stored in the collection of its base, and have no owner of its own. *Scope:* Every variant on MongoDB. *Explained in:* [MongoDB](../databases/mongodb.md#all-variants-of-a-model-are-stored-in-one-collection)

The contract speaks of a base and of variants, and not of inheritance.[^POS-48608] It only says how the data is related, and leaves open whether the application uses classes for it.

[^POS-48608]: **POS-48608.** The contract must speak of a base and variants, and never of inheritance. *Scope:* Every contract. It leaves open whether the application uses classes. *Explained in:* [Glossary: Base (Model)](../../glossary.md#base-model), [Glossary: Specialization / Generalization](../../glossary.md#specialization--generalization)

If a variant shares the table of its base, a unique constraint on a field that only this variant has is refused on SQL, and so is an index without a condition.[^POS-66292] Such an index would also cover the rows of the other payments, and a unique one would then mean something wrong. The one exception is the index of a foreign key.[^POS-66292] You write the condition yourself, such as `` where: sql`type = 'card'` ``.[^POS-66292] MySQL and MariaDB have no indexes with a condition. There, you declare the field and its index on the base, or give the variant a table of its own.[^POS-66292] On MongoDB, Prisma ORM adds the condition ([ADR 173](../../../architecture%20docs/adrs/ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md)).[^POS-62067]

[^POS-66292]: **POS-66292.** A unique constraint, or an index without a condition, on a field that only one variant has must be refused if the variant shares the table of its base. *Scope:* SQL databases. The index of a foreign key is the one exception. The author writes the condition of the index. On MySQL and MariaDB, which have no such indexes, the author declares the field and its index on the base, or gives the variant a table of its own.
[^POS-62067]: **POS-62067.** Prisma ORM must add the condition for its variant to an index on a field that only one variant has. *Scope:* MongoDB.

## A foreign key names the index that covers its columns

The entry of a foreign key names the index or key that covers its columns, so nobody has to work it out.[^POS-63298] To find the orders of a customer quickly, for example, the database needs an index on `customerId`. The primary key or a unique constraint can also do this, if it begins with this column.[^POS-20847] If you have declined the index with `index: false`, the entry is missing.[^POS-63298] This is the foreign key of `Order`, with its index:

[^POS-63298]: **POS-63298.** A foreign key must name the index, the primary key or the unique constraint that serves it, and an index must stand in the contract as an entry with a name of its own. *Scope:* Every foreign key on a SQL database. There is no entry such as `index: true` at the foreign key. An index or key serves the foreign key only if its first columns are those of the foreign key. The reference is missing if the author has declined the index, or if the schema of an earlier Prisma version has nothing that serves the foreign key. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code)
[^POS-20847]: **POS-20847.** Prisma ORM must give each relation with a foreign key an index on its columns, unless the author declines it with `index: false` or names another index or key that serves it. *Scope:* SQL databases, also with `constraint: false`. The index is left out if the primary key, a unique constraint or a unique index without a condition has exactly its columns. The schema of an earlier Prisma version is taken as it is.

```json
"foreignKeys": [
  {
    "index": { "name": "Order_customerId_idx_…" },
    "source": { "columns": ["customerId"], "namespaceId": "public", "tableName": "Order" },
    "target": { "columns": ["id"], "namespaceId": "public", "tableName": "Customer" }
  }
],
"indexes": [
  { "columns": ["customerId"], "name": "Order_customerId_idx_…", "prefix": "Order_customerId_idx", "unique": false }
]
```

If the contract source is in a language of Prisma 8, Prisma ORM leaves out an index that does the same as another index or key, unless you have asked for it by name ([ADR 161](../../../architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md))[^POS-47215]:

[^POS-47215]: **POS-47215.** Prisma ORM must leave out a plain index if the primary key, a unique constraint or a unique index without a condition has exactly its columns. *Scope:* SQL databases. If the author has named the index, it stays, with a warning. Nothing is left out if the source is the schema of an earlier Prisma version.

- **If two indexes are identical,** it keeps the one that you have named, or the first if neither has a name.[^POS-47785] The relation has given `Order` an index on `customerId`, for example. If you write the same index with a name of your own, only that one stays. If you have named both, both are kept with a warning if the names are exact (`map:`), and refused if they are only prefixes (`name:`).[^POS-47785]
- **If a key does the work of an index,** it leaves the index out: if the primary key, a unique constraint or a unique index without a condition has exactly the columns of a plain index.[^POS-47215] `Customer` needs no index on `email`, for example, because `email` is unique. If you have named the index, it stays, with a warning.[^POS-47215]

[^POS-47785]: **POS-47785.** Of two identical indexes, Prisma ORM must keep the one that the author has named, or the first if neither has a name. *Scope:* SQL databases. If both are named, both are kept with a warning if the names are exact (`map:`), and refused if they are prefixes (`name:`). Nothing is left out if the source is the schema of an earlier Prisma version.

The foreign key then names what is left.[^POS-21912] None of this is done if the contract source is the schema of an earlier Prisma version, because the contract then has to describe the database exactly as it is.[^POS-47785][^POS-47215]

[^POS-21912]: **POS-21912.** If an index was left out, the foreign key must name the index or key that is left. *Scope:* Foreign keys on SQL databases.

## Prisma ORM recognizes indexes by name, and keys by their columns

On a SQL database, `db verify` and `migration plan` recognize a primary key, a foreign key or a unique constraint by what it consists of, above all its columns[^POS-41263], but an index by its name. This works because the name ends in a hash of what the index contains, as in `Order_customerId_idx_…`.[^POS-12536] An index with another condition thus has another name, and so do two versions of a check constraint. The reason is PostgreSQL: it rewrites the SQL text of a condition or a check when it stores it, so this text can't be compared with the one in the contract.[^ASM-105543] What isn't such a text, the columns, the type, the options and whether the index is unique, is also compared.[^POS-12536]

[^POS-41263]: **POS-41263.** `db verify` and `migration plan` must recognize a primary key, a foreign key or a unique constraint by what it consists of, above all its columns, and not by its name. *Scope:* SQL databases. A database in which such a key has another name than in the contract satisfies the contract as well. *Explained in:* [Glossary](../../glossary.md#naming-mode)
[^POS-12536]: **POS-12536.** `db verify` and `migration plan` must recognize an index or a check constraint by its name, which ends in a hash of its content. *Scope:* Indexes and check constraints on SQL databases. For an index, the columns, the type, the options and whether it is unique are compared, too. A name that the author has written with `map:` has no hash. *Explained in:* [Glossary: Naming Mode](../../glossary.md#naming-mode), [Glossary: Wire Name](../../glossary.md#wire-name), [Verifying and signing a database](../migrations/verifying.md#db-verify-allows-a-database-to-have-more-than-the-contract-lists)
[^ASM-105543]: **ASM-105543.** PostgreSQL rewrites the SQL text of a condition or a check when it stores it, so the text that an author has written can't be compared with the one that the database returns. *Explained in:* [Row-level security on PostgreSQL](../databases/row-level-security.md#prisma-orm-compares-policies-by-a-hash-in-their-name)

If you have written an exact name with `map:`, as for an index that exists already, the name says nothing about the content. Then the text is compared as well ([ADR 243](../../../architecture%20docs/adrs/ADR%20243%20-%20Name-identified%20indexes%20and%20exact-name%20adoption.md), [ADR 244](../../../architecture%20docs/adrs/ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md)).[^POS-84519]

[^POS-84519]: **POS-84519.** If the author has written the exact name of an index or a check with `map:`, `db verify` must also compare its SQL text. *Scope:* Indexes and check constraints on SQL databases, such as an index that exists already, because the name says nothing about the content. On PostgreSQL, this works for a text that `contract infer` has taken from the database. One that the author has written by hand is reported as different although nothing has changed, because PostgreSQL has rewritten it: then the author uses `name:` instead of `map:`, and `contract emit` warns of this. *Explained in:* [Glossary](../../glossary.md#naming-mode), [Verifying and signing a database](../migrations/verifying.md#db-verify-allows-a-database-to-have-more-than-the-contract-lists)

A primary key, a foreign key or a unique constraint has no such text, and is compared by what it consists of, above all its columns.[^POS-41263] The contract can record a name for it, but a database in which it is called something else satisfies the contract as well.[^POS-41263]

## `contract.json` has a canonical form, so equal contracts have equal hashes

Two contracts that mean the same have the same text in the section `storage`, as far as the *family* of the database, such as SQL, can tell, because the storage hash covers this text.[^POS-97509] [^POS-62493] Each family therefore has a list of entries that mean the same as no entry at all, and never writes them.[^POS-97509] For SQL, this list has, for example, the empty parameters of a column type without any, `"many": false`, which says that a column holds no list, and `onDelete` with the value `noAction`.[^POS-97509] `"unique": false` of an index isn't on it, so it is always written.[^POS-97509] The family also sorts the lists whose order means nothing, such as the indexes of a table ([ADR 010](../../../architecture%20docs/adrs/ADR%20010%20-%20Canonicalization%20Rules.md)).[^POS-65579]

[^POS-65579]: **POS-65579.** The family must sort the lists whose order means nothing. *Scope:* Every contract, for example the indexes of a table. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#your-family-reads-earlier-contracts-and-migrations-and-refuses-unknown-properties)

What isn't on the list stays as you have written it.[^POS-25891] An option of an index, for example, belongs to the target or the extension that brought the kind of index, and only this one knows what it means. If you write `fastupdate: false`, leaving it out would change the index, because PostgreSQL turns the option on by default. This has a price: an option that is written out although it is the default gives another hash, and with it a migration that changes no setting.[^POS-25891] For an index, this migration may only rename it, but it may also build it anew.

What an extension writes in the section `extensions` is in no hash.[^POS-91903] What it adds to `storage` is covered by the storage hash, like everything else there.[^POS-35870] If a reader doesn't know an extension, it keeps the content of its section and doesn't interpret it.[^POS-85174]

[^POS-91903]: **POS-91903.** What an extension writes in the section `extensions` of `contract.json` must be in no hash. *Scope:* Every extension.
[^POS-35870]: **POS-35870.** What an extension adds to `storage` must be covered by the storage hash. *Scope:* Every extension.
[^POS-85174]: **POS-85174.** A reader that doesn't know an extension must keep the content of its section and not interpret it. *Scope:* Every reader of `contract.json`, for the section `extensions`.

No hash covers the family or the target.[^POS-62493] Prisma ORM only compares hashes within one project, which has only one target, or with those of its extensions. If a contract is used for the wrong database, a separate check refuses it.[^POS-93258]

[^POS-93258]: **POS-93258.** A client and every command must refuse a contract that names another target than their own. *Scope:* Every client, and every command for the contract of the application and those of its extensions. This says nothing about the snapshots of contracts in migrations. *Explained in:* [Databases](../databases.md#you-usually-import-one-package-such-as-prismaorm-mysql), [MySQL and MariaDB](../databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)

## A capability's prefix says whether the database or the connection provides it

The prefix of a capability says who has to provide it: `db.` means the database, and `conn.` the connection.[^POS-26265] So it is clear who can check it. The list is sorted and names each capability once.[^POS-48846] It never names a version of the database, only the capabilities that are needed.[^POS-62686] What a capability is, who declares it and what a missing one means is explained on [Capabilities](../databases/capabilities.md).

[^POS-26265]: **POS-26265.** The key of a capability must begin with `db.` if the database has to provide it, and with `conn.` if the connection has to. *Scope:* Every capability that Prisma ORM publishes. A contract may contain a key with another beginning, and nothing checks it. *Explained in:* [Glossary](../../glossary.md#capability), [Databases](../databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities: The target declares the database's capabilities, and the driver the connection's](../databases/capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections), [Capabilities: The commands refuse a missing capability, and the client only warns](../databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)
[^POS-48846]: **POS-48846.** The list of capabilities in `contract.json` must be sorted and name each capability once. *Scope:* Every contract. *Explained in:* [Glossary](../../glossary.md#capability)
[^POS-62686]: **POS-62686.** `contract.json` must contain the single keys of the capabilities, and no version of a database. *Scope:* Every contract. A supplied list such as `postgres18` is written out as its keys. *Explained in:* [Capabilities](../databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)

## `migration plan` can still read contracts that break a newer rule

To plan a migration, Prisma ORM reads contracts that an earlier release has written, perhaps years ago. It checks their format version, their storage hash and their structure, but not the rules on what a contract may contain that were added since.[^POS-24030] Such a contract may break one of these rules, and you need exactly this contract to plan the change that puts it right.[^POS-24030]

[^POS-24030]: **POS-24030.** Prisma ORM must be able to plan a migration from a stored contract that breaks a rule which was added later. *Scope:* Contracts that an earlier release from 8.0.0 on has written. Only their format version, their storage hash and their structure are checked. A client for a SQL database refuses such a contract, while one for MongoDB still runs a contract that 8.0.1 wrote.

The file states in which version of the format it is written, and Prisma ORM checks this before anything else.[^POS-23366] It refuses a file in a newer format, which it could misread, and says that a newer release has written it.[^POS-29807] A file that states no version is refused, too.[^POS-29807] Each release of Prisma 8 can read what any earlier one from 8.0.0 on has written, for the databases whose support is Generally Available ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).[^POS-90446]

[^POS-29807]: **POS-29807.** Prisma ORM must refuse a `contract.json` in a newer format than it knows, or one that states no version. *Scope:* Every contract. For a newer format, the message says that a newer release has written the file.
[^POS-90446]: **POS-90446.** Each release of Prisma 8 must be able to read every `contract.json` that an earlier release from 8.0.0 on has written. *Scope:* Every release of Prisma 8. What only a family or target below GA writes is final only when it is GA.

A client for a SQL database is stricter. A contract that an application gives to it must also contain nothing that the client can't work with.[^POS-86210] Each field has to have the type of its column, and a model with variants has to be stored in a way that the client can read and write.[^POS-86210] `contract emit` refuses the same mistakes, so they are usually found there.[^POS-86210]

[^POS-86210]: **POS-86210.** A contract that an application gives to its client must contain nothing that the client can't work with. *Scope:* Every contract for a SQL database: each field has the type of its column, and a model with variants is stored in a way that the client can read and write. `contract emit` refuses the same mistakes.

A contract that is read back is the same as the one that was written, and gives the same hashes.[^POS-21192] So Prisma ORM can compute a hash again and compare it with the one that is stored.[^POS-21192] If somebody has changed `storage` or the list of capabilities by hand, it no longer matches. A change to the models in `domain` doesn't show in this way, because no hash covers them.[^POS-62493] It shows in CI, which emits the contract again.[^POS-31151]

[^POS-21192]: **POS-21192.** A contract that is read back must be the same as the one that was written, and give the same hashes. *Scope:* Every contract, so that Prisma ORM can compute a hash again and compare it with the stored one. *Explained in:* [Glossary](../../glossary.md#contract-ir), [Emitting the contract](emitting.md#emitting-the-contract), [Adding a database](../databases/adding-a-database.md#your-target-extends-a-similar-one-or-brings-every-part-itself)
[^POS-31151]: **POS-31151.** CI must run `contract emit` again and fail if a committed file changes. *Scope:* Every project, because somebody may have forgotten to emit or edited the files by hand. Only files that CI has checked in this way can be relied on. A pipeline does it on every pull request, for example with `prisma contract emit && git diff --exit-code`. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [Emitting the contract: Emitting the contract](emitting.md#emitting-the-contract), [Emitting the contract: A build plugin emits during development, and CI runs `contract emit`](emitting.md#a-build-plugin-emits-during-development-and-ci-runs-contract-emit), [Checking a migration before the deploy](../migrations/previewing.md#checking-a-migration-before-the-deploy)

