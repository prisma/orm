---
type: Subject Page
title: "Databases"
description: "What Prisma needs from the code for one database: target, adapter, driver, how they are described and put together, and what the code for all databases may ask of them. For example: the adapter writes the SQL, and query code doesn't. How a database differs in one respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
x-belongs-to: /design/overview.md
---

# Databases

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The code for one database keeps everything that is specific to it out of the runtime, the core and the query lanes. That is what makes the core portable. This section explains the design, which stands in full in [Adapters & Targets](../../architecture%20docs/subsystems/5.%20Adapters%20%26%20Targets.md).

## The design

**The goals:** adding a new SQL dialect or a database of another kind is straightforward and doesn't touch the core. The core of the contract stays thin. And all plans stay alike, so that lanes are portable and verification works across them.

Each part has one responsibility:

| Part | Is responsible for | Leaves to others |
| --- | --- | --- |
| *Family*, such as SQL | What databases with a common query language and model share | Everything about a single dialect |
| *Target* | What the database is: its types and values, its kinds of entities, its migrations, and which capabilities each version provides | Rendering queries |
| *Adapter* | Turning a query into what the database understands, always in the same way. On SQL, parameters are passed safely, and names are quoted and escaped by fixed rules. It maps the database's errors to Prisma's, and brings what the database explains about a query into one form | Connections and transactions. It declares no capabilities |
| *Driver* | Connections, transactions and sending; whether several streams run at the same time; which capabilities the connection provides | Anything about the dialect |
| *Extension pack* | Codecs and operations | Capabilities, of which it declares none |
| *Lane* | Plans | Executing them |
| *Runtime* | Orchestrating all of these | Dialect and transport |

**What this layer doesn't do:** the runtime and the adapter own no pools and no sockets. The adapter never splits one plan into several statements: what needs several steps emits several plans. And nothing here changes the contract or computes one of its hashes again.

### Principles

- **Thin core, fat targets.** The core defines stable abstractions and validation, and targets and adapters implement the specifics.
- **Branch on capabilities, not on the target.** Lanes and the runtime read the capabilities that the contract requires, and remain unaware of the database. The components for MongoDB declare none, so its contracts require none. Even a branch on a capability is the second choice: a lane rather states what it means, and the adapter renders it. Code that needs a certain extension uses the typed helpers that this extension exports.
- **The contract, the adapter and the driver must agree on the target.** The contract names its target and family, and each component names its own. A combination that doesn't match is refused, and never tried. Which adapter and driver are used is a matter of configuration, and not part of the contract.
- **Deterministic lowering.** For the same contract and the same query, an adapter must always render the same output. Hashes of plans, tests that compare the exact SQL, and agents who predict a result all depend on it ([ADR 016](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)).
- **One call, one execution unit.** A plan is one SQL statement, or one command on MongoDB. This makes execution predictable and lets it be verified.
- **A reader who breaks off leaves nothing behind.** If an application breaks out of the loop over the rows or calls `return()`, the driver closes what is still open on the server, and gives back the connection if it took one for this query. Doing so twice does no harm. A write runs to its end. Nobody notices a reader who only stops reading.
- **A target that extends another replaces only what differs.** It reuses the other's implementations and copies no code. MariaDB is built this way on MySQL ([ADR 325](../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md)).
- **A database gets a family of its own unless it shares a real interface with others.** SQL databases share a query language and the relational model. "Document databases" share no such thing, so MongoDB is its own family.

### How the framework gets behavior that only a target knows

PostgreSQL writes a cast as `expr::type`, and SQLite as `CAST(expr AS type)`. The code that needs to know can't ask `if (target === 'postgres')`, because the framework is target-agnostic by design, and the set of targets is open. So the decision lives in the adapter. The framework defines one interface, each target ships an object that implements it, and everything that is specific to a dialect goes through it: rendering, mapping errors, reading the contract signature.

```ts
export interface Adapter<Query, Contract, Statement> {
  lower(query: Query, contract: Contract): Statement;
  readContractSignature(database: Queryable): Promise<ContractSignature>;
}
```

An adapter is a service: the package of a target exports a function that creates it, and its class stays private ([Packages and layering](packages-and-layering.md#a-service-with-state-interface-and-factory-function)).

**One descriptor brings all of this together.** Each target describes itself in a single object, with one property for each interface that the framework may call: planning migrations, reading and writing contracts, verifying a schema. There is no second register beside it. If the framework needs another interface, the descriptor gets one more property, and the targets and the code that exist stay as they are. A target that is built on another can take over its descriptor and replace single properties.

**Use an adapter** when shared code needs behavior at run time that varies with the target. **Don't use one** in these cases:

- The answer is the same on every target. The adapter exists to capture variation, and code without variation stays flat.
- The framework can model the variation itself, as a method of a class that it owns. The adapter is for behavior that the framework cannot model. If it can model it, it should ([Packages and layering](packages-and-layering.md#one-tree-on-three-levels-framework-family-and-target)).
- It is a single branch in one subsystem, and no second adopter is plausible. An adapter interface with a single permanent implementer is over-abstracted: use a concrete type until the second target exists.

Four mistakes defeat this design:

- **Asking the adapter who it is.** `adapter.profile.target === 'postgres'` is the same branch with an extra hop. Shared code calls the adapter's methods, and never uses its identity.
- **An interface that grows with every caller** becomes hard to implement. Ask whether the new caller is really framework code, and divide the interface.
- **An interface for one target only,** as above.
- **An adapter that checks for its own target.** PostgreSQL's adapter *is* PostgreSQL. If it has to ask, the wrong abstraction is in play.

### How a feature that not every database has is used

PostgreSQL and SQLite support `RETURNING` on `INSERT`, and MySQL doesn't. The framework can't pretend that the feature is universal, and it can't check for the database wherever `RETURNING` might apply. Instead, it asks whether the contract requires the capability `db.returning`. If it does, the clause is there. If not, the ORM client reads the rows with a separate `SELECT`, and the query builder, whose plans are one statement each, refuses the method. The ORM client refuses, too, where a `SELECT` can't find the rows: creating several rows whose keys the database generates, and returning them, would need all of these keys, and a database without `RETURNING` reports at most one for each statement ([ADR 164](../../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)).

The gate stands where the feature is used, and names a capability, never a target. The check for a target looks similar, but only the capability is honest about what the code depends on. Who declares a capability, and where it is checked, is in [ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md).

**When a capability is absent, the framework falls back or refuses honestly. It never silently assumes.** A gate that falls back without telling the caller is a trap, because operators discover the difference only when results diverge. So a degradation is surfaced, through a structured warning or a guardrail. If there is no safe fallback, the feature is refused with a clear error ([ADR 016](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)).

This is about a degradation that nobody chose. The author of a contract can also leave a capability out in order to get another strategy, for example `db.jsonAgg`, so that the ORM client loads related rows with one query per relation. That choice is explicit, and needs no warning ([ADR 335](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

**Use a capability** for a feature that some databases lack, or that depends on the version of the database or on the connection. **Don't use one** in these cases:

- **Every supported database has the feature.** The gate then adds noise without signal, and should be removed.
- **Without it, the contract would be broken,** and not only a feature unavailable. That belongs into the type of the contract.
- **It only selects an implementation.** Whether rows are fetched with a cursor, for example, is a configuration option, with no fact about the database behind it. A choice that does follow from such a fact is a capability: the ORM client loads an include in one query only if the contract requires what this needs from the database.

A key names what the database or connection can do, not how Prisma uses it, and begins with who must provide it, `db.` or `conn.`, so that each is checked by whoever can see it. Two facts get two keys, even if one method uses both: that a database can skip rows that collide on insert is one capability, and that it can do so without a named constraint is another. This leaves room for a database that has only the first: the method has an optional argument for the constraint, and such a database can require it through the second key, without a change of the API.

**A key never changes its meaning once it is published.** A new meaning needs a new key. The lists of what a version of a database or a driver provides don't change within a major version either, so a contract that nobody edits goes on requiring the same.

## More rules

- **An application names target, adapter and driver in one place,** its `prisma.config.ts`. The commands discover nothing, and import no code for a database themselves ([ADR 150](../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)).
- **Each is described by a plain object** with a function that creates it. Importing one has no side effects ([ADR 151](../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md), [ADR 152](../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)).
- **The application installs the library that connects to its database,** such as `pg` or `mongodb`, as a peer dependency ([ADR 219](../../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md)).

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Capabilities](databases/capabilities.md): What a capability is, who declares it, and what uses the list in the contract.
- [MongoDB](databases/mongodb.md): What users of MongoDB are promised as a whole, what they give up, and how Prisma 8 compares with the `mongodb` driver, Mongoose and Prisma ORM 6. For example: Prisma 8 is meant to support transactions on MongoDB, and it does not enforce referential integrity there. Not here: how MongoDB differs in one respect, such as its indexes in migrations or what its queries can express. This belongs to the subject of that respect. Which versions of MongoDB are supported is in Supported platforms.
- [MySQL and MariaDB](databases/mysql-and-mariadb.md): What is true of MySQL and MariaDB as a whole, such as what their users are promised. For example: MariaDB is its own target. How they differ in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
- [PostgreSQL](databases/postgresql.md): What is true of PostgreSQL as a whole, such as what its users are promised. For example: PostgreSQL is the reference for all other databases. How it differs in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
- [SQLite](databases/sqlite.md): What is true of SQLite as a whole, such as what its users are promised. For example: a database has a single namespace, so queries don't name one. How SQLite differs in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".

**ADR**

- [ADR 016: Adapter SPI for lowering relational AST](../../architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md): The adapter of a SQL database turns the query tree into SQL and parameters. The same tree, contract and adapter version always give the same SQL, and golden tests check it. Query code reads the contract's capabilities and never asks which database it is. Changing what a query does or returns is breaking, but the text of the SQL may change in any release. Without a safe fallback, the adapter fails.
- [ADR 150: Family‑Agnostic CLI and Pack Entry Points](../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md): An application names its family, target, adapter and extensions only in `prisma.config.ts`. No flag adds them, and nothing is discovered. The command line imports no code for a family, and calls what the config supplies. Each package has separate entry points: `/control` for tools and `/runtime` for execution. The helper functions that the record names may be out of date.
- [ADR 151: Control Plane Descriptors and Instances](../../architecture%20docs/adrs/ADR%20151%20-%20Control%20Plane%20Descriptors%20and%20Instances.md): For commands and migrations, each family, target, adapter, driver and extension is an immutable descriptor with a `create()` function that makes an instance. Each `./control` entry point exports its descriptor as default. The IDs of family and target are literal types, so a wrong combination doesn't compile. No descriptor here declares capabilities. ADR 152 does the same for the runtime.
- [ADR 152: Execution Plane Descriptors and Instances](../../architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md): At run time, each target, adapter, driver and extension is an immutable descriptor with a `create()` function, exported as default from `./runtime`. Importing one has no side effects. SQL descriptors state codecs and operations themselves, so queries can be built without creating an instance. The family isn't part of the stack. A wrong combination of family or target doesn't compile.
- [ADR 159: Runtime Driver Lifecycle (Instantiation vs Binding vs Connection)](../../architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md): A driver is created without a connection and without reading the environment. `connect(binding)` then gives it its URL, pool or client, and before that every use fails at once. "Driver" means our interface, not the library below it. A target declares the session settings that it needs, and the driver sets them on each connection. A codec never sets one: it refuses a value that it can't read.
- [ADR 204: Domain actions vs composable primitives in the control plane](../../architecture%20docs/adrs/ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md): The interface of a database family has actions, each for one intent of a user, such as `verify`, and primitives, which only return data, such as `introspect`. An action is built from primitives and never calls another action, because one intent would then be reported twice. If two actions need the same logic, it becomes a primitive.
- [ADR 205: Postgres cast emission is adapter policy, codec metadata stays descriptive](../../architecture%20docs/adrs/ADR%20205%20-%20SQL%20cast%20emission%20is%20adapter%20policy.md): The adapter decides which parameters get a cast in the SQL, such as `$1::vector`, and a codec needs no setting for it. The PostgreSQL adapter lists the types that the database infers reliably, and casts all others, lists and enums included, to the plain name of their data type, without a length or precision. If a query uses a codec that isn't registered, it fails before it is sent.
- [ADR 207: Family-instance capability views for the framework CLI](../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md): What only some database families can do, such as inferring a contract, is an optional capability that a family implements, and not part of the interface that all must have. The command line asks through `ControlClient` whether it is there, and never checks which family it has. If it is missing, the error names the capability, not the family. The contract store departs from this in recorded ways.
- [ADR 219: Database driver coupling: framework owns user-facing types; driver is a single-major peer dependency](../../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md): The application installs the database driver, such as `pg` or `mongodb`, as a peer dependency, and we support one major version at a time. A new major is a breaking release of ours. We re-export driver classes that users exchange with us, such as `ObjectId`, without wrapping them, and build no published type from the driver's option types.

**Undivided Page**

- [Adapters & Targets](../../architecture%20docs/subsystems/5.%20Adapters%20%26%20Targets.md): Decides what target, adapter, driver and runtime each have to do and may not do, how capabilities are declared and checked, where `Temporal` comes from, and how Prisma compares and plans row-level security on PostgreSQL. Explains the interfaces, how a query runs, MongoDB, and how to add a database. Its code samples and the part on MongoDB are partly out of date.

**Pages of other subjects that concern this one**

- [ADR 026: Conformance Kit & Certification Levels](../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md) (Extensions): An official test kit is meant to prove that a community adapter for a database works, with three levels. L0 runs plans, L1 also supports migrations, and L2 adds advanced features. Every required test of a level has to pass, and an adapter publishes its result in a manifest.
- [ADR 155: Driver/Codec boundary value representation and responsibilities](../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md) (Types and values): The adapter writes the SQL with its casts, codecs convert values, and the driver delivers both separately. Nothing above the driver writes a value into SQL, and the SQL never depends on a value. Codecs don't rely on how a driver's library parses values: on PostgreSQL, queries get the server's text. A column whose data type isn't its codec's is refused when the contract is built.
- [ADR 223: Target-owned default namespace](../../architecture%20docs/adrs/ADR%20223%20-%20Target-owned%20default%20namespace.md) (Data contract): Each target declares on its descriptor in which namespace a model lands if its author names none: `public` on PostgreSQL, and `unbound` on all others. No shared code names a database for this. Only authoring reads the value. At run time, a name without a namespace resolves only if the contract has a single one, and otherwise there is an error, never a guess.
- [ADR 261: Row locks are a select clause named after the SQL, with one capability per strength or option](../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL%2C%20with%20one%20capability%20per%20strength%20or%20option.md) (Queries): A read can lock its rows with `forUpdate()`, `forNoKeyUpdate()`, `forShare()` or `forKeyShare()`, with `nowait` or `skipLocked`. Each exists only if the contract requires its capability. The ORM client locks only the model's own rows. A lock with `include()`, `distinct()` or grouping is refused before anything is sent. An adapter writes a lock or refuses it.
- [ADR 278: Each database's packages live in one folder](../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md) (Packages and layering): The target, adapter, driver, test kit and facade of a database are packages in `packages/3-targets/<db>/`. Their folders are numbered, and a package imports only from lower numbers, which CI checks. Code shared by several databases stands in `0-shared/`. MariaDB stands inside `mysql/`. Extension packs stay in `packages/3-extensions/`, also if they work with only one database.
- [ADR 325: `init` gets everything about a database from its facade](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md) (Command line): `prisma orm init` installs the package for the chosen database first, and gets from its `init` entry point all that differs by database: starter contract, `db.ts`, drivers and more. The command line holds no templates. Any package can be named, but one outside our short list needs the keyword `prisma-orm-extension`. Our packages are installed at versions that fit the running one.
- [ADR 335: A contract lists the capabilities it requires](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) (Data contract): The author of a SQL contract lists every capability it requires, from lists such as `postgres17` and `postgresDriver`. Nothing is added, and there is no default. `db sign` and the migration commands refuse a database that lacks one. The client checks only its connection, and warns. A feature whose capability isn't listed is unavailable. A published list doesn't change within a major version.
- [ADR 337: A SQL driver does not resend a statement after its connection fails](../../architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md) (Runtime and middleware): If a connection fails or an answer takes too long, no SQL driver sends the statement again, because the server may have run it already. The caller gets the error, and an application that wants a retry repeats its own unit of work. Instead, a driver with a pool checks a connection that sat idle before it uses it, and this can't be switched off. MongoDB's driver does resend, by its own protocol.
- [ADR 339: Each target has a contract space for Prisma's own tables](../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md) (Migrations): Prisma's own tables in a user's database change by migrations that the installed package brings. Commands that change a database, such as `db migrate`, apply these first, even if the command is then refused. Commands that only read never do, and report outdated tables. Within a major version, such migrations only add. Hashes that were released never change, so every later release recognises them.
- [ADR 344: Storing contracts in the database is a family capability that a project setting controls](../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md) (Migrations): On PostgreSQL, each applied migration also stores its end contract in the database, before its row in the ledger, so that Prisma Studio can show what changed. `db.ledgerContracts: false` switches this off. `true` makes a command refuse if the database can't do it. Support is optional for each database's code, and readers must cope with a missing contract.

<!-- recall:end -->
