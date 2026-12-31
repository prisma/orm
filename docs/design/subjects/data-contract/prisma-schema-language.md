---
type: Subject Page
title: "Prisma Schema Language"
description: "How you write your models in the Prisma Schema Language: its fixed grammar, a Prisma schema in several files, blocks and attributes, and what targets and extensions add to them, types and aliases, SQL text and other tagged literals, mixins, and what the editor reports. For example: an extension never changes the grammar. What a model, a relation or a default means belongs to \"Data contract\"."
x-presents: [POS-87871]
x-belongs-to: /design/subjects/data-contract.md
---

# Prisma Schema Language

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Data contract](../data-contract.md). <!-- recall -->

The Prisma Schema Language is one of the two languages in which you write your models, and the other is TypeScript ([Data contract](../data-contract.md)).[^POS-11757] A text in this language is called a *Prisma schema*. It consists of blocks, such as `model Customer { … }`. A block has fields, or entries with a value, and attributes, which begin with `@` or `@@`. The [Prisma 8 skill](../../../../skills/prisma-8/references/contract.md) shows how each is written. The grammar of the language is fixed, so every Prisma schema can be read by the same rules.[^POS-87871] Even so, a database or an extension can add to the language, because it describes as data what it adds.[^POS-53174] This page first explains how you write a Prisma schema, and then [how something is added](#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar).

[^POS-11757]: **POS-11757.** A team must be able to write its models in the Prisma Schema Language or in TypeScript. *Scope:* Every contract. *Explained in:* [Glossary: Contract](../../glossary.md#contract), [Glossary: Contract source](../../glossary.md#contract-source), [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models), [Emitting the contract](emitting.md#a-contract-provider-reads-your-models-for-contract-emit)
[^POS-87871]: **POS-87871.** Only Prisma ORM itself may read the text of a Prisma schema, and no target or extension may bring code for this or change the grammar. *Scope:* Every target and every extension. The exception is the text of a literal with a tag, which the type of the tag reads. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Writing an extension](../extensions/writing-an-extension.md#an-extension-can-add-new-kinds-of-database-objects-to-the-contract)
[^POS-53174]: **POS-53174.** A target or an extension must describe as data what it adds to the Prisma Schema Language. *Scope:* Every block, attribute and type that it adds: how it is called, and which values it takes. The description can also demand that a block and an attribute go together. For a block or an attribute, it also brings a function that makes entries of the contract from it. *Explained in:* [Emitting the contract](emitting.md#contract-emit-validates-the-contract-without-a-database), [Writing an extension](../extensions/writing-an-extension.md#an-extension-can-add-new-kinds-of-database-objects-to-the-contract)

## A Prisma schema can consist of several files

The config names the files with a pattern, such as `./prisma/**/*.prisma`. A file belongs to the contract if it matches this pattern and begins with the line `// use prisma-8`.[^POS-99905] `contract emit` and the editor ignore a matching file without this line, and don't report it.[^POS-99905] So the schema of Prisma 7 can lie in the same folder. If no file matches, or no matching file has the line, `contract emit` fails.[^POS-59077] `contract format` is different: it formats every file that matches.[^POS-45949] If the schema of Prisma 7 has to stay as it is, the pattern must not match it.

[^POS-99905]: **POS-99905.** A file must belong to the contract only if it matches the pattern in the config and begins with the line `// use prisma-8`. *Scope:* Every Prisma schema, except the schema of an earlier Prisma version that is named as the source. `contract emit` and the editor ignore a matching file without this line and don't report it. *Explained in:* [Glossary](../../glossary.md#contract-provider), [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models)
[^POS-59077]: **POS-59077.** `contract emit` must fail if no file matches the pattern in the config, or none that matches has the line `// use prisma-8`. *Scope:* Every project whose source is a Prisma schema, except the schema of an earlier Prisma version.
[^POS-45949]: **POS-45949.** `contract format` must format every file that matches the pattern in the config, also without the line `// use prisma-8`. *Scope:* Every project whose source is a Prisma schema. So the pattern must not match the schema of Prisma 7 if this one has to stay as it is.

All files are read together.[^POS-49036] A relation can name a model in another file, and a new file that matches belongs to the contract without a change to the config ([ADR 346](../../../architecture%20docs/adrs/ADR%20346%20-%20A%20PSL%20contract%20is%20every%20file%20its%20config's%20glob%20matches%20that%20opts%20in.md)).[^POS-49036]

[^POS-49036]: **POS-49036.** All files of a Prisma schema must be read together, so that a relation can name a model in another file. *Scope:* Every Prisma schema in several files. A new file that matches needs no change to the config.

On PostgreSQL, a Prisma schema can put its models into several *[namespaces](../../glossary.md#namespace)*, which are the schemas of the database.[^POS-18801] A name without its namespace means the nearest declaration: first one in the same namespace, then one at the top level, and then a type of the target or an extension.[^POS-69843] Other namespaces are never searched, so in `public`, the name `Customer` never means `support.Customer`.[^POS-69843]

[^POS-18801]: **POS-18801.** Two models may have the same name if they are in different namespaces. *Scope:* Contracts for PostgreSQL, where a namespace is a schema. A contract for MySQL, MariaDB, SQLite or MongoDB has only one namespace. *Explained in:* [Glossary](../../glossary.md#namespace), [The contents of contract.json](contract-json.md#each-entry-is-found-by-section-namespace-kind-and-name)
[^POS-69843]: **POS-69843.** In a Prisma schema, a name without its namespace must mean the nearest declaration: in the same namespace, then at the top level, then among the types of the target and the extensions. *Scope:* Every name in a Prisma schema. The name of a mixin after `+` never means a type: there, the supplied mixins such as `postgres18` come last. Other namespaces are never searched. *Explained in:* [Glossary](../../glossary.md#supplied-mixin)

## You list the required capabilities in a `capabilities` block

In a Prisma schema for a SQL database, the `capabilities` block[^POS-90451] is written once, at the top level of one of the files, and has a line for each *[capability](../databases/capabilities.md)*[^POS-907605], a feature that not every database or connection has. This is the beginning of a Prisma schema for PostgreSQL 18:

[^POS-90451]: **POS-90451.** The capabilities must be listed beside the models: in a `capabilities` block in the Prisma schema, or in `requiredCapabilities` in TypeScript. *Scope:* Contracts for SQL databases. There are three exceptions: a Prisma 7 schema has its list in the options of `prisma7Schema`, until Prisma 9 a Prisma schema may have it in the config instead, but not in both places, and a source that the config builds itself may have it in its options. *Explained in:* [Glossary](../../glossary.md#capability), [Capabilities](../databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)
[^POS-907605]: **POS-907605.** A Prisma schema must have its `capabilities` block only once, at the top level of one of its files. *Scope:* Prisma schemas for SQL databases, also those in several files. The block has a line for each capability or supplied list.

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}
```

`+postgres18` includes a list that Prisma ORM supplies, here the capabilities of PostgreSQL 18, and `+postgresDriver` those of the driver's connection.[^POS-89890] Instead of a list, you can name single capabilities, such as `db.returning`. Naming one that an included list has already is an error.[^POS-42469]

[^POS-89890]: **POS-89890.** Prisma ORM must supply lists of capabilities, for versions of a database and for each driver, which the author of a contract can include. *Scope:* SQL databases, for example `postgres18` and `postgresDriver`. PostgreSQL has a list for each supported version. The others have one for their oldest supported version, and a further one only when a feature needs a newer version, so MySQL has only `mysql8_4`. *Explained in:* [Glossary: Capability](../../glossary.md#capability), [Glossary: Supplied mixin](../../glossary.md#supplied-mixin), [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models), [Databases](../databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](../databases/capabilities.md#you-choose-the-required-capabilities-usually-as-a-supplied-list)
[^POS-42469]: **POS-42469.** If a block gets two fields or other entries of the same name, this must be an error, and neither may override the other. *Scope:* Fields, entries and keys of a block that includes a mixin, also a capability that an included list has already. Attributes are not compared. *Explained in:* [Glossary](../../glossary.md#mixin)

## A column type can have arguments and an alias

A type with arguments is written like a call, such as `Varchar(191)` or `pgvector.Vector(1536)`.[^POS-83914] A type without arguments is only a name, such as `Int` ([Types and values](../types-and-values.md)).[^POS-83914] If the same type with the same arguments is needed often, you give it a short name, an *alias*, in a `types` block:

[^POS-83914]: **POS-83914.** A column type with arguments must be written like a call, such as `Varchar(191)`, and one without arguments as a name only. *Scope:* Every column type in a Prisma schema.

```prisma
types {
  Embedding1536 = pgvector.Vector(1536)
}
```

The alias is only in the contract source. In the contract, each column has the type itself.[^POS-18404]

[^POS-18404]: **POS-18404.** An alias for a column type must not appear in `contract.json`: each column has the type itself. *Scope:* Every alias, also one from a `types` block of a Prisma schema. *Explained in:* [The contents of contract.json](contract-json.md#a-table-is-named-after-its-model-unless-you-map-it), [Generated values](../types-and-values/generated-values.md#each-kind-of-generated-id-has-a-type-alias-such-as-ulid)

## SQL text in a Prisma schema needs the `sql` tag

A Prisma schema takes SQL text only as a *tagged literal*: a tag that names the type of the text, and then the text in backticks or quotes. An example is the condition of an index, which makes it cover only some of the rows: `` @@index([authorId], where: sql`(archived_at IS NULL)`, name: "posts_author_active") ``. A plain string wouldn't say whether it is a text or SQL, and quotes in the SQL would have to be escaped. Between backticks, SQL looks like SQL, also across several lines ([ADR 268](../../../architecture%20docs/adrs/ADR%20268%20-%20Raw%20SQL%20is%20a%20value%20of%20the%20data%20type%20sql-expression.md)).[^POS-23833]

[^POS-23833]: **POS-23833.** A Prisma schema must take raw SQL only as a literal with the tag `sql`, and never as a plain string. *Scope:* Every place in a Prisma schema for raw SQL.

`contract emit` doesn't interpret such SQL.[^POS-52348] It only brings the white space into one form, for example by removing the indentation that all lines share.[^POS-52348] The default of a column has checks of its own, and refuses for example a text with a semicolon or a comment, because it has to be a single expression.[^POS-52348] TypeScript has the same `sql` tag, and the same SQL gives the same contract.[^POS-48438]

[^POS-52348]: **POS-52348.** `contract emit` must not interpret raw SQL in a contract source, and only bring its white space into one form, such as by removing the indentation that all lines share. *Scope:* Raw SQL in a Prisma schema and in TypeScript. This can change a string constant that spans several lines. Two places check the form of the text: a default is refused for example with a semicolon or a comment, because it has to be a single expression, and the text in `Raw` has to be a single type name. The exception in TypeScript is `.default({ kind: 'function', expression })`, which stores its text as it is written, without these checks. `db verify` and migrations parse a default only to compare it with the one that the database reports. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [How a default is written and stored](../types-and-values/values-in-the-contract.md#a-defaults-type-follows-from-how-you-write-it)
[^POS-48438]: **POS-48438.** The same SQL with the tag `sql` must give the same contract in a Prisma schema and in TypeScript. *Scope:* Every contract source.

There are tags for other types, too, such as `json`. The type to which the tag belongs then reads the text, refuses it if it isn't one of its values, and brings it into the form that the contract stores.[^POS-45125] The contract stores such a value where any other value would stand, for example as the default of a column ([ADR 129](../../../architecture%20docs/adrs/ADR%20129%20-%20Template-Tagged%20Literals%20for%20Extensions.md)).[^POS-45125]

[^POS-45125]: **POS-45125.** The type to which the tag of a literal belongs must read the text, refuse it if it isn't one of its values, and bring it into the form that the contract stores. *Scope:* Every tagged literal in a Prisma schema, such as `json`. The text of `sql` isn't interpreted. The contract stores the value where any other value would stand. *Explained in:* [How a default is written and stored](../types-and-values/values-in-the-contract.md#a-defaults-type-follows-from-how-you-write-it)

## Models can share fields through a mixin

A *[mixin](../../glossary.md#mixin)* is a named set of fields or other members. Each block that needs them includes the mixin with `+` and its name:

```prisma
model mixin Timestamps {
  createdAt DateTime @default(now())
  updatedAt DateTime @onCreate(now()) @onUpdate(now())
}

model Document {
  id Int @id
  +Timestamps
}
```

The contract is the same as if the fields stood in `Document`, and doesn't mention the mixin.[^POS-21244] A mixin is for one kind of block, here `model`.[^POS-27046] There are also mixins for enums, policies and capabilities, for example. If a block gets two fields or other entries of the same name, this is an error, and neither one overrides the other.[^POS-42469] A mixin can't include another one ([ADR 269](../../../architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md)).[^POS-25158]

[^POS-21244]: **POS-21244.** A mixin must give the same contract as if its members stood in the block that includes it, and the contract must not mention it. *Scope:* Every mixin in a Prisma schema. *Explained in:* [Glossary](../../glossary.md#mixin)
[^POS-27046]: **POS-27046.** A mixin must be for blocks with one keyword, such as `model` or `policy_select`. *Scope:* Every mixin in a Prisma schema. *Explained in:* [Glossary](../../glossary.md#mixin)
[^POS-25158]: **POS-25158.** A mixin must not include another mixin. *Scope:* Every mixin in a Prisma schema.

## Targets and extensions can add blocks and types, but no new grammar

Only Prisma ORM itself reads the text of a Prisma schema.[^POS-87871] No target, which is the support for one database, and no extension can bring code for this.[^POS-87871] So every Prisma schema can be read by the same rules, and no extension can change what the text of another one means.

A target or an extension describes as data what it adds to the language: how the new block, attribute or type is called, and which values it takes.[^POS-53174] For a block or an attribute, it also brings a function that makes entries of the contract from it.[^POS-53174] The PostgreSQL target, for example, brings the attribute `@@rls` and blocks for the policies of row-level security. The core of Prisma ORM doesn't know either of them:

```prisma
model Profile {
  id     Int    @id
  userId String

  @@rls
}

policy_select profile_owner_read {
  target = Profile
  roles  = [authenticated]
  using  = sql`"userId"::uuid = auth.uid()`
}
```

**An attribute stands inside a block and says something about it or one of its fields, and a block adds an entry** with a name of its own.[^POS-27896] `@@rls` turns on row-level security for the table of `Profile`, and `profile_owner_read` is a new policy. The description can also demand that the two go together.[^POS-53174] Without `@@rls` on `Profile`, the policy is an error.[^POS-86036] Prisma ORM checks what an added block or attribute means only when it has read the whole Prisma schema, so the order of the blocks makes no difference.[^POS-10762]

[^POS-27896]: **POS-27896.** A block must add an entry with a name of its own to the contract, and an attribute must stand inside a block and say something about it or one of its fields. *Scope:* Every attribute and block that a target or an extension adds.
[^POS-86036]: **POS-86036.** A policy may stand only on a model with `@@rls`. *Scope:* PostgreSQL. *Explained in:* [Row-level security on PostgreSQL](../databases/row-level-security.md#row-level-security-policies-are-part-of-the-contract)
[^POS-10762]: **POS-10762.** The order of the blocks in a Prisma schema must make no difference. *Scope:* Every Prisma schema. What an added block or attribute means is checked only when the whole schema has been read.

**In a Prisma schema, you write the types and tags of an extension with its name in front,** as in `pgvector.Vector(1536)`.[^POS-98244] The extension has to be in `prisma.config.ts`, because a Prisma schema can't add one.[^POS-16721] A prefix can also be a namespace of the Prisma schema itself, as in `auth.Role`. One that belongs to nobody is an error ([ADR 104](../../../architecture%20docs/adrs/ADR%20104%20-%20PSL%20extension%20namespacing%20%26%20syntax.md)).[^POS-96546] `extension postgis {}` in a Prisma schema declares something else: an extension of PostgreSQL that the database must have.[^POS-42494]

[^POS-98244]: **POS-98244.** The types and tags that an extension adds must have the name of the extension as a prefix, as in `pgvector.Vector(1536)`. *Scope:* Every extension. Only the family and the target add such names without a prefix, although they can have one, too, as in `pg.enum(…)`. *Explained in:* [Glossary](../../glossary.md#namespace), [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Types and values](../types-and-values.md#column-types-come-from-targets-and-extensions), [How a default is written and stored](../types-and-values/values-in-the-contract.md#a-defaults-type-follows-from-how-you-write-it)
[^POS-16721]: **POS-16721.** The team must add an extension of Prisma ORM in `prisma.config.ts`, and not in the Prisma schema. *Scope:* Every extension of Prisma ORM except middleware, which is named only in the client's list `middleware`. The client needs most extensions in its own list, too. `extension postgis {}` in a Prisma schema declares an extension of PostgreSQL. *Explained in:* [Glossary](../../glossary.md#extension), [Extensions](../extensions.md#you-add-an-extension-in-the-config-and-in-the-client)
[^POS-96546]: **POS-96546.** A prefix that belongs neither to the family, the target nor an extension of the config must be an error. *Scope:* Every type and tag in a Prisma schema. A prefix can also be a namespace of the schema itself, as in `auth.Role`.
[^POS-42494]: **POS-42494.** The author must declare in the contract each PostgreSQL extension that the database must have, such as `extension postgis {}`. *Scope:* PostgreSQL. A Prisma extension that brings types for it is added to the config, and doesn't declare it. *Explained in:* [Glossary](../../glossary.md#extension), [Extensions](../extensions.md#contractjson-lists-an-extensions-types-and-indexes-as-data)

**If you add something to the language,** you have these names to choose from. (The *[family](../../glossary.md#family)* is what databases of one kind have in common, such as SQL.)

| What is added | Who may add it | Its name |
| --- | --- | --- |
| Types, and tags of literals | the family, the target and extensions | An extension puts its own name in front, so those of two extensions can't collide.[^POS-98244] Family and target needn't, but can, as PostgreSQL does in `pg.enum(…)`.[^POS-98244] |
| Attributes for fields | only the family[^POS-64273] | no prefix |
| Attributes for models | the family and the target[^POS-64273] | no prefix |
| Blocks, with the attributes that belong to them | the family, the target and extensions | The keyword has no prefix, such as `policy_select`. If two extensions claim the same one, Prisma ORM reports an error that names both.[^POS-22662] |

[^POS-64273]: **POS-64273.** Attributes for fields may come only from the family, and attributes for models only from the family and the target. *Scope:* Attributes of fields and of models in a Prisma schema. The attributes of a block come from whoever adds the block, also from an extension. *Explained in:* [Extensions](../extensions.md#an-extension-adds-types-and-functions-and-never-replaces-existing-ones), [Writing an extension](../extensions/writing-an-extension.md#an-extension-can-add-new-kinds-of-database-objects-to-the-contract)
[^POS-22662]: **POS-22662.** The keyword of a block has no prefix, and Prisma ORM must report an error that names both extensions if two claim the same one. *Scope:* Every block that an extension adds.

## The editor reports the same mistakes as `contract emit`

`contract emit` and the editor use the same description of each attribute and its arguments.[^POS-71398] The editor gets its completions and errors from the language server, a program that reads this description.[^POS-71398] So the two can't disagree on what a Prisma schema may contain, also if an extension has added to it ([ADR 249](../../../architecture%20docs/adrs/ADR%20249%20-%20Central%20attribute-spec%20registry.md)).[^POS-71398] The language server also reads the files that aren't open, because a change in one can cause a mistake in another.[^POS-58012]

[^POS-71398]: **POS-71398.** `contract emit` and the language server must use the same description of each attribute, so that they never disagree on what a Prisma schema may contain. *Scope:* Every attribute, also one that an extension or a target adds.
[^POS-58012]: **POS-58012.** The language server must also read the files of the Prisma schema that aren't open. *Scope:* Every Prisma schema in several files.

Each mistake is reported at its place in the text, while you are still writing, and long before a query or a migration reaches a database.[^POS-35112]

[^POS-35112]: **POS-35112.** An error of `contract emit` or of the editor must name the place in the source. *Scope:* Every mistake whose place is known: the line in the Prisma schema, or the call in TypeScript. *Explained in:* [Emitting the contract](emitting.md#contract-emit-validates-the-contract-without-a-database), [The fields of an error](../errors/fields.md#only-code-and-message-are-always-there)

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 104: PSL extension namespacing & syntax](../../../architecture%20docs/adrs/ADR%20104%20-%20PSL%20extension%20namespacing%20%26%20syntax.md)
- [ADR 126: PSL top-level block SPI](../../../architecture%20docs/adrs/ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)
- [ADR 129: Tagged literals write values of data types](../../../architecture%20docs/adrs/ADR%20129%20-%20Template-Tagged%20Literals%20for%20Extensions.md)
- [ADR 231: Declarative attribute specifications: composable argument combinators with typed inference](../../../architecture%20docs/adrs/ADR%20231%20-%20Declarative%20attribute%20specifications.md)
- [ADR 236: Target-contributed model attributes](../../../architecture%20docs/adrs/ADR%20236%20-%20Target-contributed%20model%20attributes.md)
- [ADR 249: Central attribute-spec registry](../../../architecture%20docs/adrs/ADR%20249%20-%20Central%20attribute-spec%20registry.md)
- [ADR 253: PSL red-root source ownership](../../../architecture%20docs/adrs/ADR%20253%20-%20PSL%20red-root%20source%20ownership.md)
- [ADR 262: Block specs bind top-level block values](../../../architecture%20docs/adrs/ADR%20262%20-%20Block%20specs%20bind%20top-level%20block%20values.md)
- [ADR 268: Raw SQL is a value of the data type `sql/expression`](../../../architecture%20docs/adrs/ADR%20268%20-%20Raw%20SQL%20is%20a%20value%20of%20the%20data%20type%20sql-expression.md)
- [ADR 269: PSL mixins](../../../architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md)
- [ADR 346: A PSL contract is every file its config's glob matches that opts in](../../../architecture%20docs/adrs/ADR%20346%20-%20A%20PSL%20contract%20is%20every%20file%20its%20config%27s%20glob%20matches%20that%20opts%20in.md)

**Pages of other subjects that concern this one**

- [ADR 161: Explicit foreign key constraint and index configuration](../../../architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md) (Data contract): A foreign key and the index that backs it are two entities in the contract. If one is absent, it simply isn't there, and no flag says so. The foreign key names the index, primary key or unique constraint that serves it. A relation gets an index of its own unless it says `index: false`, and an index that duplicates another is left out. `constraint: false` stores no foreign key.
- [ADR 170: Pack-provided type constructors and field presets](../../../architecture%20docs/adrs/ADR%20170%20-%20Pack-provided%20type%20constructors%20and%20field%20presets.md) (Types and values): Families, targets and extensions contribute the type constructors with which a schema names a column's type. The framework defines only their shape and how they combine. Two contributors with the same name are an error, and no one overrides another. Only a family or target may use a name without a namespace; an extension writes `pgvector.Vector(1536)`. Field presets no longer exist: see ADR 275.
- [ADR 241: Scalar types use the authoring type-constructor channel](../../../architecture%20docs/adrs/ADR%20241%20-%20Scalar%20types%20use%20the%20authoring%20type-constructor%20channel.md) (Types and values): All types of columns are contributed in one way, as type constructors. A plain name such as `Text` means `Text()`. Each target contributes its own types, so the SQL family knows none of PostgreSQL's, and the same constructors serve the Prisma schema language and `type.*` in TypeScript. There is no `@db.X(args)`: write `X(args)` as the type of the field, such as `Varchar(191)`.
- [ADR 275: Client generators are field attributes, and a type alias is expanded into each column](../../../architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md) (Types and values): `@default` is only what the database writes. The client's values are written `@onCreate(uuid())` or `@onUpdate(now())`, and the column's codec picks the generator. A type alias may carry these attributes, but not `@id` or `@unique`. The contract stores only the columns, not the alias. Field presets and `@updatedAt` are refused: write `@onCreate(now()) @onUpdate(now())` or `temporal.UpdatedAt`.
- [ADR 312: A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants](../../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md) (Data contract): The application declares each PostgreSQL extension that it needs in its contract, such as `extension vector {}`, in the schema that it chooses. Prisma creates and verifies it, and records no version. A Prisma extension that declares one is refused. `db sign` refuses an extension's contract space if a migration that the space requires hasn't run. `contract emit` writes the files of these spaces.

**Other pages**

- [Editor tooling brief: tagged literals](../../../reference/psl-editor-tooling-tagged-literals.md): What the parser, the language server and the formatter for the Prisma schema language do with tagged literals, such as raw SQL after the tag `sql`: which tags there are and where they are taken, which errors are reported, what is completed and coloured, where the tests are.

<!-- recall:end -->
