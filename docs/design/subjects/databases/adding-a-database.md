---
type: Subject Page
title: "Adding a database"
description: "How you add support for a SQL database to Prisma ORM: for each part of a target, the interface that you implement, where it goes, and which test shows that it is right. Also how a target extends another one, which packages you publish, and what no document answers. For example: a driver is created without the address of a database, and gets it later. What the parts are for is explained on Databases, and what a database with another query language needs is on \"Adding a family of databases\"."
x-presents: [POS-22437]
x-belongs-to: /design/subjects/databases.md
---

# Adding a database

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

You add support for a SQL database to Prisma ORM by writing a *target*, which has a target descriptor, an adapter and a driver, and a *facade*, the package from which applications import Prisma ORM.[^POS-57191][^POS-46241] They implement the same interfaces as the targets that Prisma maintains, so you change nothing in the framework, and don't need us.[^POS-75993][^POS-80792] The ORM client, the query builder and the commands then work with your database. What each part is for is explained on [Databases](../databases.md).

[^POS-57191]: **POS-57191.** A database target must consist of a target descriptor, an adapter and a driver, kept separate so that one can be exchanged. *Scope:* Every target. An application that reaches PostgreSQL over HTTP, for example, uses another driver with the same target descriptor and adapter. *Explained in:* [Glossary](../../glossary.md#target-descriptor), [Databases](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver)
[^POS-46241]: **POS-46241.** The facade of a database must put its target descriptor, adapter and driver together, so that an application imports a single package. *Scope:* Every database, for example `@prisma/orm-mysql`. *Explained in:* [Glossary](../../glossary.md#facade), [Databases](../databases.md#you-usually-import-one-package-such-as-prismaorm-mysql), [Packages and layering](../packages-and-layering.md#internal-packages-are-published-together-in-a-few-larger-ones), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#prisma-orms-npm-packages)
[^POS-75993]: **POS-75993.** It must be possible to add a database without changing the framework. *Scope:* Every database. If it has the data model and query language of a family, the family stays as it is, too, and only a target is added. Otherwise it also needs a family. *Explained in:* [Principles](../../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases: Databases](../databases.md#databases), [Databases: Another database needs a new target, and sometimes a new family](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Adding a family of databases](adding-a-family.md#adding-a-family-of-databases), [Packages and layering: Packages and layering](../packages-and-layering.md#packages-and-layering), [Packages and layering: New code goes into the core only if it can't be built outside](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside)
[^POS-80792]: **POS-80792.** A target that somebody else writes must implement the same interfaces as those that Prisma maintains, and stand in packages of its own. *Scope:* Every target, so that anyone can add one. *Explained in:* [Databases](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Writing an extension](../extensions/writing-an-extension.md#writing-an-extension)

For each part, this page names the interface that you implement, the place where it goes, and the test that shows whether it is right. For some parts, no document names a test, and [the end of the page](#open-questions-the-smallest-first-target-the-tests-and-converting-errors) lists them. The [reference for authors](../../../../skills/prisma-8/references/build-a-target-package.md) has the code for the facade. A database with another data model or query language also needs a *family* ([Adding a family of databases](adding-a-family.md)).

## Your target extends a similar one, or brings every part itself

Whether you extend another target or write a full one depends on how much your database resembles one that already has a target:

- **Your target extends an existing one,** if your database resembles one of its family. You use the other target's code and never copy it, and replace only what differs.[^POS-64716] MariaDB's target does this with MySQL's. The [next section](#a-target-that-extends-another-replaces-only-what-differs) is about this way.
- **You write a full target,** if your database is another SQL database.[^POS-40031]

[^POS-64716]: **POS-64716.** A target may use another target of its family, and then must not copy its code, but replace only what differs. *Scope:* Every target, such as that of MariaDB, which uses MySQL's. A correction of the one then reaches the other. *Explained in:* [Databases: The SQL databases share one family, and MongoDB has its own](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Databases: Another database needs a new target, and sometimes a new family](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [MySQL and MariaDB](mysql-and-mariadb.md#mysql-and-mariadb)
[^POS-40031]: **POS-40031.** A full target must provide types and codecs, the capabilities of each version, the operations and the planner for migrations, an adapter, a driver, the errors of the database in the common form, tests of the exact statements and of the form of the `EXPLAIN`, and a facade. *Scope:* Every SQL database that doesn't build on another target. The driver may also pass on an `EXPLAIN`.

These are the parts of a full target:[^POS-40031]

| What you bring | What it implements | Where it goes | How you know that it is right |
| --- | --- | --- | --- |
| Types and their *codecs*, and what aggregates return | A codec and a data type for each | Target descriptor | [Adding a type](../types-and-values/adding-a-type.md) says what they have to do |
| The capabilities of each version | A table of versions | The target's package, apart from the descriptor | A test fixes the content of each list |
| What the database lacks for a contract | `databaseCapabilitiesNotProvided` | Target descriptor, and the runner | `db sign` refuses such a database |
| Reading and writing a contract | `ContractSerializer` | `contractSerializer` on the target descriptor | Nothing is lost when a contract is written and read back, and `assertContractHashes` gets the saved hashes |
| Planning and running migrations | `MigrationPlanner`, `MigrationRunner` | `migrations` on the target descriptor | Tests with sequences of operations, and what is true before and after |
| Reading the operations of a saved migration | `SqlOperationsReader` | `readOperations` on the target descriptor | `probeUnknownKeys` shows that every unknown key is refused |
| Checking a schema | `SchemaVerifier` | `schemaVerifier` on the target descriptor | |
| The tables that Prisma ORM keeps for itself | A contract with migrations | `contractSpace` on the target descriptor | A test finds only additions within a major version |
| Writing statements for queries | `Adapter` | Adapter, `/runtime` | Tests compare the exact text |
| Reading a database, and its contract signature | `SqlControlAdapter` | Adapter, `/control` | |
| Connections and transactions | `SqlDriver` | Driver | |
| What an application imports | `defineConfig`, `InitContribution` | Facade | A new application works with it |

Where the last column is empty, no document names a test. `ContractSerializer`, `MigrationPlanner`, `MigrationRunner` and `SchemaVerifier` come from `@prisma/orm-framework/components/control`, and `SqlOperationsReader` from `@prisma/orm-family-sql/family/control`. The order of the next sections is a proposal: it follows from which part needs which. A smaller first step is described [at the end of the page](#open-questions-the-smallest-first-target-the-tests-and-converting-errors).

## A target that extends another replaces only what differs

Your target takes over whatever you don't replace from the one that it extends. You replace its ID in any case, because each contract and each migration names it. This is how MariaDB's target extends MySQL's ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md)):

| Part | What MariaDB takes over | What it replaces |
| --- | --- | --- |
| Target descriptor | Planner, runner, schema check, contract serializer, types and session settings | The ID and the name |
| Table of capabilities | Nothing | The whole table, because the database lacks some of MySQL's |
| Adapter for queries | How statements are written | Four methods, in a subclass |
| Adapter for the commands | How a schema is read | The function that reads the database's catalog |
| Driver | Everything else | The ID, and the number of one error |
| Base class for migrations | Everything else | The ID |
| Facade | The functions that make `defineConfig`, the client and the contract builder | The parts that they put together |

**You replace the table of capabilities together with the two checks that use it:** the function `databaseCapabilitiesNotProvided` on the target descriptor, and the check in the runner. The two checks have to agree, or `db sign` refuses a contract that the runner accepts ([ADR 335](../../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)). If you forget all of this, your database counts as having what the other one has, such as `RETURNING`. No document says how a runner that you take over gets your table.

**MySQL's packages export what you need to extend each part, and for PostgreSQL's target, the documents describe only how to extend the target descriptor.** MySQL's have functions that make each descriptor from the values that differ, and a class whose open methods a subclass may override. With PostgreSQL's, you copy the properties of its target descriptor into yours, and replace single ones, such as `contractSerializer` with a subclass of PostgreSQL's. For its adapter and its driver, no document says how another target can extend them.

**Your target also gets every later change to what it takes over.** That is a gain if the change is a correction, and otherwise the price of this way. The text of its statements may change in any release, so your tests of the exact text can fail after an update. If it changes a method that you override, somebody has to check that yours is still right. And your target also gets what your database doesn't have, until you replace it.

**If your target writes the same `storage` into a contract as another one, your database has to run the migrations that the other target plans, and the other way round.** This concerns you if you take over the other target's types and its serializer, as MariaDB's target does: a contract for MariaDB names MySQL's types. A project can then move between the two and keep its migrations, and `db migrate` applies them. With MariaDB, this works because it also uses MySQL's planner. If your database can't run the other one's migrations, your target must not write the same `storage` ([ADR 332](../../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)).

## You publish target and facade as one npm package or two

You can put the target descriptor, the adapter and the driver into one package, the *[target package](../../glossary.md#target-package)*, and the facade into another, or all of them into a single one. Prisma does the first, for example with `@prisma/orm-target-mariadb` and `@prisma/orm-mariadb`. An application can then also connect the parts itself, for example with a driver of its own. The reference for authors describes a single package, and names the other way.

**Each part has two descriptors, in entry points of their own:** `/control` for the commands, and `/runtime` for queries, as in `@prisma/orm-target-postgres/driver/runtime`.[^POS-35739] So an application that only runs queries doesn't load the code for migrations. A *[descriptor](../../glossary.md#descriptor)* is an immutable object that says what the part contributes, and to which family and target it belongs.[^POS-13269] Its function `create()` makes the *instance*, which has everything that changes, such as an open connection.[^POS-13269] These are the types of the descriptors:

[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Scope:* Target descriptors, adapters and drivers. *Explained in:* [Glossary](../../glossary.md#plane), [Writing a command](../command-line/writing-a-command.md#a-command-contains-no-code-for-a-particular-database), [Packages and layering](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code), [Where the code of Prisma ORM is](../packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)
[^POS-13269]: **POS-13269.** The descriptor of a part must be an immutable object that says what the part contributes and to which family and target it belongs, and everything that changes must be in the instance. *Scope:* Target descriptors, adapters and drivers. The function `create()` makes the instance. *Explained in:* [Glossary](../../glossary.md#descriptor)

| Part | `/control` | `/runtime` |
| --- | --- | --- |
| Target descriptor | `SqlControlTargetDescriptor`, from `@prisma/orm-family-sql/family/control` | `SqlRuntimeTargetDescriptor`, from `@prisma/orm-family-sql/runtime` |
| Adapter | `SqlControlAdapterDescriptor`, from `@prisma/orm-family-sql/family/control` | `SqlRuntimeAdapterDescriptor`, from `@prisma/orm-family-sql/runtime` |
| Driver | `ControlDriverDescriptor`, from `@prisma/orm-framework/components/control` | `RuntimeDriverDescriptor`, from `@prisma/orm-framework/components/execution` |

Every part has to follow three rules:

- **Importing a part neither connects to a database nor changes anything,** so that a tool can read the config of an application.[^POS-47571] There is one exception: `/control` sets what stands in for `Temporal`, JavaScript's interface for dates and times, where the platform lacks it.[^POS-47571]
- **The ID of your target is a literal type.** Then combining your adapter with another database's driver is a type error.[^POS-88731]
- **Other packages know an instance only by its interface.** You don't export the class behind it, unless another package has to extend it.[^POS-23428]

[^POS-47571]: **POS-47571.** Importing a part of a target must neither connect to a database nor change anything. *Scope:* Every descriptor, so that a tool can read the config of an application. The one exception is the entry point for the commands, `/control`, which sets the fallback for `Temporal`.
[^POS-88731]: **POS-88731.** Parts of different databases must not be combinable: this must be a type error. *Scope:* Target descriptors, adapters and drivers, whose descriptors name their target by an ID with a literal type. *Explained in:* [Databases](../databases.md#you-usually-import-one-package-such-as-prismaorm-mysql)
[^POS-23428]: **POS-23428.** An instance must be known only by its interface, and the class behind it must not be exported. *Scope:* Every part of a target. A class that another package has to extend is exported for that alone, and never to depend on it as a type.

**Every Prisma package that your code uses is a peer dependency of yours,** and never an ordinary one: `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-toolchain` for `/init`, and the package of the target that yours extends, if there is one. You list each a second time as a development dependency, for your own build and tests. With an ordinary dependency, an application can get a second copy of the framework, which doesn't accept values that the first one has made ([ADR 329](../../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)). Import nothing from a package whose name begins with `@internal/`.

## The target descriptor describes your database to Prisma ORM

**The target descriptor tells the commands about your database:** its types, its kinds of objects and how its schema is changed. Whatever they need from the target is a property of it, as the table of the parts shows, and you register it nowhere else.[^POS-72172] Only what reads a database and its signature is in the adapter for the commands.[^POS-72172] If Prisma ORM needs something new one day, the descriptor gets one more property, and you don't have to change what you have.[^POS-67250]

[^POS-72172]: **POS-72172.** What the commands need from a target must implement an interface, as a property of the target descriptor or in the adapter for the commands, and nothing may have to be registered elsewhere. *Scope:* Every target. The framework defines the interfaces for migrations, for reading and writing contracts and for checking a schema, and these are properties of the target descriptor. The family defines the interface for reading the structure of a database and for its contract signature, and the adapter for the commands implements it.
[^POS-67250]: **POS-67250.** If something new is needed from targets, the target descriptor must get one more property, and the targets that exist must not have to change. *Scope:* Every extension of what commands need from a target.

- *The planner* works out the operations of a migration, and *the runner* runs and checks them. [Planning a migration](../migrations/planning.md) and [Running a migration](../migrations/running.md) say what they have to do. `db verify` checks the result with your own `schemaVerifier`, so a mistake there can hide one in the planner.
- *`readOperations`* reads the operations of a saved migration, and must refuse a key that it doesn't know. For this, you supply a schema for the fields that only your target's operations have. You test it with `probeUnknownKeys`, from `@prisma/orm-family-sql/family/control`. This adds an unknown key at every place of a saved operation, and expects a refusal, except at the places that are open for any key ([ADR 331](../../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md)).
- *The contract serializer* has to give the same contract the same hashes within a major version. You save a few contracts, write down their hashes, and check them in your tests with `assertContractHashes`, from `@prisma/orm-framework/contract/hashing` ([ADR 332](../../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). Together, these contracts should use everything that is left out of a contract because it is a default, and each list that is sorted ([The contents of `contract.json`](../data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes)).

**Your target knows from the version of the server which required capabilities the database lacks.** You write which *[capabilities](capabilities.md)* each version has into a table, as in PostgreSQL's `postgresCapabilitiesByVersion`, because the descriptor object has no field for them.[^POS-74677] Your function `databaseCapabilitiesNotProvided` compares a contract with this table. `db sign` and `db verify` call it, and your runner has to make the same check before it changes anything. The interface has this function as an optional one. But the commands must refuse a server that lacks a required capability, so your target needs it.[^POS-88275] A database that is older than the first version in the table is always refused ([ADR 335](../../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

[^POS-74677]: **POS-74677.** The target must declare which capabilities a database has, and its driver which ones a connection has. *Scope:* Every capability. The target's part is a table of versions beside its descriptor object, which itself has no field for capabilities. *Explained in:* [Glossary](../../glossary.md#adapter), [Principles](../../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Databases: The target descriptor supplies a database's types, migration operations and capabilities](../databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities), [Databases: The contract lists the capabilities that your application requires](../databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](capabilities.md#the-target-declares-the-databases-capabilities-and-the-driver-the-connections)
[^POS-88275]: **POS-88275.** A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema. *Scope:* `db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473). *Explained in:* [Data contract](../data-contract.md#the-signature-says-which-contract-a-database-was-checked-against), [Databases](../databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Capabilities](capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)

**The target descriptor also has these properties:**

- `defaultNamespaceId` is the namespace of a model whose author names none, such as `public` on PostgreSQL ([ADR 223](../../../architecture%20docs/adrs/ADR%20223%20-%20Target-owned%20default%20namespace.md)).
- `sessionSettings` are the settings that a connection needs. PostgreSQL's codecs for dates read the ISO form, for example, so its target asks for `DateStyle=ISO`.[^POS-17322] Ask only for settings that a driver can make at the start of a connection on every server, also through a pooler.[^POS-56199] A codec never changes a setting. If it can't read a value because of one, it refuses the value and names the setting.[^POS-32814]
- `contractSpace` has the contract and the migrations of the tables that Prisma ORM keeps for itself, such as the one for the contract signature. Within a major version, these migrations only add ([ADR 339](../../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md)).
- `indexTypes` has the kinds of indexes that only your database has, each with a name and a check of its options. You make it with `defineIndexTypes`, from `@prisma/orm-family-sql/contract/index-types` ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).

[^POS-17322]: **POS-17322.** The target descriptor must say which settings a session needs, and the driver must apply them on every connection. *Scope:* Every target, also on the connections of a pool that the application has supplied.
[^POS-56199]: **POS-56199.** A target descriptor may ask only for settings that a driver can make at the start of a connection on every server, also through a pooler. *Scope:* Every target.
[^POS-32814]: **POS-32814.** A codec must never change a setting of the session, and if it can't read a value because of one, it must refuse the value and name the setting. *Scope:* Every codec. *Explained in:* [Adding a type](../types-and-values/adding-a-type.md#a-codec-works-with-every-driver-and-writes-no-sql)

**Other kinds of objects that only your database has,** such as PostgreSQL's policies, are added through interfaces that every target and extension can use. [Row-level security on PostgreSQL](row-level-security.md) shows how.

## The adapter always writes the same statement for the same plan

The adapter for queries implements `Adapter`, from `@prisma/orm-family-sql/relational-core/ast`, and writes each plan as one statement, which depends only on the plan, the contract and the version of the adapter. Tests have to be able to compare the text, and equal queries to be recognized by a hash. So this is what it has to do ([ADR 016](../../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)):

- **It quotes names by fixed rules, forms aliases in the same way every time, and writes columns, conditions and joins in a fixed order.**[^POS-98066][^POS-92990] Nothing that changes by itself, such as a time or a random ID, gets into the text.[^POS-61670]
- **Only the plan, the contract and the version of the adapter have an influence on the text.**[^POS-33500] The values of a query have none: the adapter goes by their types ([ADR 155](../../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)).[^POS-15498] The adapter has an ID for its version, but no code may decide anything by it.[^POS-89787]
- **It doesn't use the capabilities in the contract to choose between two ways to run a query,** because this choice was made when the plan was built.[^POS-11371] It may read them to refuse a plan that the contract doesn't allow.[^POS-11371] It adds nothing to the contract.[^POS-50099]
- **It refuses a plan that it can't write as a statement, with an error that says so.**[^POS-99760] It may choose another form only if this is still one statement with the same meaning.[^POS-83517]
- **It decides by itself where a statement needs a cast.** PostgreSQL can't always tell the type of a parameter, so its adapter writes `$1::vector`, for example. The author of a type has nothing to set for this ([ADR 205](../../../architecture%20docs/adrs/ADR%20205%20-%20SQL%20cast%20emission%20is%20adapter%20policy.md)).[^POS-26275]
- **It brings the database's answer to `EXPLAIN` into a common form.**[^POS-99632] A driver may offer `EXPLAIN` for this.[^POS-40031]

[^POS-98066]: **POS-98066.** The adapter must quote the names of tables and columns by fixed rules, so that a name can't be taken for SQL. *Scope:* Every adapter for a SQL database. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement)
[^POS-92990]: **POS-92990.** The adapter must form aliases in the same way every time, and write columns, conditions and joins in a fixed order. *Scope:* Every adapter for a SQL database.
[^POS-61670]: **POS-61670.** The adapter must put nothing into a statement that changes by itself, such as the time or a random name. *Scope:* Every adapter, so that tests can compare the exact text and equal queries can be recognized by a hash. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement)
[^POS-33500]: **POS-33500.** With the same contract and the same version of the adapter, the same query must always give the same statement. *Scope:* Every query on every database, also from a way to write queries that a package adds. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Plans, and new ways to write a query](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-15498]: **POS-15498.** The adapter must decide from the types of the values in a query what to write, and never from the values themselves. *Scope:* Every adapter for a SQL database. *Explained in:* [Types and values](../types-and-values.md#the-codec-converts-values-to-the-databases-form-and-back)
[^POS-89787]: **POS-89787.** No code may decide anything by the ID that an adapter has for its own version. *Scope:* Every adapter. The ID helps with diagnosis.
[^POS-11371]: **POS-11371.** An adapter may read the capabilities in the contract only to refuse a plan that the contract doesn't allow, and must not choose by them. *Scope:* Every adapter. What a query needs was chosen when the plan was built. PostgreSQL's adapter refuses row locks in this way.
[^POS-50099]: **POS-50099.** An adapter must add nothing to the contract and change nothing in it. *Scope:* Every adapter.
[^POS-99760]: **POS-99760.** If an adapter can't write something, it must report an error that says so. *Scope:* Every adapter. It may choose another form by itself only if this is still one statement with the same meaning.
[^POS-83517]: **POS-83517.** The adapter must neither change what the statement in a plan does nor make several statements of it. *Scope:* Every plan on every database. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand)
[^POS-26275]: **POS-26275.** The adapter must decide by itself where a statement needs a cast, and the author of a type must have nothing to set for this. *Scope:* PostgreSQL. Its adapter casts a parameter unless its type is one that PostgreSQL recognizes reliably, and casts a list. The exception is a value for a raw column, also a list, which never gets a cast, because a cast could cut it. *Explained in:* [Adding a type](../types-and-values/adding-a-type.md#a-codec-works-with-every-driver-and-writes-no-sql)
[^POS-99632]: **POS-99632.** The adapter must bring the answer of its database to `EXPLAIN` into the form that is common to all databases. *Scope:* Every target.

Every adapter must have *golden tests*, which compare the text of its statements exactly for a set of typical queries.[^POS-43751] They cover what is selected, conditions, joins, grouping, order, limits, `NULL`, and what the ORM client usually asks for. Where a plan depends on a capability, there is a test for the plan with it and one for the plan without it.[^POS-43751] The form of the `EXPLAIN` is tested, too.[^POS-40031] If your adapter changes what a query does or returns, this is a breaking change. The text alone may change in any release.[^POS-97380]

[^POS-43751]: **POS-43751.** Tests must compare the exact text that an adapter writes for a set of typical queries, with and without a capability where one matters. *Scope:* Every adapter. On MongoDB, the tests compare the command.
[^POS-97380]: **POS-97380.** A change in what a query does or returns is a breaking change, while the text of its statement alone may change in any release. *Scope:* Every adapter for a SQL database.

**The adapter for the commands** implements `SqlControlAdapter`, from `@prisma/orm-family-sql/family/control-adapter`. It reads the structure of a database, and reads and writes the *contract signature*, the record of the contract with which the database was last signed.[^POS-72172]

## Your target lists only the capabilities that its database has

If your database lacks a feature, you leave the key of its capability out of your table, and signing the database with a contract that requires it is refused.[^POS-74677][^POS-88275] Prisma ORM itself goes by the contract, and not by your table: it uses a feature only if the contract lists its capability. With `RETURNING`, for example, this happens:

1. `db.returning` isn't in your table, and so not in the lists that your facade exports.
2. A contract for your database doesn't list it, or signing the database is refused.
3. The ORM client makes a second plan, which reads the new record by its key. If the database generates the key, your driver has to report it, as `insertId` in the result of the `INSERT`. It can do so only for an `INSERT` of one row. So a call that stores several rows, and would need the generated key of each, is refused before it runs. If the driver reports no key for one row, the call fails, and its transaction is rolled back ([ADR 164](../../../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)). For this, the driver has to be able to keep a transaction open. An application with such writes needs a driver that can ([Databases](../databases.md#the-driver-manages-connections-and-transactions)), and no document says what happens to them otherwise.
4. The query builder has no method `returning()`. If somebody puts a plan together by hand that asks for the rows, your adapter refuses it.

[Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses) explains what happens for other features, and which calls are refused.

## The driver connects, and applies the session settings to every connection

The driver implements `SqlDriver`, from `@prisma/orm-family-sql/relational-core/ast`, and uses a library for the database. It has to do this ([ADR 159](../../../architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)):

- **The driver for queries is created without a URL, and without reading the environment.**[^POS-22437] Its function `connect` then gets a URL, or a pool or client that the application already has, whatever you accept.[^POS-22437] If it is used before, it reports this at once.[^POS-43646] So an application can put its parts together and build queries where no database is within reach. The driver for the commands is different: its `create()` takes the URL and connects.[^POS-22437]
- **It applies the `sessionSettings` of the target on every connection,** also on those of a pool that the application has supplied.[^POS-17322]
- **It declares the capabilities of its connection.** If it can't keep a transaction open, it doesn't declare `conn.interactiveTransactions`.[^POS-78094]
- **It ends a query if the application leaves the loop over the rows early,** and gives back the connection if it had taken one for this query.[^POS-89659] An `INSERT`, `UPDATE` or `DELETE` still runs to its end.[^POS-89659] Ending a query twice must do no harm.[^POS-37867]
- **If a request exceeds a limit on the way to the database, it divides or compresses the request, or reports an error in Prisma ORM's form.** An HTTP proxy, for example, may let through only requests up to a certain size.[^POS-16326]
- **It doesn't send a statement again after its connection has failed** ([Runtime and middleware](../runtime-and-middleware.md)).

[^POS-22437]: **POS-22437.** The driver for queries must be created without a URL and without reading the environment, and get the database later through `connect`. *Scope:* Every driver in an application. `connect` takes a URL, or a pool or client that the application already has, whatever this driver accepts. The driver for the commands connects in its `create()`.
[^POS-43646]: **POS-43646.** A driver for queries that is used before `connect` must report this at once. *Scope:* Every driver in an application.
[^POS-78094]: **POS-78094.** A driver that can't keep a transaction open must not declare `conn.interactiveTransactions`. *Scope:* Every driver.
[^POS-89659]: **POS-89659.** If an application leaves the loop over the rows of a result early, the driver must end the query, and give back the connection if it had taken one for it. *Scope:* Every driver, if the application leaves the loop, also by an error, or calls `return()`. An `INSERT`, `UPDATE` or `DELETE`, and a write on MongoDB, still runs to its end. A `SELECT` that writes through a function doesn't: with `stream`, MySQL and MariaDB cancel it, and its writes are undone. If the application only stops asking for rows, nobody notices.
[^POS-37867]: **POS-37867.** Ending a query early must do no harm if it happens twice. *Scope:* Every driver.
[^POS-16326]: **POS-16326.** The driver must deal with the limits of the way to the database: it sends in portions or compresses, or reports an error that Prisma ORM's errors can express. *Scope:* Every driver, for example with the largest request that an HTTP proxy lets through.

**The library for the database is a peer dependency of your package,** so that the application sees and chooses the version.[^POS-56197] Support one major version of it at a time. A new one is a breaking release of your package.[^POS-22820] If an application exchanges objects of the library with Prisma ORM, re-export their classes without wrapping them.[^POS-67159] Don't export the types for its options, because they change with the installed version ([ADR 219](../../../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md)).[^POS-66459]

[^POS-56197]: **POS-56197.** The library for a database, such as `pg` or `mongodb`, must be a peer dependency, which the application lists itself. *Scope:* Every such library, so that the application sees and chooses the version. *Explained in:* [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies)
[^POS-22820]: **POS-22820.** Prisma ORM must support one major version of each database library at a time, and support for a new one is a breaking release. *Scope:* Every library that is a peer dependency.
[^POS-67159]: **POS-67159.** Prisma ORM must export the classes of a database library whose objects the application exchanges with it, as they are and without wrapping them. *Scope:* For example `ObjectId`. A few have no such export yet, such as `Pool` and `Client` of `pg`. *Explained in:* [Glossary](../../glossary.md#facade)
[^POS-66459]: **POS-66459.** Prisma ORM must not export the types for the options of a database library, and is meant to build no public type from them. *Scope:* Every library that is a peer dependency, because these types change with the installed version. The exceptions are `createPgPool` and `createPgClient` of PostgreSQL's driver.

**The errors of your database reach the application in the form that all SQL databases share.**[^POS-99698] A query that fails there throws a `SqlQueryError` or a `SqlConnectionError` ([Errors](../errors.md)).

[^POS-99698]: **POS-99698.** The errors of a SQL database must reach the application in a form that is common to all SQL databases. *Scope:* Every SQL database: a query that fails there throws a `SqlQueryError` or a `SqlConnectionError`. An application on MongoDB doesn't get these two. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Errors: Errors](../errors.md#errors), [Errors: An error that Prisma ORM finds itself has a code](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: `SqlQueryError` and `SqlConnectionError` have the same form for every SQL database](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database), [Writing an error or a warning](../errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)

## Applications usually import Prisma ORM from your facade

The *[facade](../../glossary.md#facade)* puts target descriptor, adapter and driver together, and has these entry points:[^POS-46241]

| Entry point | What it exports | Who needs it |
| --- | --- | --- |
| `/config` | `defineConfig`, and the lists of capabilities as `capabilityMixins` | every command |
| `/contract-types` | the types that a generated `contract.d.ts` imports | `contract emit` |
| `/migration` | the base class for migrations, and your operations | `migration plan` |
| `/runtime` | the function that creates the client | the application |
| `/init` | an `InitContribution` | `prisma orm init` |
| `/contract-builder` | the functions for a contract in TypeScript, and the lists of capabilities, such as `postgres18` and `postgresDriver` | contracts in TypeScript. No command requires this entry point, but all of Prisma's facades have it |
| `/control` | a client for the commands | scripts. Prisma's facades have it, too |

**For your database, generated files import only from your facade.** Your `defineConfig` names the two modules for this: `/contract-types` as `contract.typesModule`, and `/migration` as `migrations.module`. Your planner gets the second name, and must take every import of a `migration.ts` from there. Your target descriptor and your adapter also state which module has their types. If they are in a package of their own, an application on the facade doesn't list this package. So the facade gives the config copies of both descriptors, which name its own `/contract-types` instead. You make the copies with `restateTypeDeclarations`, from `@prisma/orm-framework/target-package-config/type-declarations` ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)).

**A Prisma schema gets the lists of capabilities from your `defineConfig`.** It passes them as `capabilityMixins` to the source of the contract, and only then can somebody write `+postgres18`, or the name of your list, in a schema. `/config` exports them, too, for a config that builds its source itself ([ADR 335](../../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

**With `/init`, `prisma orm init` can set up a project for your database.** The contribution has the starter contract, the form of the connection string, and the libraries to install, because the command itself knows nothing about a database ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)). People name your package in `--target`, and it needs the keyword `prisma-orm-extension` for this ([Publishing an extension](../extensions/publishing-an-extension.md)).

**You check the facade in a new application that depends on nothing from Prisma but the command line.** Pack the facade, and install it there. Run `prisma orm init --target <your package>`, which also installs the peer dependencies that you list, then `prisma contract emit` and `prisma migration plan`, and then type-check the application with `skipLibCheck` off. Each import in the generated files names your package, an extension's, or a relative path. This check never reaches a database. The documents name no further one, so you have to try `db migrate`, `db verify` and the queries of a client yourself.

## Interfaces for targets exist only where databases really differ

What only your database will ever need stays in your target.[^POS-70828] If a second target comes to need it, too, there will be an interface for it.[^POS-70828] If you propose to change an interface, these questions come first:

[^POS-70828]: **POS-70828.** Shared code may have an interface for targets only where databases really differ, and what only one database will ever need must stand only in its target. *Scope:* Every interface between shared code and targets. If a second target comes to need it, there is one. *Explained in:* [Principles](../../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases](../databases.md#the-framework-and-families-contain-nothing-particular-to-one-database)

- **Does the code that calls the method have to be shared?** If each caller could add a method, an adapter would become harder and harder to write.[^POS-78235] An interface that has grown too large is divided.[^POS-78235]
- **Can the shared code describe the difference itself?** Then a base class is enough, whose methods a target fills in.[^POS-90400]

[^POS-78235]: **POS-78235.** The interfaces that targets implement must be kept small, so a method may be added only if the code that calls it really has to be shared. *Scope:* Every interface for targets, above all that of the adapter. One that has grown too large is divided.
[^POS-90400]: **POS-90400.** If the shared code can describe itself what varies between databases, it must do so instead of calling an interface. *Scope:* For example with a base class whose methods a target fills in. *Explained in:* [Structures that recur in the code](../packages-and-layering/recurring-structures.md#the-framework-calls-families-and-targets-only-through-interfaces)

## Open questions: the smallest first target, the tests, and converting errors

- **The smallest target with which you can begin.** [ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md) has the only description of one. It is the level L0 of a *conformance kit*, a set of tests that Prisma means to publish. L0 has no migrations. It asks for a `SELECT` with filters, order, limit and simple joins, the conversion of the results, and errors in the common form. The kit itself isn't there.
- **Tests for the schema check, the adapter for the commands and the driver, and for the planner and the runner on a real database.** The documents name tests with saved operations for migrations, and otherwise only say what these parts have to achieve.
- **Which part converts the errors of the database into the common form.** One document names the adapter, and another gives the error numbers to the driver. For your users, only the result counts.
- **How a target extends PostgreSQL's adapter and driver, and how a runner that it takes over gets its table of capabilities,** as said above.
