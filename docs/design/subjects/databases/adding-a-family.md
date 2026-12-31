---
type: Subject Page
title: "Adding a family of databases"
description: "What you write if you add support for a database whose data model or query language no family of Prisma ORM has: what comes with the framework and what doesn't, which interfaces a family implements, how contracts are made and read, how your package is named, and what no document answers. For example: a family can't take over the ORM client of another one. The parts of a target are explained on \"Adding a database\"."
x-belongs-to: /design/subjects/databases.md
---

# Adding a family of databases

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

A *[family](../../glossary.md#family)* is what databases with the same data model and query language have in common, and you add one if your database fits neither the SQL family nor MongoDB's.[^POS-75993] The author of a target implements interfaces that the family has defined, such as the one by which the SQL family asks an adapter to write an `INSERT`. As the author of a family, you define these interfaces yourself, and only those between your family and the framework are given.

[^POS-75993]: **POS-75993.** It must be possible to add a database without changing the framework. *Scope:* Every database. If it has the data model and query language of a family, the family stays as it is, too, and only a target is added. Otherwise it also needs a family. *Explained in:* [Principles](../../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases: Databases](../databases.md#databases), [Databases: Another database needs a new target, and sometimes a new family](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Adding a database](adding-a-database.md#adding-a-database), [Packages and layering: Packages and layering](../packages-and-layering.md#packages-and-layering), [Packages and layering: New code goes into the core only if it can't be built outside](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside)

You also write the first target of your family. [Adding a database](adding-a-database.md) has the parts of a target, with the interfaces of the SQL family. MongoDB's family is the example on this page, because it is the one that was added beside SQL ([MongoDB](mongodb.md)).

## You write what depends on your data model or query language

The framework gives you the commands, the steps of the runtime, and whatever else is the same for every database. The table shows what is left for you:

| | What the framework has | What you write |
| --- | --- | --- |
| The contract | The part on models, fields and relations, which has the same form for every family[^POS-86568] | The part on storage. For MongoDB, this is collections with their indexes and validators |
| Reading the models | The parser for the Prisma Schema Language | A *contract provider* for each language in which models can be written, and the builder that makes the contract |
| `contract emit` | The steps, and the frame of `contract.d.ts` | The types for your storage and models in it |
| Migrations | The commands, the files of a migration, and what a planner and a runner have to do | The operations. For MongoDB, for example, creating a collection or an index |
| Running a query | The steps, and the calls of middleware | The runtime of your family, on top of these steps: how a plan becomes what your driver takes, such as a command on MongoDB, and how it is sent ([Extending the runtime](../runtime-and-middleware/extending.md)) |
| Writing a query | Nothing | The form of a plan, and at least one way to write queries. MongoDB has a query builder and an ORM client of its own |

[^POS-86568]: **POS-86568.** Only the part of a contract on storage may have another form for another family. *Scope:* Every contract. A tool can read the models of any contract without knowing the database. *Explained in:* [Data contract](../data-contract.md#the-contract-lists-your-models-separately-from-how-they-are-stored), [The contents of contract.json](../data-contract/contract-json.md#contractjson-has-separate-sections-for-models-storage-and-capabilities), [Databases](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [MongoDB](mongodb.md#mongodb)

**You can't take over the ORM client of another family.** The one for SQL databases is built on the SQL family, and a family must not use another one.[^POS-13727] If your users are to have an ORM client, you write it. Its calls are meant to be chained in the same way as those of the others, and code of your own turns them into plans ([ADR 175](../../../architecture%20docs/adrs/ADR%20175%20-%20Shared%20ORM%20Collection%20interface.md)).

[^POS-13727]: **POS-13727.** A family must not use another family. *Scope:* Every family. *Explained in:* [Databases](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own)

## Your family implements the interfaces that the framework defines

Your family implements two interfaces for the commands and one for `contract.d.ts`, and extends the framework's base class for the runtime:

| What you implement | Its name | From | MongoDB's |
| --- | --- | --- | --- |
| The family for the commands: a descriptor, and the instance that it creates | `ControlFamilyDescriptor`, `ControlFamilyInstance` | `@prisma/orm-framework/components/control` | `mongoFamilyDescriptor`, `MongoControlFamilyInstance` |
| Your part of `contract.d.ts` | `EmissionSpi` | `@prisma/orm-framework/components/emission` | `mongoEmission` |
| The runtime, which extends the framework's | `RuntimeCore` | `@prisma/orm-framework/components/runtime` | `MongoRuntime` |

**The instance for the commands must be able to read a contract, read the structure and the signature of a database, and verify and sign it.**[^POS-38941] The commands get it from your descriptor, which the config of an application names as `family`. Whatever makes sense only for some families is an interface of its own, such as `PslContractInferCapable` for `contract infer`, which MongoDB doesn't have.[^POS-22999] The commands ask whether such an interface is there, and never which family they have, so they need no change for yours.[^POS-22999] If it is missing, the error names what is missing, and not the family ([ADR 207](../../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).[^POS-22999]

[^POS-38941]: **POS-38941.** Every family must be able to read a contract, read the structure and the signature of a database, and verify and sign it. *Scope:* Every family.
[^POS-22999]: **POS-22999.** What makes sense only for some families must be an optional interface, and the commands must ask whether it is there, and never which family they have. *Scope:* Every command, for example `contract infer`. If the interface is missing, the error names what is missing, and not the family. *Explained in:* [Command line](../command-line.md#the-commands-contain-no-code-for-a-particular-database), [Writing a command](../command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database)

**For your targets, you derive the interfaces from the framework's,** `ControlTargetDescriptor` and `RuntimeTargetDescriptor`, and add what your family needs from them. The first comes from `@prisma/orm-framework/components/control`, and the second from `@prisma/orm-framework/components/execution`. You also define what the adapters and drivers of your family implement.[^POS-34415] MongoDB has `MongoControlTargetDescriptor` and `MongoControlAdapter`, for example. Your family imports nothing from a target, because the targets import from the family.[^POS-24250]

[^POS-34415]: **POS-34415.** A family must bring its own way to describe storage in a contract, its own form of plans, a way to write queries, operations for migrations, and the interfaces for its adapters and drivers. *Scope:* Every family. *Explained in:* [Where the code of Prisma ORM is](../packages-and-layering/where-the-code-stands.md#a-family-has-layers-for-contracts-plans-and-running-queries)
[^POS-24250]: **POS-24250.** Of the three levels of code, a family may use the framework, and a target the framework and its family, but never the other way round. *Scope:* The framework, the families and the targets. *Explained in:* [Databases](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own)

**Your family has its own types for plans, and only the form of the metadata is the same in every family.** The metadata says, for example, for which contract and which database a plan was built, so that middleware works with the plans of every family.[^POS-14724] A plan has it as `meta`, of the type `PlanMeta`, from `@prisma/orm-framework/contract/types`.

[^POS-14724]: **POS-14724.** The plans of every family must carry the same accompanying information, so that middleware works with them all. *Scope:* Every plan of every family.

## One builder makes the contract, whatever language the models are in

The *builder* makes the contract from the models, and is the only place that checks what a contract may contain.[^POS-72720] For each language in which somebody can write models for your database, such as the Prisma Schema Language or TypeScript, you write a *contract provider*. It only describes in plain data what has been written, and gives this description to the builder ([Emitting the contract](../data-contract/emitting.md)).[^POS-72720] If each provider checked this itself, one would soon refuse what another accepts, and the same models would get two different hashes ([ADR 306](../../../architecture%20docs/adrs/ADR%20306%20-%20One%20plain-data%20definition%20and%20one%20builder%20per%20family.md)).

[^POS-72720]: **POS-72720.** One builder for each family must check what a contract may contain, and a contract provider must only describe in plain data what the author has written. *Scope:* Every family and every source. The provider itself has only the rules about how something is written, and says where in the source a refused description stands. *Explained in:* [Emitting the contract](../data-contract/emitting.md#a-contract-provider-reads-your-models-for-contract-emit)

The framework has no interface for the builder. In MongoDB's family, it is the function `buildMongoContractFromDefinition`. It returns either the contract, or everything that it refuses, as data that names the place in the description. So each provider can report a mistake where it was made.

## Your family reads earlier contracts and migrations, and refuses unknown properties

**You read every stored contract through `convertContractDocument`,** from `@prisma/orm-framework/contract/format-version`. It checks the version of the format, and converts an earlier one to the newest. The contracts that your family writes get `NEWEST_CONTRACT_FORMAT_VERSION`. If you catch errors while you read a file, throw those again that `isFormatVersionError` recognizes, so that the user sees this refusal itself, and not another error around it. The framework checks nothing in this section for you ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).

**Your parser for contracts and your reader for the operations of a migration both refuse a property that they don't know.** Otherwise, a migration could run although your family has understood only a part of it. In a contract, any property is accepted only in the *open places*, whose content Prisma ORM carries for somebody else:

- `meta`, and `_generated`, the notice that `contract emit` adds
- the section of each extension under `extensions`
- the parameters of a generator, and the value of a literal default
- the `options` of an index, which belong to the kind of index
- on MongoDB, the documents that the database gets as they are, such as the validator of a collection

The list `requiredCapabilities` can name any capability. The operations of a migration have open places, too, such as the entries of `meta` that no reader acts on. The parameters of a type in a contract aren't open: the type has a schema of its own, which refuses what it doesn't know. If your family leaves another place open, you document this for its users ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).

**Your family decides which entries are left out of a contract, because they mean the same as no entry, and which lists are sorted.** Such entries are never written, so that the same meaning always gives the same text.[^POS-97509][^POS-65579] Every other entry stays as it was written, also an option of an index that only an extension understands.[^POS-25891] The hashes of a contract depend on these rules, so they don't change within a major version. In your tests, you check the saved hashes of a few contracts with `assertContractHashes`, from `@prisma/orm-framework/contract/hashing`. These contracts should use every entry that can be left out, and every sorted list ([ADR 332](../../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).

[^POS-97509]: **POS-97509.** Each family must have a list of entries that mean the same as no entry, and never write them, so that the same meaning gives the same text in `contract.json`. *Scope:* Every contract. For SQL, these are for example `"many": false` and `onDelete` with the value `noAction`, but not `"unique": false` of an index. The exception is what the family doesn't understand, such as an option of an index. *Explained in:* [The contents of contract.json: The contents of `contract.json`](../data-contract/contract-json.md#the-contents-of-contractjson), [The contents of contract.json: `contract.json` has a canonical form, so equal contracts have equal hashes](../data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes)
[^POS-65579]: **POS-65579.** The family must sort the lists whose order means nothing. *Scope:* Every contract, for example the indexes of a table. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes)
[^POS-25891]: **POS-25891.** What isn't on the family's list of entries to leave out must stay in the contract as the author has written it. *Scope:* Every entry, such as an option of an index, which only the target or extension understands that brought the kind of index. An option that is written out although it is the default gives another hash. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes)

## Each command gives the user only one report

The instance for the commands has *actions*, which do what a user has asked for and report on it, and *primitives*, which only return data.[^POS-40798] `verify` is an action, for example, and reports with a summary and the time that it took. `introspect` is a primitive, and returns the structure of a database. An action uses primitives, and never another action.[^POS-40798]

[^POS-40798]: **POS-40798.** In the interface of a family, an action must use primitives, and never another action. *Scope:* Actions stand for what a user wants, such as verifying a database, and report on it. Primitives only return data. *Explained in:* [Writing a command](../command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database)

If the runner called an action to check the schema after a migration, the user would get two reports for one command. The second report would also lack what only a command knows, such as the path of the contract. The runner has to check the schema after each run, so the check itself is a primitive, `verifyMongoSchema` in MongoDB's family. The action and the runner both use it, and each makes its own report ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md)).

## Your package needs the keyword `prisma-orm-extension` and peer dependencies

Every package for Prisma ORM that isn't from Prisma has to list the keyword `prisma-orm-extension` in its `package.json`, because tools find such packages by it. That `prisma orm init --target` refuses a package it doesn't know without the keyword concerns only the *facade*, the package that an application names there. For the name, `prisma-orm-<name>` is recommended, whatever the package adds, or `@scope/prisma-orm-<name>` if you have a scope on npm ([ADR 308](../../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).

Your package uses the packages of Prisma as peer dependencies, and never as ordinary ones. Otherwise, an application can get a second copy of the framework, which doesn't accept values that the first one has made ([Adding a database](adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two)).

## Open questions: the order of the work, tests, queries and packages

- **In which order you write a family.** "[5. Adapters & Targets](../../../architecture%20docs/subsystems/5.%20Adapters%20%26%20Targets.md)" has a checklist, "Adding a new non-SQL family", with five tasks: the storage in the contract, a way to write queries, a driver, the operations for migrations, and the metadata of plans. It gives no order. The only smaller first step is the level L0 in [ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md), which runs queries and has no migrations. It also covers databases without SQL. The tests for it, which Prisma means to publish, aren't there.
- **How you test it.** Only the test for hashes is described for families by other authors. For the methods of the instance, the plans, the builder and the runtime, the documents say what these have to do, and name no test.
- **How many ways to write a query you owe your users.** Your family must bring one.[^POS-34415] Prisma ORM must offer three on every database: the ORM client, the query builder, and a raw query.[^POS-52397] No document says whether this binds a family that isn't from Prisma.
- **How you divide the family and its first target into packages.** Prisma has one for each, such as `@prisma/orm-family-mongo` and `@prisma/orm-target-mongo`. No document says whether you have to do the same.

[^POS-52397]: **POS-52397.** Prisma ORM must offer three ways to write a query: the ORM client, the query builder and a raw query that the user writes out. *Scope:* Every database. On SQL databases, the raw query is SQL, and on MongoDB, it is a command of MongoDB. The team chooses for each query the one in which it is easiest to read and review. *Explained in:* [Queries: Queries](../queries.md#queries), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Queries on MongoDB: Queries on MongoDB](../queries/mongodb.md#queries-on-mongodb), [Queries on MongoDB: The query builder writes one command for MongoDB](../queries/mongodb.md#the-query-builder-writes-one-command-for-mongodb)
