---
type: Subject Page
title: "The contents of contract.json"
description: "What stands where in contract.json, and what each part means: the sections of the file, how an entry is addressed, fields, relations, stored names, owned models, variants, foreign keys with their indexes, how db verify recognizes them in a database, what is left out as a default, and what is checked when a stored contract is read. For example: a relation or a foreign key always states the namespace to which it leads. Why the contract is designed this way belongs to \"Data contract\"."
x-presents: [POS-38643]
x-belongs-to: /design/subjects/data-contract.md
---

# The contents of `contract.json`

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Data contract](../data-contract.md). <!-- recall -->

`contract.json` is the file in which the contract between an application and its database stands. `contract emit` writes it from the source, the models that the team has written.[^POS-16073] Nobody edits it by hand.[^POS-16073] The examples come from the shop on the page [Data contract](../data-contract.md), with its models `Customer` and `Order`.

[^POS-16073]: **POS-16073.** Nobody may edit `contract.json` by hand: `contract emit` writes it from the source. *Applies to:* Every project.

## `contract.json` has separate sections for the models, their storage and the required capabilities

| Section | What it says |
| --- | --- |
| `formatVersion` | the version of the format in which the file is written |
| `targetFamily`, `target` | for which kind of database, such as `sql`, and for which database, such as `postgres`, the contract is made[^POS-96247] |
| `roots` | the models at which a query can begin |
| `domain` | the models with their fields and relations, and the enums |
| `storage` | what the database must have, and the storage hash |
| `execution` | which fields the client fills in before it writes, with which generator, and the execution hash |
| `requiredCapabilities`, `profileHash` | the capabilities that the application requires, and their hash |
| `extensions` | which extensions the contract uses, and in which version[^POS-68459] |
| `defaultControlPolicy` | who changes the tables, and how strictly they are checked, if a table says nothing else |
| `meta`, `_generated` | notes for tools and readers, which no hash covers |

[^POS-96247]: **POS-96247.** The contract must name its family, such as `sql`, beside its target. *Applies to:* Every contract.
[^POS-68459]: **POS-68459.** The section `extensions` of `contract.json` must say which extensions the contract uses, and in which version. *Applies to:* Every contract.

`roots` and `domain` together show which models the application has and how they are related.[^POS-48767] Nobody has to look at `storage` for this.[^POS-48767] What a value object or an enum type of PostgreSQL contains is found only in `storage`.[^POS-48767] `roots` and `domain` have the same structure for SQL and for MongoDB, so a tool can list the models of any application and follow their relations without knowing the database.[^POS-86568] What is particular to SQL or to MongoDB stands only in `storage`, and in the key `storage` of each model, which names its table and columns.[^POS-86568]

[^POS-48767]: **POS-48767.** `roots` and `domain` together must show which models an application has and how they are related, without `storage`. *Applies to:* Every contract. What a value object or an enum type of PostgreSQL contains is found only in `storage`.
[^POS-86568]: **POS-86568.** Only the part of a contract on storage may have another form for another family. *Applies to:* Every contract. A tool can read the models of any contract without knowing the database. *Why:* [Databases](../databases.md#a-new-database-needs-a-new-target-and-sometimes-a-new-family), [MongoDB](../databases/mongodb.md#mongodb)

## Each entry has an address: its section, its namespace, its kind and its name

The section is `domain` or `storage`.[^POS-35012] The path in the file follows the address, so the table `Customer` stands at `storage.namespaces.public.entries.table.Customer`.[^POS-35012] In `storage`, a kind is called what the thing is, in the singular, and not after the package that brought it.[^POS-49745] So a tool finds an entry of any kind in the same way, also of a kind that an extension has added ([ADR 224](../../../architecture%20docs/adrs/ADR%20224%20-%20Namespace%20concretions%20address%20entities%20by%20coordinate.md)).

[^POS-35012]: **POS-35012.** Prisma ORM must identify everything in the contract by its section, `domain` or `storage`, its namespace, its kind and its name. *Applies to:* Every entry of a contract, and its path in `contract.json` follows this address. *Why:* [Data contract](../data-contract.md#two-models-can-have-the-same-name-in-different-namespaces)
[^POS-49745]: **POS-49745.** A kind in `storage` must be called what the thing is, in the singular, and not after the package that brought it. *Applies to:* Every kind of entry, also one that an extension adds.

A relation, a foreign key or a field that holds a value object refers to its target by the address, and states the namespace also if it is the same one: `{ "namespace": "public", "model": "Order" }`.[^POS-38643] If this were a text, such as `public.Order`, every reader would have to take it apart, and no name could have a dot in it.[^POS-38643]

[^POS-38643]: **POS-38643.** A relation, a foreign key, or a field that holds a value object must refer to its target by its address as an object, and always state the namespace, also if it is the same one. *Applies to:* Every such reference in `contract.json`. The entries of `roots`, `variants` and `base` refer in the same way. It is never a text such as `public.Order`.

Entries in `domain` can refer to `storage`, but not the reverse.[^POS-85625] So a migration can work with `storage` alone.[^POS-85625]

[^POS-85625]: **POS-85625.** Entries in `domain` may refer to `storage`, but never the reverse. *Applies to:* Every contract, so that a migration can work with `storage` alone. *Why:* [Enums and structured data](../types-and-values/enums-and-structured-data.md#the-contract-has-an-enums-names-and-values-in-domain-and-only-its-values-in-storage)

To understand an entry, nobody has to look for a setting elsewhere in the file.[^POS-33249] The team can state in TypeScript, for example, that no relation gets a foreign key in the database. In `contract.json`, there is no such setting: the foreign keys simply aren't there. There is one exception.[^POS-33249] The *control policy* of a table, or of another object in the database, says whether Prisma ORM may change it, and how strictly `db verify` checks it ([Migrations](../migrations.md)). What states none has the one in `defaultControlPolicy`.[^POS-33249] If this is `external`, which means that somebody else changes the database, it applies to everything, whatever the single table says.[^POS-33249]

[^POS-33249]: **POS-33249.** To understand an entry of `contract.json`, nobody must have to look for a setting elsewhere in the file. *Applies to:* Every entry. The one exception is `defaultControlPolicy`, which applies to every table, collection or other stored object that states no control policy, and if it is `external`, to all of them.

## Each field states its type, and whether it can be `null`

A field has one of three types.[^POS-20053] A *scalar* is a single value, such as a number or a text. A value object, such as an address, has fields of its own. A *union* is one of several such types, for example a number or a text. For a scalar, the contract names a *[codec](../../glossary.md#codec)*, which converts the value between the application and the database ([Types and values](../types-and-values.md)).[^POS-20053]

[^POS-20053]: **POS-20053.** The type of a field must be a scalar, a value object or a union of such types. *Applies to:* Every field. For a scalar, the contract names a codec.

`nullable` is always written, so nobody has to know what applies if it isn't there.[^POS-22852] A list has two such facts, because the list itself can be `null`, or an element in it: `Address[]?` or `Address?[]` ([ADR 258](../../../architecture%20docs/adrs/ADR%20258%20-%20List%20cardinality%20has%20independent%20container%20and%20element%20nullability.md)).[^POS-22852]

[^POS-22852]: **POS-22852.** `nullable` must always be written, and for a list both whether the list can be `null` and whether an element can. *Applies to:* Every field in `contract.json`.

A value object can contain others, and also itself, as an item of a menu contains further items.[^POS-81312] Its fields can't have other names in the database than in the source.[^POS-43611] On SQL, a value object needs a column that can hold JSON.[^POS-31702] If the target has none, emitting fails.[^POS-31702]

[^POS-81312]: **POS-81312.** A value object may contain other value objects, and also itself. *Applies to:* Every value object. *Why:* [Enums and structured data](../types-and-values/enums-and-structured-data.md#on-postgresql-a-value-object-is-a-jsonb-column-with-a-check-constraint)
[^POS-43611]: **POS-43611.** The fields of a value object must have the same names in the database as in the source. *Applies to:* Every value object.
[^POS-31702]: **POS-31702.** Emitting must fail if the contract has a value object and the target has no column that can hold JSON. *Applies to:* Every contract for a SQL database.

## A model has only the relations that the team has written on it

A *relation* leads from a model to another one, such as from an order to its customer, and has a name on the model where it starts. It says how many records there can be on each side, and which fields connect the two models.[^POS-49494] A relation to a model that is stored inside the other names no such fields.[^POS-49494]

[^POS-49494]: **POS-49494.** A relation must state its name on the model where it starts, how many records there can be on each side, and which fields connect the two models. *Applies to:* Every relation. One to an owned model states no fields.

The model whose table has the foreign key states it in full.[^POS-79428] `Order` does this with `@relation(fields: [customerId], references: [id])`. On `Customer`, the line `orders Order[]` is the *back-reference*, which gives the same connection a name from the other side. A back-reference is optional.[^POS-31231] If it is missing, the ORM client can't load the orders of a customer.[^POS-31231] The SQL query builder still can, because it joins any columns. Prisma ORM never adds a back-reference by itself: it would have to invent the name, and if a model had two foreign keys to `Customer`, both would get the same one ([ADR 319](../../../architecture%20docs/adrs/ADR%20319%20-%20Prisma%208%20never%20derives%20a%20back-reference.md)).[^POS-31231]

[^POS-79428]: **POS-79428.** The model whose table has the foreign key must state it in full, with the fields on both sides. *Applies to:* Every relation with a foreign key. In a Prisma schema, a back-reference has neither `fields` nor `references`. In TypeScript, it names the field of the other model with `by`.
[^POS-31231]: **POS-31231.** A back-reference must be optional, and Prisma ORM must never add one by itself. *Applies to:* Every relation whose foreign key is on the other model. Without it, the ORM client can't load the relation from this side, and the SQL query builder still can.

A foreign key can also say what the database does with an order if its customer is deleted or gets another id, with `onDelete` and `onUpdate`. If nothing is said, the default of the database applies ([ADR 166](../../../architecture%20docs/adrs/ADR%20166%20-%20Referential%20actions%20for%20foreign%20keys.md)).[^POS-54188] With `constraint: false`, a relation has no foreign key in the database.[^POS-96286][^POS-11461] Prisma ORM then doesn't imitate one in the client ([ADR 301](../../../architecture%20docs/adrs/ADR%20301%20-%20Prisma%208%20has%20no%20relationMode%20prisma.md)).[^POS-11461]

[^POS-54188]: **POS-54188.** If a foreign key says nothing about a deletion or a changed key, the default of the database must apply. *Applies to:* Foreign keys without `onDelete` or `onUpdate`.
[^POS-96286]: **POS-96286.** An author may state with `constraint: false` that a relation gets no foreign key in the database. *Applies to:* SQL databases. The contract then has no entry for the foreign key, and the relation still gets its index.
[^POS-11461]: **POS-11461.** If a relation has no foreign key in the database, Prisma ORM must not imitate one in the client. *Applies to:* Relations with `constraint: false`.

If a record on each side can have many on the other, as products can have several tags and tags several products, the relation goes through a table between the two.[^POS-92871] The team writes a model for this table, too, such as `ProductTag`, with a foreign key to each side ([ADR 267](../../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md)).[^POS-92871]

[^POS-92871]: **POS-92871.** A relation with many records on both sides must go through a table for which the author writes a model. *Applies to:* Every such relation on a SQL database, with a foreign key to each side. If the source is the schema of a Prisma 7 project, the model is made from it.

## A table has the name of its model unless it is mapped to another name

Another name for a single table or column is written with `@@map` or `@map`.[^POS-13164] In TypeScript, the team can also state one rule for all tables or columns, such as snake case. Prisma ORM applies it because the team has written it, and never by itself ([ADR 181](../../../architecture%20docs/adrs/ADR%20181%20-%20Contract%20authoring%20DSL%20for%20SQL%20TS%20authoring.md)).[^POS-13164] If a contract is made from an existing database, `@@map` is written wherever the name of the model differs from the name of the table.[^POS-17776]

[^POS-13164]: **POS-13164.** A table must be called exactly what its model is called, and a column what its field is called, unless the author states another name. *Applies to:* Every table and column, and on MongoDB every collection and the stored name of every field. A variant without a name of its own is stored in the table of its base. Prisma ORM never changes upper and lower case by itself. `@@map` and `@map` state another name for one of them, and for a SQL database in TypeScript, the author can also state one rule for all. *Why:* [Data contract](../data-contract.md#the-contract-separates-the-models-from-their-storage)
[^POS-17776]: **POS-17776.** If a contract is made from an existing database, `@@map` must be written wherever the name of a model differs from that of its table. *Applies to:* `contract infer`.

A column type can get a short name in the source, an *alias*. The alias isn't in `contract.json`: each column has the type itself.[^POS-18404]

[^POS-18404]: **POS-18404.** An alias for a column type must not appear in `contract.json`: each column has the type itself. *Applies to:* Every alias, also one from a `types` block of a Prisma schema. *Why:* [Prisma Schema Language](prisma-schema-language.md#a-column-type-can-have-arguments-and-an-alias), [Generated values](../types-and-values/generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)

If the source is the schema of a Prisma 7 project, fields and models can be marked there with `@ignore` and `@@ignore`. The contract then has columns that belong to no field, and tables without a model. They stand only in `storage`.[^POS-72899] So migrations create and check them, but the ORM client neither returns them nor writes to them ([ADR 267](../../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md)).[^POS-72899] The languages of Prisma 8 have no way to write this.

[^POS-72899]: **POS-72899.** Migrations must create and check columns without a field and tables without a model, and the ORM client must neither return them nor write to them. *Applies to:* Contracts from the schema of a Prisma 7 project, for example with `@ignore`, `@@ignore` or `Unsupported(…)`. They stand only in `storage`.

## An owned model names its `owner`

A shop on MongoDB, for example, may keep the items of an order inside the document of the order. The model of an item then has the entry `"owner": "Order"`, which always means the `Order` in the namespace of the item.[^POS-52373] That it belongs to an order is a fact about the item, and so it stands there. In which field of the document the items are is a question of storage. So it stands in the model `Order`, in its key `storage`, under `relations`.[^POS-52373] On SQL, a column takes the place of this field. The relation from the order to its items says nothing about storage.[^POS-52373]

[^POS-52373]: **POS-52373.** A model that is stored inside another one must name that one as its `owner`, and the owner must say in its key `storage` where. *Applies to:* Every owned model, on MongoDB in a field of the document, and on SQL databases in a column. The relation says nothing about storage.

An item can in turn own other models. But a record must not have a second place where it is kept, so the contract refuses these:

- a model that has an owner and also a collection of its own[^POS-59110]
- a model that is stored inside another one that isn't its owner; data that several models contain is a value object[^POS-30094]
- a model that contains itself, directly or through others[^POS-25851]

[^POS-59110]: **POS-59110.** A model that has an owner must not have a table or collection of its own. *Applies to:* Every owned model, which can itself own others.
[^POS-30094]: **POS-30094.** A model must be stored only inside its owner, and data that several models contain must be a value object. *Applies to:* Every model that is stored inside another one.
[^POS-25851]: **POS-25851.** A model must not contain itself, directly or through others. *Applies to:* Every owned model. A value object may.

## A variant lists only the fields that it adds to its base

In the shop, `Payment` is the *base*, and `CardPayment` and `BankTransfer` are its *variants*. The base names the field that tells them apart, the *discriminator*, and lists the variants by the values of this field.[^POS-76842] `CardPayment` names `Payment` as its base, and a reader finds the fields that all payments share there.[^POS-76842] On SQL, the values of the discriminator also stand in `storage`, because they are stored in every row.[^POS-77977] So a migration notices if one of them changes ([ADR 309](../../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).[^POS-77977]

[^POS-76842]: **POS-76842.** A variant must list only the fields that it adds and name its base, and the base must name the discriminator and list the variants by its values. *Applies to:* Every model with variants.
[^POS-77977]: **POS-77977.** The values of a discriminator must also stand in `storage`, so that a migration notices if one of them changes. *Applies to:* Every model with variants on a SQL database.

If both have the same table in the contract, they share it.[^POS-55771] If `CardPayment` has a table of its own, the ORM client joins the two. On MongoDB, variants always share the collection of their base.[^POS-12510]

[^POS-55771]: **POS-55771.** The contract must state the table of each variant and its base, and no strategy such as "joined". *Applies to:* Every model with variants on a SQL database. The ORM client sees whether the tables are the same. *Why:* [Data contract](../data-contract.md#the-contract-says-what-the-database-must-have-not-how-to-create-it)
[^POS-12510]: **POS-12510.** A variant must always be stored in the collection of its base, and have no owner of its own. *Applies to:* Every variant on MongoDB. *Why:* [MongoDB](../databases/mongodb.md#all-variants-of-a-model-are-stored-in-one-collection)

The contract speaks of a base and of variants, and not of inheritance.[^POS-48608] It only says how the data is related, and leaves open whether the application uses classes for it.

[^POS-48608]: **POS-48608.** The contract must speak of a base and variants, and never of inheritance. *Applies to:* Every contract. It leaves open whether the application uses classes.

If `CardPayment` shares the table of `Payment`, an index on a field that only it has would also cover the rows of the other payments. A unique one would then mean something wrong. On SQL, a unique constraint on such a field is therefore refused, and also an index without a condition.[^POS-66292] The one exception is the index of a foreign key.[^POS-66292] The team writes the condition itself, such as `` where: sql`type = 'card'` ``.[^POS-66292] On MongoDB, Prisma ORM adds it ([ADR 173](../../../architecture%20docs/adrs/ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md)).[^POS-62067]

[^POS-66292]: **POS-66292.** A unique constraint, or an index without a condition, on a field that only one variant has must be refused if the variant shares the table of its base. *Applies to:* SQL databases. The index of a foreign key is the one exception. The author writes the condition of the index. On MySQL and MariaDB, which have no such indexes, the author declares the field and its index on the base, or gives the variant a table of its own.
[^POS-62067]: **POS-62067.** Prisma ORM must add the condition for its variant to an index on a field that only one variant has. *Applies to:* MongoDB.

## A foreign key names the index or key that covers its source columns

To find the orders of a customer quickly, the database needs an index on `customerId`. The primary key or a unique constraint can also do this, if it begins with this column.[^POS-20847] The contract says which one it is, so nobody has to work it out.[^POS-63298] If the team has declined the index with `index: false`, the entry is missing.[^POS-63298] This is the foreign key of `Order`, with its index:

[^POS-20847]: **POS-20847.** Prisma ORM must give each relation with a foreign key an index on its columns, unless the author declines it with `index: false` or names another index or key that serves it. *Applies to:* SQL databases, also with `constraint: false`. The index is left out if the primary key, a unique constraint or a unique index without a condition has exactly its columns. The schema of an earlier Prisma version is taken as it is. *Why:* [Data contract](../data-contract.md#the-contract-says-what-the-database-must-have-not-how-to-create-it)
[^POS-63298]: **POS-63298.** A foreign key must name the index, the primary key or the unique constraint that serves it, and an index must stand in the contract as an entry with a name of its own. *Applies to:* Every foreign key on a SQL database. There is no entry such as `index: true` at the foreign key. An index or key serves the foreign key only if its first columns are those of the foreign key. The reference is missing if the author has declined the index, or if the schema of an earlier Prisma version has nothing that serves the foreign key. *Why:* [Data contract](../data-contract.md#the-contract-says-what-the-database-must-have-not-how-to-create-it)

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

Two indexes that do the same are wasted, so Prisma ORM leaves out those that nobody has asked for by name ([ADR 161](../../../architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md)):

- If two indexes are identical, it keeps the one that the team has named, or the first if neither has a name.[^POS-47785] If the team has named both, both are kept with a warning if the names are exact (`map:`), and refused if they are only prefixes (`name:`).[^POS-47785]
- If the primary key, a unique constraint or a unique index without a condition has exactly the columns of a plain index, it leaves the plain index out.[^POS-47215] If the team has named it, it stays, with a warning.[^POS-47215]

[^POS-47785]: **POS-47785.** Of two identical indexes, Prisma ORM must keep the one that the author has named, or the first if neither has a name. *Applies to:* SQL databases. If both are named, both are kept with a warning if the names are exact (`map:`), and refused if they are prefixes (`name:`). Nothing is left out if the source is the schema of an earlier Prisma version.
[^POS-47215]: **POS-47215.** Prisma ORM must leave out a plain index if the primary key, a unique constraint or a unique index without a condition has exactly its columns. *Applies to:* SQL databases. If the author has named the index, it stays, with a warning. Nothing is left out if the source is the schema of an earlier Prisma version.

The foreign key then names what is left.[^POS-21912] None of this is done if the source is the schema of an earlier Prisma version, because the contract then has to describe the database exactly as it is.[^POS-47785][^POS-47215]

[^POS-21912]: **POS-21912.** If an index was left out, the foreign key must name the index or key that is left. *Applies to:* Foreign keys on SQL databases.

## On SQL, `db verify` matches an index by its name, and a key by its columns

The name of the index above ends in a hash of its content.[^POS-12536] An index with another condition thus has another name, and so do two versions of a check constraint. `db verify` and `migration plan` look for the name.[^POS-12536] The reason is PostgreSQL: it rewrites the SQL text of a condition or a check when it stores it, so this text can't be compared with the one in the contract. What isn't such a text, the columns, the type, the options and whether the index is unique, is also compared.[^POS-12536]

[^POS-12536]: **POS-12536.** `db verify` and `migration plan` must recognize an index or a check constraint by its name, which ends in a hash of its content. *Applies to:* Indexes and check constraints on SQL databases. For an index, the columns, the type, the options and whether it is unique are compared, too. A name that the author has written with `map:` has no hash.

If the team has written an exact name with `map:`, as for an index that exists already, the name says nothing about the content. Then the text is compared as well ([ADR 243](../../../architecture%20docs/adrs/ADR%20243%20-%20Name-identified%20indexes%20and%20exact-name%20adoption.md), [ADR 244](../../../architecture%20docs/adrs/ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md)).[^POS-84519]

[^POS-84519]: **POS-84519.** If the author has written the exact name of an index or a check with `map:`, `db verify` must also compare its SQL text. *Applies to:* Indexes and check constraints on SQL databases, such as an index that exists already, because the name says nothing about the content.

A primary key, a foreign key or a unique constraint has no such text, and is compared by what it consists of, above all its columns.[^POS-41263] The contract can record a name for it, but a database in which it is called something else satisfies the contract as well.[^POS-41263]

[^POS-41263]: **POS-41263.** `db verify` must compare a primary key, a foreign key or a unique constraint by what it consists of, above all its columns, and not by its name. *Applies to:* SQL databases. A database in which such a key has another name than in the contract satisfies the contract as well.

## `contract.json` has a canonical form, so equal contracts have equal hashes

The storage hash covers the text of the section `storage`. So the same meaning must always give the same text.[^POS-97509] Each family of databases, such as SQL, therefore has a list of entries that mean the same as no entry at all, and never writes them.[^POS-97509] For SQL, this list has, for example, the empty parameters of a column type without any, `"many": false`, which says that a column holds no list, and `onDelete` with the value `noAction`.[^POS-97509] `"unique": false` of an index isn't on it, so it is always written.[^POS-97509] The family also sorts the lists whose order means nothing, such as the indexes of a table ([ADR 010](../../../architecture%20docs/adrs/ADR%20010%20-%20Canonicalization%20Rules.md)).[^POS-65579]

[^POS-97509]: **POS-97509.** Each family must have a list of entries that mean the same as no entry, and never write them, so that the same meaning gives the same text in `contract.json`. *Applies to:* Every contract. For SQL, these are for example `"many": false` and `onDelete` with the value `noAction`, but not `"unique": false` of an index. The exception is what the family doesn't understand, such as an option of an index.
[^POS-65579]: **POS-65579.** The family must sort the lists whose order means nothing. *Applies to:* Every contract, for example the indexes of a table.

What isn't on the list stays as the team has written it.[^POS-25891] An option of an index, for example, belongs to the target or the extension that brought the kind of index, and only this one knows what it means. If the team writes `fastupdate: false`, leaving it out would change the index, because PostgreSQL turns the option on by default. This has a price: an option that is written out although it is the default gives another hash, and with it a migration that changes no setting.[^POS-25891] For an index, this migration may only rename it, but it may also build it anew.

[^POS-25891]: **POS-25891.** What isn't on the family's list of entries to leave out must stay in the contract as the author has written it. *Applies to:* Every entry, such as an option of an index, which only the target or extension understands that brought the kind of index. An option that is written out although it is the default gives another hash.

What an extension writes in the section `extensions` is in no hash.[^POS-91903] What it adds to `storage` is covered by the storage hash, like everything else there.[^POS-35870] If a reader doesn't know an extension, it keeps the content of its section and doesn't interpret it.[^POS-85174]

[^POS-91903]: **POS-91903.** What an extension writes in the section `extensions` of `contract.json` must be in no hash. *Applies to:* Every extension.
[^POS-35870]: **POS-35870.** What an extension adds to `storage` must be covered by the storage hash. *Applies to:* Every extension.
[^POS-85174]: **POS-85174.** A reader that doesn't know an extension must keep the content of its section and not interpret it. *Applies to:* Every reader of `contract.json`, for the section `extensions`.

No hash covers the family or the target.[^POS-62493] Prisma ORM only compares hashes within one project, which has only one target, or with those of its extensions. If a contract is used for the wrong database, a separate check refuses it.[^POS-93258]

[^POS-62493]: **POS-62493.** Each hash of a contract must be computed from one section of the file: the storage hash of `storage`, the profile hash of the required capabilities, and the execution hash of `execution`. *Applies to:* Every contract. One without the section `execution` has no execution hash, and nothing compares this hash. No hash covers anything else, such as `domain`, `meta`, `_generated`, `extensions`, `formatVersion`, the family or the target. *Why:* [Data contract](../data-contract.md#hashes-identify-a-contract-and-db-verify-compares-the-databases-schema-with-it)
[^POS-93258]: **POS-93258.** A client and every command must refuse a contract that names another target than their own. *Applies to:* Every client, and every command for the contract of the application and those of its extensions. This says nothing about the snapshots of contracts in migrations. *Why:* [Databases: An application usually imports its database target through a facade such as `@prisma/orm-mysql`](../databases.md#an-application-usually-imports-its-database-target-through-a-facade-such-as-prismaorm-mysql), [Databases: The MariaDB target extends the MySQL target](../databases.md#the-mariadb-target-extends-the-mysql-target), [MySQL and MariaDB](../databases/mysql-and-mariadb.md#mariadb-is-a-separate-target-and-not-an-option-of-mysql)

## The prefix of a capability says whether the database or the connection must provide it

A capability of the database begins with `db.`, and one of the connection with `conn.`.[^POS-26265] So it is clear who can check it. The list is sorted and names each capability once.[^POS-48846] It never names a version of the database, only the features that are needed.[^POS-62686] Extensions declare no capabilities.[^POS-58086]

[^POS-26265]: **POS-26265.** The key of a capability must begin with `db.` if the database has to provide it, and with `conn.` if the connection has to. *Applies to:* Every capability that Prisma ORM publishes. A contract may contain a key with another beginning, and nothing checks it. *Why:* [Databases](../databases.md#the-contract-lists-the-capabilities-that-the-application-requires-such-as-returning), [Capabilities](../databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)
[^POS-48846]: **POS-48846.** The list of capabilities in `contract.json` must be sorted and name each capability once. *Applies to:* Every contract.
[^POS-62686]: **POS-62686.** `contract.json` must contain the single keys of the capabilities, and no version of a database. *Applies to:* Every contract. A supplied list such as `postgres18` is written out as its keys. *Why:* [Capabilities](../databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)
[^POS-58086]: **POS-58086.** Neither an adapter nor an extension may declare capabilities. *Applies to:* Every adapter and every extension. What an extension brings is there as soon as the team has added it. *Why:* [Data contract](../data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [Capabilities](../databases/capabilities.md#the-target-descriptor-declares-the-capabilities-of-a-database-and-the-driver-those-of-a-connection), [Extensions](../extensions.md#an-extension-cant-replace-an-existing-type-or-function)

The team can leave out a capability that it doesn't want to use.[^POS-26767] It then writes the others one by one, instead of including `+postgres18`. Without `db.jsonAgg`, for example, the ORM client loads the orders of customers with a query of its own, and no longer in one query together with the customers.[^POS-85905]

[^POS-26767]: **POS-26767.** The author of a contract may leave out a capability that the database or the connection has. *Applies to:* Every contract for a SQL database. The features that need it are then unavailable, or the ORM client takes another way. *Why:* [Capabilities](../databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)
[^POS-85905]: **POS-85905.** If the ORM client can't load related records in the same statement, it must load each relation with a query of its own, for all parents together. *Applies to:* Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement. If there are very many parents, a relation takes several statements. A prepared read with `include` is refused instead, because it is one statement. *Why:* [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client](../queries/orm-client.md#a-read-is-one-statement-wherever-the-database-can-load-related-records-in-it)

Once a capability is published, its meaning doesn't change.[^POS-74545] The lists that Prisma ORM brings, such as `postgres18`, don't change within a major version either, so a contract that nobody edits goes on requiring the same.[^POS-21181]

[^POS-74545]: **POS-74545.** A published capability must keep its meaning for good, and a new meaning needs a new key. *Applies to:* Every key that Prisma ORM publishes. *Why:* [Capabilities](../databases/capabilities.md#a-capability-never-changes-its-meaning-and-a-supplied-list-changes-only-in-a-major-version)
[^POS-21181]: **POS-21181.** A supplied list of capabilities must not change within a major version of Prisma ORM. *Applies to:* Every list for a version of a database, such as `postgres17`, and for a driver, such as `postgresDriver`. A new capability of a database can come in a minor release only together with a new list, such as the one for a newly supported version. *Why:* [Capabilities](../databases/capabilities.md), [Capabilities: A capability never changes its meaning, and a supplied list changes only in a major version](../databases/capabilities.md#a-capability-never-changes-its-meaning-and-a-supplied-list-changes-only-in-a-major-version)

For an SQL database, a contract without a list is refused, and one with an empty list too.[^POS-33714][^POS-69119] The functions of the SQL family, on which the package for a database builds, are less strict: they accept an empty list, by which somebody states that the contract requires nothing.[^POS-69119]

[^POS-33714]: **POS-33714.** A contract for a SQL database must have a list of capabilities, and Prisma ORM must refuse one without it. *Applies to:* The packages for SQL databases, and a source that the config builds itself with `prismaContract` or `prisma7Contract`. There is no default. The exception is whoever calls the contract builders of the SQL family directly: the contract then requires nothing. *Why:* [Data contract](../data-contract.md#the-team-lists-the-required-capabilities-and-prisma-orm-adds-none), [Capabilities](../databases/capabilities.md#the-contracts-author-lists-the-required-capabilities-usually-with-a-supplied-list-such-as-postgres18)
[^POS-69119]: **POS-69119.** The packages for SQL databases must refuse an empty list of capabilities. *Applies to:* Every contract for a SQL database. The functions of the SQL family accept an empty list, by which somebody states that the contract requires nothing.

## `migration plan` accepts a stored contract that breaks a newer rule

To plan a migration, Prisma ORM reads contracts that an earlier release has written, perhaps years ago. It checks their format version, their storage hash and their structure, but not the rules that were added since.[^POS-24030] Such a contract may break one of these rules, and the user needs exactly this contract to plan the change that puts it right.[^POS-24030]

[^POS-24030]: **POS-24030.** Prisma ORM must be able to plan a migration from a stored contract that breaks a rule which was added later. *Applies to:* Contracts that an earlier release from 8.0.0 on has written. Only their format version, their storage hash and their structure are checked. A client for a SQL database refuses such a contract, while one for MongoDB still runs a contract that 8.0.1 wrote. *Why:* [Data contract](../data-contract.md#tools-read-contractjson-and-never-run-the-contract-source)

A contract that an application gives to its client must also contain nothing that the client can't work with.[^POS-86210] Each field has to have the type of its column, and a model with variants has to be stored in a way that the client can read and write.[^POS-86210] `contract emit` refuses the same mistakes, so they are usually found there.[^POS-86210]

[^POS-86210]: **POS-86210.** A contract that an application gives to its client must contain nothing that the client can't work with. *Applies to:* Every contract for a SQL database: each field has the type of its column, and a model with variants is stored in a way that the client can read and write. `contract emit` refuses the same mistakes.

A contract that is read back is the same as the one that was written, and gives the same hashes.[^POS-21192] So Prisma ORM can compute a hash again and compare it with the one that is stored.[^POS-21192] If somebody has changed `storage` or the list of capabilities by hand, it no longer matches. A change to the models in `domain` doesn't show in this way, because no hash covers them. It shows in CI, which emits the contract again.

[^POS-21192]: **POS-21192.** A contract that is read back must be the same as the one that was written, and give the same hashes. *Applies to:* Every contract, so that Prisma ORM can compute a hash again and compare it with the stored one.
