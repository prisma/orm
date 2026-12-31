---
type: Subject Page
title: "Structures that recur in the code"
description: "Six structures in which much of Prisma ORM's code is written: interfaces that are implemented further out, data that framework, family and target define together, interfaces to which packages add types, services behind an interface, immutable classes with a visitor, and data whose JSON is authoritative. For each, which problem it solves, when it is used and when not, and which mistakes undo it. For example: users of a service never see its class, while the nodes of a query's tree are classes that everybody sees."
x-presents: [POS-76730]
x-belongs-to: /design/subjects/packages-and-layering.md
---

# Structures that recur in the code

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

Some problems come up in many parts of Prisma ORM's code, and for each of them the code uses one structure. If you design something new, or review it, look here first, so that the same problem isn't solved in two ways[^POS-392236]:

[^POS-392236]: **POS-392236.** Whoever designs something new in the code of Prisma ORM, or reviews it, must first look whether a structure that recurs in the code solves the problem already. *Scope:* All code of Prisma ORM. The structures, and when each is used and when not, are on "Structures that recur in the code".

| The problem | The structure |
| --- | --- |
| Code has to call something that is implemented further out, for example in each family[^POS-77339] | [An interface that outer layers implement](#the-framework-calls-families-and-targets-only-through-interfaces) |
| Data passes from the targets to the framework, and targets add kinds that the framework can't foresee[^POS-44201] | [An interface that all kinds share](#all-kinds-of-migration-operations-share-one-interface) |
| A package adds types that another package needs in a computation, and the application can't pass them on[^POS-74807] | [Declaration merging](#extensions-add-their-types-to-prisma-orm-by-declaration-merging) |
| A service has a state, and whoever uses it shouldn't see its class[^POS-76730] | [An interface, with a function that creates the service](#a-service-exports-its-interface-and-keeps-its-class-private) |
| Several parts of the code treat many kinds of objects in their own way, and nobody may forget a new kind[^POS-60661] | [Immutable objects and a visitor](#migration-operations-are-immutable-objects-handled-by-a-visitor) |
| Data is written to a file that another process reads, and that people review[^POS-44222] | [Authoritative JSON](#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory) |
| The framework or a family needs something that each database does in its own way, such as writing SQL[^POS-25954] | An interface of the first kind, for which there is a part of the target already, the [adapter](../databases.md#the-framework-and-families-contain-nothing-particular-to-one-database) |
| Only some databases can do something, such as return the rows that a statement has written[^POS-89958] | [Capabilities](../databases/capabilities.md) |
| Code that builds a contract notices something that isn't an error, perhaps for many objects[^POS-86497] | [Collected warnings](../errors/writing-errors.md#many-warnings-of-the-same-kind-are-shown-as-one) |

[^POS-77339]: **POS-77339.** If inner code has to call something that is implemented further out, it must call it through an interface or an abstract base class that doesn't stand further out than the caller. *Scope:* Every such call, for example of an adapter by the code that runs SQL queries. The inner code never imports the implementation. If the inner code can describe the difference itself, it has a base class whose methods the outer code fills in, and no interface. *Explained in:* [Packages and layering](../packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them)
[^POS-44201]: **POS-44201.** Data to which targets add kinds must be defined on up to three levels: an interface of the framework that every kind satisfies, what the family adds, which can include classes that its targets share, and the concrete classes of the target. *Scope:* Migration operations, and the contract in memory. It isn't for data that has the same form for all targets of a family, for types that exist only in the framework or in one target, for behavior, and for services.
[^POS-74807]: **POS-74807.** If a computation in another package needs the types of an extension, and the application can't pass them as a type argument, the extension must add them to a registry by declaration merging. *Scope:* Types that packages contribute, such as the methods that they add to the ORM client. A type argument that TypeScript infers is preferred where there is one. Not types that belong to the contract (POS-29749), and not kinds of indexes (POS-24396).
[^POS-76730]: **POS-76730.** A service must be used through an interface and a function that creates it, and its class must stay private to its package. *Scope:* Whatever has an inner state and a lifecycle, such as an adapter, a driver, a registry or a pool of connections. A class is exported only if another package has to extend it, or if it has private properties and occurs in an exported type.
[^POS-60661]: **POS-60661.** Data with more than two kinds, which several parts of the code treat in their own way, should be written as immutable classes with a visitor. *Scope:* Data such as operations and the nodes of trees, above all if it is written to JSON or targets add kinds to it. Services, single values, and data that only one part of the code goes through are written in a simpler form. So are objects of which a very large number is created in a tight loop, if a measurement shows that it matters.
[^POS-44222]: **POS-44222.** A file that one process writes and another reads, or that has to be reproduced, audited or reviewed, must have JSON as its authoritative form. *Scope:* Files with data, such as migrations and contracts. Not values that are never stored, configuration in which nothing has several kinds, and services.
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Scope:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Explained in:* [Glossary](../../glossary.md#adapter), [Principles](../../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases](../databases.md), [Databases: A target consists of a descriptor, an adapter and a driver](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Databases: Differences between databases belong in the target or the family](../databases.md#differences-between-databases-belong-in-the-target-or-the-family), [Queries](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand), [Plans, and new ways to write a query](../queries/plans.md), [Plans, and new ways to write a query: A package can add its own way to write queries](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Extending the runtime](../runtime-and-middleware/extending.md#a-familys-runtime-calls-the-adapter-and-then-the-driver)
[^POS-89958]: **POS-89958.** Prisma ORM must never use a feature in the hope that the database or the connection has it. *Scope:* Every feature that is a capability. If the contract doesn't list it, the ORM client takes another way or refuses the call, or a method doesn't exist. *Explained in:* [Databases: The contract lists the capabilities that your application requires](../databases.md#the-contract-lists-the-capabilities-that-your-application-requires), [Databases: If a capability isn't listed, the ORM client takes another way or refuses](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Adding a database](../databases/adding-a-database.md#your-target-lists-only-the-capabilities-that-its-database-has), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-86497]: **POS-86497.** The layer that builds a contract must collect the warnings and show them once, at the end. *Scope:* Every contract that is built. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line. *Explained in:* [Writing an error or a warning](../errors/writing-errors.md#many-warnings-of-the-same-kind-are-shown-as-one)

The first three structures let code work with something about which it must know nothing. The next three are about the form of services and data. This page explains these six, and the links lead to the others.

A structure is described here if it concerns more than one part of Prisma ORM, and if it is used at least twice, or a second use has been decided.[^POS-65544] What was needed only once stays in its decision record.

[^POS-65544]: **POS-65544.** A structure of the code may be described on "Structures that recur in the code" only if it concerns more than one part of Prisma ORM and is used at least twice, or a second use has been decided. *Scope:* This page. What was needed only once stays in its decision record.

The *framework* is the code for all databases, a *family* that for one kind of database, such as SQL[^TRM-203565], and a *target* the support for a single one ([Packages and layering](../packages-and-layering.md)).[^TRM-260257]

[^TRM-203565]: **TRM-203565.** **Family** A family is a group of databases that share their basic characteristics, such as the SQL databases with their tables, columns and joins. *Explained in:* [Glossary](../../glossary.md#family), [The planner and the runner](../migrations/planner-and-runner.md#you-can-add-support-for-another-database-without-changing-the-framework)
[^TRM-260257]: **TRM-260257.** **Target** A target is the component of Prisma ORM that provides support for one database, such as PostgreSQL or MongoDB. *Explained in:* [Glossary](../../glossary.md#target), [The planner and the runner](../migrations/planner-and-runner.md#the-planner-and-the-runner), [Adding a type](../types-and-values/adding-a-type.md#an-extension-describes-a-type-once-for-all-parts-of-prisma-orm)

## The framework calls families and targets only through interfaces

The framework can call something in a family or a target without importing it, and so can a family in a target. It defines an *affordance* for it: an interface, or an abstract base class if it can describe the difference itself. The family or the target implements this. An example is the emitting of a contract. The framework writes `contract.d.ts`, and has to call something that differs between SQL and MongoDB. It can't import the families, because the framework imports from no other domain[^POS-25005]:[^POS-77339]

[^POS-25005]: **POS-25005.** The framework must not import from any other domain. *Scope:* All code in `packages/1-framework`. *Explained in:* [Packages and layering: Packages and layering](../packages-and-layering.md#packages-and-layering), [Packages and layering: The framework and the families never import from a target](../packages-and-layering.md#the-framework-and-the-families-never-import-from-a-target)

```mermaid
flowchart BT
  C["Framework, layer tooling: calls the interface"] --> I["Framework, layer core: defines the interface"]
  S["SQL family: implements it"] --> I
  M["MongoDB family: implements it"] --> I
```

Such an interface is known as a *service provider interface*, or SPI. In the diagram, an arrow means "imports from". All arrows lead to the interface, so there is no circle.

The interface is in the innermost layer that has all types which it names.[^POS-18041] One might look for it near its implementations, but they have no influence on its place. Here, this layer is `core`. The interface names types from there, so it can't be further in ([ADR 185](../../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)).

[^POS-18041]: **POS-18041.** An interface that is implemented further out must stand in the innermost layer in which all types that it names are known. *Scope:* Every interface of this kind, wherever its implementations are. *Explained in:* [Packages and layering](../packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them)

**This structure is used** if code has to call something that is implemented further out, and if there is more than one implementation, for example one for each family or target.[^POS-26043] The interface for adapters is of this kind, too. It is the one for behavior that differs between databases.

[^POS-26043]: **POS-26043.** An interface that outer code implements may be defined only if there is more than one implementation, or a second one is plausible. *Scope:* Every interface by which inner code calls something further out.

**It isn't used** if the framework can describe the variation itself, as methods of a base class that a target fills in.[^POS-90400] Then use the base class, and don't declare an interface beside it only so that nobody has to extend a class. It would be an abstraction without a use. It is also not used if there is one implementation, and no second one is plausible.[^POS-26043] Then an ordinary type is enough. Calling it an SPI would suggest that others can implement it.

[^POS-90400]: **POS-90400.** If the shared code can describe itself what varies between databases, it must do so instead of calling an interface. *Scope:* For example with a base class whose methods a target fills in. *Explained in:* [Adding a database](../databases/adding-a-database.md#interfaces-for-targets-exist-only-where-databases-really-differ)

**This mistake undoes it:** the interface names a type that only one implementation needs. Then every other implementation has to know this type, too. So each type in the interface should be one that the caller uses.[^POS-63057]

[^POS-63057]: **POS-63057.** An interface that outer code implements must not name a type that only one implementation needs. *Scope:* Every interface by which inner code calls something further out. Each type in it should be one that the caller uses.

## All kinds of migration operations share one interface

An operation of a migration, such as creating a table, is an object of a certain kind, and every kind satisfies one interface of the framework. A target can define kinds of its own[^POS-86193], a family some that its targets share, and an extension further ones. `migration plan` first describes each operation by such an object. From it, Prisma ORM makes the line in `migration.ts`, and also the finished operation in `ops.json`, with its SQL and its checks.[^POS-33123] PostgreSQL has a kind for `CREATE EXTENSION`. MongoDB doesn't need it, and shouldn't have to pretend to have one. But the framework has to go through the operations of every target, for example to show them, without knowing all their kinds.[^POS-17955]

[^POS-86193]: **POS-86193.** A kind may exist on one target only, and must still satisfy the framework's interface. *Scope:* Migration operations and the contract in memory.
[^POS-33123]: **POS-33123.** A migration operation must be able to turn itself into the finished operation and into TypeScript. *Scope:* Every operation, also one of an extension that the target doesn't know.
[^POS-17955]: **POS-17955.** The framework must be able to go through the operations of every target without knowing all their kinds. *Scope:* Every target. MongoDB, for example, needn't have an operation that only PostgreSQL has.

Data of this form is defined on up to three levels:[^POS-44201]

- **The framework** has an interface that every kind satisfies. An operation has, among other things, its `factoryName`, a label and an `operationClass`, which says how risky it is, such as "destructive". It can also turn itself into the finished operation and into TypeScript.[^POS-33123] So the framework, and also a target that doesn't know an extension's operation, can leave this to the operation.
- **The family** extends this for its kind of storage, such as tables, where it has something to add.
- **The target** has the concrete classes, also for kinds that no other target has. For operations, these classes are internal to the target.[^POS-57720]

[^POS-57720]: **POS-57720.** The visitor for migration operations and the set of their classes must belong to the target, and stay internal to it. *Scope:* Every target that has kinds of operations of its own. Others see an operation through the framework's interface.

Each part of Prisma ORM uses the level that it knows.[^POS-83720] The contract in memory is defined in this way, too: a policy for row-level security, for example, is a kind that only PostgreSQL has ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)). Decision records call the structure the *three-layer IR*, but these levels aren't the layers by which packages are ordered.

[^POS-83720]: **POS-83720.** Where framework, family and target define data together, each part of Prisma ORM must use the level that it knows. *Scope:* Migration operations and the contract in memory. The framework knows only its interface.

**It is used** if data is needed on several of these levels, and if targets have to add kinds that the framework can't foresee.[^POS-44201]

**It isn't used** in these cases:

- **All targets of a family have the same form.** An example is the plan of a query. Each family has its own form of it, and no target adds to this form[^POS-60340] ([Plan](../../glossary.md#plan) in the glossary).
- **A type exists only in the framework, or never leaves a target.** The other levels would be empty.
- **Behavior differs, and not the form of data.** An adapter is for that.
- **For services.** With three levels, they would be more complicated than they need to be.[^POS-44201]

[^POS-60340]: **POS-60340.** Each family must have its own form of a plan, and no target may add to it. *Scope:* Every plan.

**These mistakes undo it:**

- The framework's interface gets a field that only one target needs, so that code can be shared. The framework has then learned about a target. The interface is kept small for this reason.[^POS-61820]
- A family's level adds nothing. It is then left out.[^POS-44180]

[^POS-61820]: **POS-61820.** The framework's interface for data to which targets add kinds must have no field that only one target needs. *Scope:* Migration operations and the contract in memory, because the framework would otherwise have learned about a target. *Explained in:* [Principles](../../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [The planner and the runner](../migrations/planner-and-runner.md#you-can-add-support-for-another-database-without-changing-the-framework), [Packages and layering](../packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them)
[^POS-44180]: **POS-44180.** If a family has nothing to add to data that framework, family and target define together, its level must be left out. *Scope:* Migration operations and the contract in memory.

A kind may exist on one target only. It still satisfies the framework's interface, so nothing has to treat it as a special case.[^POS-86193]

## Extensions add their types to Prisma ORM by declaration merging

If another package needs the types of an extension for a computation, and the application can't pass them on, the extension adds them to an interface that a package closer to the core has declared.[^POS-74807] TypeScript calls this *declaration merging*. The extension for pgvector, for example, gives each model with a vector field a method that finds the nearest rows. The ORM client computes the types of such methods, and needs pgvector's for this, although it doesn't depend on that package. The application shouldn't have to name them either.

The interface is called the *registry*, and packages add entries to it with `declare module`.[^POS-74807] The ORM client computes its types from all entries ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).

The entries of all packages that a program loads come together. So as soon as one file imports pgvector, TypeScript knows its entries in the whole program, even for a client that was created without pgvector.[^POS-74716]

[^POS-74716]: **POS-74716.** The code of the project must name each extension that it uses: installing or importing the package doesn't add it. *Scope:* Every extension. An import of the package can still make TypeScript know its methods under `using`. *Explained in:* [Extensions: You add an extension in the config and in the client](../extensions.md#you-add-an-extension-in-the-config-and-in-the-client), [Extensions: Queries call an extension's functions like built-in ones](../extensions.md#queries-call-an-extensions-functions-like-built-in-ones)

**It is used** if all of this is true:

- A computation in another package needs the types, and the application can't pass them as a type argument.[^POS-74807]
- An entry has an effect only with data that its own package brings, such as fields with its codecs, or that every contract for its target has. Otherwise, methods would appear in applications that don't use the package.[^POS-66645]
- The entry can be in a module that every program loads which needs it, such as the entry point of the package.[^POS-13751]

[^POS-66645]: **POS-66645.** An entry in a registry of types must have an effect only with data that its own package brings, or that every contract for its target has. *Scope:* Every registry that packages extend with `declare module`, because the entries of all loaded packages come together.
[^POS-13751]: **POS-13751.** An entry in a registry of types must stand in a module that every program loads which needs it. *Scope:* Every registry that packages extend with `declare module`. Otherwise the types are missing in some programs, without any error. This also happens in an application that loads only a library which uses the types inside its functions, because the library's declaration file doesn't import the module.

**It isn't used** in these cases:

- **The types belong to the contract.** They are in `contract.d.ts`, which mustn't load anything for a single way to write queries.[^POS-29749]
- **A type argument can carry them,** above all one that TypeScript infers.[^POS-74807]
- **Two packages could use the same key for different things.** So a key contains the name of its owner, as in `pgvector/nearest`.[^POS-99872] Kinds of indexes have no such registry:[^POS-24396] a contract would otherwise offer those of every loaded package ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).

[^POS-29749]: **POS-29749.** Types that belong to the contract must be in `contract.d.ts`, and not in a registry. *Scope:* Every contract that is emitted. If the application passes a contract from a TypeScript source as a value, its type has them. `contract.d.ts` must load nothing that serves only a single way to write queries.
[^POS-99872]: **POS-99872.** The key of an entry in a registry of types must begin with the name of the package or target that owns it. *Scope:* The registry for methods of the ORM client, for example `pgvector/nearest`, and every other registry in which two packages could use the same key for different things. In the registry for activities, `ClientActivityRegistry`, the key is the kind of the activity, such as `orm-call`, which must contain a hyphen.
[^POS-24396]: **POS-24396.** Kinds of indexes must have no registry of types that packages extend by declaration merging. *Scope:* Every kind of index that a target or an extension adds, because a contract would otherwise offer those of every loaded package.

The registry is in the innermost package on which both sides can depend,[^POS-52464] like an interface that is implemented further out. If an entry also has behavior, this carries the same key, and two with one key are refused.[^POS-86838]

[^POS-52464]: **POS-52464.** A registry of types must stand in the innermost package on which both sides can depend. *Scope:* Every registry that packages extend with `declare module`: the packages that add entries, and the one that computes types from them.
[^POS-86838]: **POS-86838.** If an entry in a registry of types also has behavior, the object with the behavior must carry the same key, and the code that uses these objects must refuse two with the same key. *Scope:* Every registry whose entries have a part that runs, such as the methods that packages add to the ORM client. The ORM client then refuses to be created. Entries that are only types have no such object.

**These mistakes undo it:** the registry is where a package that contributes to it can't depend on it[^POS-52464], or an entry is in a module that only some programs load.[^POS-13751] In the second case, the types are missing there, without any error. This also happens with a library that uses the types only inside its functions: its declaration file doesn't import the module, so an application that loads only this library has no entries. How a registry is written in TypeScript is described in [TypeScript and Architecture Patterns](../../../reference/typescript-patterns.md#registries-that-packages-extend).

## A service exports its interface, and keeps its class private

A package offers a service by an interface and a function that creates it, and keeps the class to itself. A service has an inner state and a lifecycle. Examples are an adapter, a driver, a registry or a pool of connections.[^POS-76730] In simplified form, this is PostgreSQL's adapter, whose interface belongs to the SQL family:

```ts
// in the SQL family
export interface Adapter {
  lower(query: QueryTree, context: LowererContext): Statement;
}

// in the package of PostgreSQL's adapter, not exported
class PostgresAdapterImpl implements Adapter {
  // state and methods
}

export function createPostgresAdapter(options?: PostgresAdapterOptions): Adapter {
  return new PostgresAdapterImpl(options);
}
```

Code that uses the adapter calls its methods. It can't touch the state, and doesn't create an adapter with `new` or test for one with `instanceof`.[^POS-26729] This follows from a wider principle: what a package offers in public are types, and not the identity of its classes.[^POS-80590] So the implementation can be exchanged. A test that needs another adapter implements the interface, and doesn't extend the class.[^POS-41372]

[^POS-26729]: **POS-26729.** Code that uses a service must not create it with `new`, or test for its class with `instanceof`. *Scope:* Every service, also one whose class is exported so that another package can extend it.
[^POS-80590]: **POS-80590.** Code must rely on the types that a package offers, and not on the identity of its classes. *Scope:* Services and errors of every package. `isStructuredError`, for example, recognizes an error by its fields and not by its class. Not the nodes of trees, classes that users extend, such as `Migration`, and values of data types, which only the copy of the framework that marked them can read.
[^POS-41372]: **POS-41372.** A test that needs another implementation of a service must implement its interface, and not extend its class. *Scope:* Every test.

The class of a service is exported in two cases:

- **Another package has to extend it.** The runtimes are an example: the extension for Supabase extends the class of PostgreSQL's runtime. The class is exported for this alone, and code that uses a runtime still depends only on the interface[^POS-34478][^POS-42903] ([ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).
- **It has private properties and occurs in an exported type.** TypeScript otherwise refuses the type.[^POS-76730]

[^POS-34478]: **POS-34478.** The class of the runtime for PostgreSQL must be exported, but only so that an extension in another package can extend it, and never to be used as a type. *Scope:* PostgreSQL. The extension for Supabase extends it. *Explained in:* [Writing an extension](../extensions/writing-an-extension.md#writing-an-extension), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)
[^POS-42903]: **POS-42903.** An application must know its runtime only by its interface, so that the class behind it can change. *Scope:* Every runtime. *Explained in:* [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)

**This structure isn't used** for the nodes of a tree, whose classes are meant to be seen, or for migration operations, whose classes are internal to their target[^POS-57720], but are data and not services ([below](#migration-operations-are-immutable-objects-handled-by-a-visitor)). Nor is it used for a value without inner state, for which an immutable plain object is simpler, or for a "service" with a single method and no lifecycle, which is a function.[^POS-36003] The interface for adapters is also defined in one layer and implemented in another. For such an interface, there are stricter rules about its place ([above](#the-framework-calls-families-and-targets-only-through-interfaces)).[^POS-18041]

[^POS-36003]: **POS-36003.** A value without inner state should be an immutable plain object, and a service with a single method and no lifecycle a function. *Scope:* All code of Prisma ORM. The nodes of a tree are normally immutable classes instead, if several parts of the code treat their kinds in their own way.

**These mistakes undo it:**

- The function that creates the service returns the type of the class, and not the interface.[^POS-41562]
- The class has a method that isn't in the interface.[^POS-51896] Code that uses the service can't see this method, and the method misleads whoever maintains the class.
- A public entry point exports the class without one of the two reasons above. A single such export is enough for others to create an instance, or to test for the class.[^POS-76730]

[^POS-41562]: **POS-41562.** The function that creates a service must return the type of its interface, and not of its class. *Scope:* Every service.
[^POS-51896]: **POS-51896.** The class of a service must have no public method that isn't in its interface. *Scope:* Every service, because code that uses it can't see such a method.

## Migration operations are immutable objects, handled by a visitor

Each kind of operation is a small class, whose objects can't be changed. A *visitor* is an interface with one method for each kind that the target has, and code that has to treat each kind in its own way implements it. So if one of these parts has no method for a kind of the target, TypeScript reports it.[^POS-85766] There are many kinds, such as creating a table, adding a column or dropping an index ([Migrations](../migrations.md)), and several parts of the code work with them: one writes `migration.ts`, and another `ops.json`. If one of these parts lacked a kind, nobody might notice until production. In simplified form:[^POS-12690]

[^POS-85766]: **POS-85766.** If a target gets a further kind of operation, TypeScript must report an error wherever code doesn't handle it. *Scope:* Code that implements the visitor of the target.
[^POS-12690]: **POS-12690.** Each kind of migration operation must be a class of its own, and code that treats each kind in its own way must implement a visitor with one method for each kind. *Scope:* The operations that the planner of a target writes. An operation of an extension, which the target doesn't know, turns itself into the finished operation and into TypeScript.

```ts
// inside the package of the target, not exported from it
abstract class OperationNode {
  abstract readonly factoryName: string;
  abstract accept<R>(visitor: OperationVisitor<R>): R;
}

class CreateTable extends OperationNode {
  readonly factoryName = 'createTable' as const;
  constructor(readonly table: string) {
    super();
    Object.freeze(this);
  }
  accept<R>(visitor: OperationVisitor<R>): R {
    return visitor.createTable(this);
  }
}

interface OperationVisitor<R> {
  createTable(node: CreateTable): R;
  // one method for each further kind
}
```

TypeScript reports an error wherever code implements the visitor without a method for one of the kinds. If the target gets a further kind, its visitor gets a method.[^POS-85766] With a `switch` in each place, the compiler couldn't say which of them lacks a case. The visitor and the classes belong to the target and stay internal to it.[^POS-57720] Other code sees an operation only through the framework's interface, by which every operation can also turn itself into the finished operation and into TypeScript.[^POS-33123] So a target can get a further kind without a change to a published type. An extension can add kinds that the target doesn't know, and these are handled [in another way](#all-kinds-of-migration-operations-share-one-interface) ([ADR 195](../../../architecture%20docs/adrs/ADR%20195%20-%20Planner%20IR%20with%20two%20renderers.md)).

Each object is frozen when it is created.[^POS-17544] So whoever has gone through the objects can rely on them afterwards. The field `factoryName` holds the name of the function that `migration.ts` calls for this operation, such as `createTable`. By it, code can recognize a single operation without a visitor.[^POS-87622] In the framework's interface, it can be any string, because extensions add operations, too.

[^POS-17544]: **POS-17544.** A migration operation or a node of a tree must be frozen when it is created. *Scope:* Migration operations, and the nodes of trees, such as those of a query. So whoever has gone through the objects can rely on them afterwards.
[^POS-87622]: **POS-87622.** Each object of a tree whose kinds code tells apart must have a field `kind`, by which a single object can be recognized without a visitor. *Scope:* Every class for a kind of node that code tells apart. Other nodes needn't have a `kind` of their own. A migration operation is recognized by its `factoryName`. In the framework's interface, `factoryName` can be any string, because extensions add operations, too.

The nodes of a tree, such as the filters of a query for MongoDB, are built in the same way. There, the field is called `kind`, and other code can see the concrete classes.[^POS-87622] A tree can also have a *rewriter*, which returns a changed copy.[^POS-91831]

[^POS-91831]: **POS-91831.** A tree must not be changed: a rewriter returns a changed copy. *Scope:* Every tree of immutable objects, such as the filters of a query.

**It is used** for data with more than two kinds, which several parts of the code treat in their own way.[^POS-60661] It suits data that is written to JSON, and data to which targets add kinds.

**It isn't used** in these cases:

- **For services.** They have a lifecycle and hide their class.
- **For a single value** whose kind nobody has to tell apart. An interface and a frozen object are enough.
- **If only one part of the code goes through the data.** Plain objects and one `switch` are easier to read.
- **Where a very large number of objects is created in a tight loop.** An instance of a class costs more than a plain object. Measure first whether this matters.[^POS-60661]

**These mistakes undo it:** a constructor forgets to freeze the object[^POS-17544], or the abstract base is offered to code that only reads the objects. Such code sees the framework's interface, and for trees also the concrete classes.[^POS-69311] Where a family has an abstract base of its own, it is exported so that the targets of the family can extend it.

[^POS-69311]: **POS-69311.** Code that only reads the nodes of a tree must see the framework's interface and the concrete classes, and not the abstract base, and code outside a target must see migration operations only through the framework's interface. *Scope:* Trees and migration operations. The base of a family is exported so that targets can extend it.

## `ops.json` and `contract.json` are authoritative, and not the objects in memory

What is in `ops.json` is what `db migrate` runs and what people review. The hash of the migration is computed from this file and from the metadata in `migration.json`. One process writes this file, and some time later another one reads it. In between, people compare two versions in Git, or search it when something has gone wrong. None of this works with objects in memory[^POS-44222] ([^POS-52617][^POS-28733][ADR 192](../../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)). The contract works in the same way: `contract.json` is what other tools read[^POS-26203] ([ADR 097](../../../architecture%20docs/adrs/ADR%20097%20-%20Tooling%20runs%20on%20canonical%20JSON%20only.md)).

[^POS-52617]: **POS-52617.** What `db migrate` runs against the database must come from `ops.json` alone. *Scope:* Every migration on every target. `migration.ts` is evaluated only before the run, for the comparison in POS-99938. *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run), [The files of a migration: `db migrate` runs `ops.json`, and not `migration.ts`](../migrations/migration-files.md#db-migrate-runs-opsjson-and-not-migrationts), [The files of a migration: `db migrate` refuses if `migration.ts` and `ops.json` differ](../migrations/migration-files.md#db-migrate-refuses-if-migrationts-and-opsjson-differ), [Running a migration](../migrations/running.md#db-migrate-runs-exactly-the-reviewed-operations)
[^POS-28733]: **POS-28733.** The hashes of a migration and of a contract must be computed from canonical JSON, and never from the form that the objects have in memory. *Scope:* Migrations and contracts, because the objects can differ from one version of Node.js to the next. The hash of a migration covers `ops.json` and the metadata in `migration.json`, without `formatVersion` and the hash itself. Each hash of a contract covers one section, such as `storage` in the normal form of its family, also if the contract is a value that `defineContract` returns.
[^POS-26203]: **POS-26203.** Tools must read `contract.json`, and never run the contract source, also if it is in TypeScript. *Scope:* The commands that plan migrations, or that change or check a database, such as `db update` and `db verify`, and Studio and hosted services. `contract emit` and `contract print` read the source, because this is their task. Commands still load `prisma.config.ts`, and `db migrate` evaluates `migration.ts` for a check. *Explained in:* [Command line](../command-line.md#the-config-names-your-models-your-database-and-your-extensions), [Data contract](../data-contract.md#the-client-reads-the-contract-at-run-time-without-generated-code)

Such a file has to be complete, so that its reader needs nothing else. `ops.json` therefore doesn't contain the objects from which `migration plan` has started, but the finished result.[^POS-27063] For SQL, this is the text of each statement with its parameters, which only has to be sent.

[^POS-27063]: **POS-27063.** The operations in `ops.json` must be written as they will run, so that nothing is left to be worked out during the run. *Scope:* Every migration on every target. What depends on the contract or on the version of Prisma ORM is worked out when `migration.ts` runs. *Explained in:* [Migrations](../migrations.md#the-team-reviews-exactly-the-operations-that-will-run), [The commands for migrations](../migrations/commands.md#refs-log-short-hashes-and--follow-the-example-of-git), [The files of a migration](../migrations/migration-files.md#the-files-of-a-migration), [Running a migration](../migrations/running.md#db-migrate-runs-exactly-the-reviewed-operations)

Some code turns the JSON into objects of classes when it reads the file, as for the contract and for the commands for MongoDB in `ops.json`. The file is checked then, and the code behind this check relies on the objects. For such data, two rules apply: the JSON and the classes have the same form, and each field of a class is a plain value that JSON can express, and can't be changed. Each rule has one exception:[^POS-73219][^POS-68869][^POS-19283]

[^POS-73219]: **POS-73219.** If the code that reads a stored file works with classes, the JSON and the classes must have the same form. *Scope:* The contract, and the commands for MongoDB in `ops.json`. In a contract, a target may add fields that it needs only while it works with the contract, and the code that writes the file leaves them out. In a command for MongoDB, values such as a date or an `ObjectId` stand in the file as Extended JSON. *Explained in:* [Glossary](../../glossary.md#contract-ir)
[^POS-68869]: **POS-68869.** Stored JSON must be checked when it is read, before objects are created from it. *Scope:* Every file that Prisma ORM stores, such as `contract.json`, `migration.json` and `ops.json`. The code behind this check relies on the objects. In `ops.json`, the framework checks the fields that all targets share, and the target checks its own.
[^POS-19283]: **POS-19283.** Each field of a class that is written to JSON must be a plain value that JSON can express, and must not change. *Scope:* The contract, and the commands for MongoDB in `ops.json`. A command for MongoDB can also contain values such as a date or an `ObjectId`, which stand in the file as Extended JSON. A `Map`, a `Set` or a `Date` in such a field gives no error, but is read back as something else.

- **Plain values: a command for MongoDB can contain values that JSON can't express,** such as a date or an `ObjectId`. In the file, these are written as *Extended JSON*, MongoDB's own notation for them ([ADR 188](../../../architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md)).[^POS-19283]
- **The same form: in a contract, a target may add fields that it needs only while it works with the contract.** The code that writes the file leaves them out.[^POS-73219]

**It is used** if data is kept from one process to the next, if it must be possible to reproduce or audit it, or if people review it.[^POS-44222]

**It isn't used** for values that are never stored, for configuration in which nothing has several kinds, and for services.[^POS-44222] Nor is it used for data that is needed very often and quickly, or that has to be a `Map`, a `Set` or a `Date`. Such data gets a separate form for storage, and the two forms are accepted on purpose.[^POS-99263]

[^POS-99263]: **POS-99263.** Data that is needed very often and quickly, or that has to be a `Map`, a `Set` or a `Date`, may have a separate form for storage. *Scope:* Data that is also stored. The two forms are then accepted on purpose.

**These mistakes undo it:**

- **A field contains a `Map`, a `Set`, a `Date` or a function,** apart from the exceptions above. This gives no error, but what is read back is something else: a date is then a text, and a map is empty.[^POS-19283]
- **A class needs a `toJSON()` of its own.** This shows that the two forms have become different. The difference has to be resolved, and the method only hides it.[^POS-51082]
- **A hash is computed from the objects in memory.**[^POS-28733] They can differ from one version of Node.js to the next.
- **Objects are created from JSON that nobody has checked.**[^POS-68869] Each renamed field and each difference between versions then gets into them.

[^POS-51082]: **POS-51082.** A class that is written to JSON must have no `toJSON()` of its own. *Scope:* The contract, and the commands for MongoDB in `ops.json`. If it needs one, the two forms have become different, and the difference has to be resolved.

