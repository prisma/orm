---
type: Subject Page
title: "Structures that recur in the code"
description: "Six structures in which much of Prisma ORM's code is written: services behind an interface, interfaces that are implemented further out, immutable classes with a visitor, data that framework, family and target define together, data whose JSON is authoritative, and interfaces to which packages add types. For each, which problem it solves, when it is used and when not, and which mistakes undo it. For example: users of a service never see its class, while the nodes of a query's tree are classes that everybody sees."
x-presents: [POS-76730]
x-belongs-to: /design/subjects/packages-and-layering.md
---

# Structures that recur in the code

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Packages and layering](../packages-and-layering.md). <!-- recall -->

The same problems come up in many parts of Prisma ORM. A service must not show its inner state, the framework has to call something that only a family can do, and a new kind of operation must not be forgotten. For six such problems, the code has settled on one structure each. This page explains them. Two more are explained on [Databases](../databases.md#the-framework-and-the-families-never-check-which-database-they-work-with): the adapter, and the choice by capabilities.

A structure is described here if it concerns more than one part of Prisma ORM, and if it is used at least twice, or a second use has been decided.[^POS-65544] What was needed only once stays in its decision record.

The *framework* is the code for all databases, a *family* that for one kind of database, such as SQL, and a *target* the support for a single one ([Packages and layering](../packages-and-layering.md)).

## Services such as adapters are used through their interface, and their classes stay private

A service has an inner state and a lifecycle. Examples are an adapter, a driver, a registry or a pool of connections. Others see an interface and a function that creates the service. The package keeps the class to itself.[^POS-76730] In simplified form, this is PostgreSQL's adapter, whose interface belongs to the SQL family:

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
  return Object.freeze(new PostgresAdapterImpl(options));
}
```

Code that uses the adapter calls its methods. It can't touch the state, and doesn't create an adapter with `new` or test for one with `instanceof`.[^POS-26729] This follows from a wider principle: what a package offers in public are types, and not the identity of its classes.[^POS-80590] So the implementation can be exchanged. A test that needs another adapter implements the interface, and doesn't extend the class.[^POS-41372]

A class is exported in two cases all the same:

- **Another package has to extend it.** The runtimes are an example: the extension for Supabase extends the class of PostgreSQL's runtime. The class is exported for this alone, and code that uses a runtime still depends only on the interface[^POS-34478][^POS-42903] ([ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).
- **It has private properties and occurs in an exported type.** TypeScript otherwise refuses the type.

**This structure isn't used** for the nodes of a tree, whose classes are meant to be seen ([below](#migration-operations-are-immutable-objects-handled-by-a-visitor)). Nor is it used for a value without inner state, for which an immutable plain object is simpler, or for a "service" with a single method and no lifecycle, which is a function.[^POS-36003] The interface for adapters is also defined in one layer and implemented in another. For such an interface, there are stricter rules about its place, which the next section explains.

**These mistakes undo it:**

- The function that creates the service returns the type of the class, and not the interface.[^POS-41562]
- The class has a method that isn't in the interface.[^POS-51896] Code that uses the service can't see this method, and the method misleads whoever maintains the class.
- A public entry point exports the class without one of the two reasons above. A single such export is enough for others to create an instance, or to test for the class.

## An inner layer defines an interface that outer layers implement

When a contract is emitted, the framework writes `contract.d.ts`, and has to call something that differs between SQL and MongoDB. It can't import the families, because the framework imports from no other domain. So the framework defines an interface, each family implements it, and the framework calls the implementation without importing it:[^POS-77339]

```mermaid
flowchart BT
  C["Framework, layer tooling: calls the interface"] --> I["Framework, layer core: defines the interface"]
  S["SQL family: implements it"] --> I
  M["MongoDB family: implements it"] --> I
```

An arrow means "imports from". All arrows lead to the interface, so there is no circle. Such an interface is known as a *service provider interface*, or SPI.

The interface stands in the innermost layer that has all types which it names.[^POS-18041] One might look for it near its implementations, but they have no influence on its place. Here, this layer is `core`. The interface names types from there, so it can't stand further in ([ADR 185](../../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)).

**It is used** if code has to call something that is implemented further out, and if there is more than one implementation, for example one for each family or target.[^POS-26043] The interface for adapters is of this kind, too. It is the one for behavior that differs between databases.

**It isn't used** if the framework can describe the variation itself, as methods of a base class that a target fills in.[^POS-90400] An interface that only avoids this is one abstraction too many. It is also not used if there is one implementation, and no second one is plausible. Such an interface is only an ordinary type under a wrong name.

**This mistake undoes it:** the interface names a type that only one implementation needs. Then every other implementation has to know this type, too. So each type in the interface should be one that the caller uses.[^POS-63057]

## Migration operations are immutable objects, handled by a visitor

`migration plan` works out which operations a migration needs, such as creating a table ([Migrations](../migrations.md)). It first describes each by an object. From this object, Prisma ORM makes the line in `migration.ts`, and also the finished operation in `ops.json`, with its SQL and its checks. There are many kinds of operations: create a table, add a column, drop an index. If a kind is added to a target and one of these parts of the code is forgotten, nobody might notice until production.

So each kind is a small class. A *visitor* is an interface with one method for each kind that the target has.[^POS-12690] Code that has to treat each kind in its own way implements the visitor. In simplified form:

```ts
abstract class OperationNode {
  abstract readonly factoryName: string;
  abstract accept<R>(visitor: OperationVisitor<R>): R;
}

export class CreateTable extends OperationNode {
  readonly factoryName = 'createTable' as const;
  constructor(readonly table: string) {
    super();
    Object.freeze(this);
  }
  accept<R>(visitor: OperationVisitor<R>): R {
    return visitor.createTable(this);
  }
}

export interface OperationVisitor<R> {
  createTable(node: CreateTable): R;
  // one method for each further kind
}
```

If the target gets a further kind, its visitor gets a method, and TypeScript reports an error wherever code implements the visitor without this method.[^POS-85766] With a `switch` in each place, the compiler couldn't say which of them lacks a case. The visitor and the set of classes belong to the target.[^POS-57720] An extension can add kinds that the target doesn't know, and these are handled [in another way](#each-target-adds-its-own-kinds-of-operations-which-share-one-interface) ([ADR 195](../../../architecture%20docs/adrs/ADR%20195%20-%20Planner%20IR%20with%20two%20renderers.md)).

Each object is frozen when it is created.[^POS-17544] So whoever has gone through the objects can rely on them afterwards. The field `factoryName` is for code that wants to recognize a single operation without a visitor. In a tree, this field is called `kind`.[^POS-87622] Trees are built in the same way: their nodes are such objects, as in the filters of a query for MongoDB. A tree can also have a *rewriter*, which returns a changed copy.[^POS-91831]

**It is used** for data with more than two kinds, which several parts of the code treat in their own way.[^POS-60661] It suits data that is written to JSON, and data to which targets add kinds.

**It isn't used** in these cases:

- **For services.** They have a lifecycle and hide their class.
- **For a single value** whose kind nobody has to tell apart. An interface and a frozen object are enough.
- **If only one part of the code goes through the data.** Plain objects and one `switch` are easier to read.
- **Where a very large number of objects is created in a tight loop.** An instance of a class costs more than a plain object. Whether this matters is measured first.

**These mistakes undo it:** a constructor forgets to freeze the object, or the abstract base is offered to code that only reads the objects. Such code sees the framework's interface, and for trees also the concrete classes.[^POS-69311] The base of a family is exported so that targets can extend it.

## Each target adds its own kinds of operations, which share one interface

PostgreSQL has an operation for `CREATE EXTENSION`. MongoDB doesn't need it, and shouldn't have to pretend to have one. But the framework has to go through the operations of every target, for example to show them, without knowing all their kinds.[^POS-17955]

Such data is therefore defined on up to three levels:[^POS-44201]

- **The framework** has an interface that every kind satisfies. An operation has, among other things, a label and a class such as "destructive", and it can turn itself into the finished operation and into TypeScript.[^POS-33123] So the framework, and also a target that doesn't know an extension's operation, can leave this to the operation.
- **The family** extends this for its kind of storage, such as tables, where it has something to add.
- **The target** has the concrete classes, also for kinds that no other target has.

Each part of Prisma ORM uses the level that it knows.[^POS-83720] The contract in memory is defined in this way, too: a policy for row-level security, for example, is a kind that only PostgreSQL has ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)). Decision records call the structure the *three-layer IR*, but these levels aren't the layers by which packages are ordered.

**It is used** if data is needed on several of these levels, and if targets have to add kinds that the framework can't foresee.

**It isn't used** in these cases:

- **All targets of a family have the same form.** An example is the plan of a query. Each family has its own form of it, and no target adds to this form[^POS-60340] ([Plan](../../glossary.md#plan) in the glossary).
- **A type exists only in the framework, or never leaves a target.** The other levels would be empty.
- **Behavior differs, and not the form of data.** An adapter is for that.
- **For services.** With three levels, they would be more complicated than they need to be.

**These mistakes undo it:**

- The framework's interface gets a field that only one target needs, so that code can be shared. The framework has then learned about a target. The interface is kept small for this reason.[^POS-61820]
- A family's level adds nothing. It is then left out.[^POS-44180]

It is no mistake if a kind exists on one target only. It still satisfies the framework's interface, so nothing has to treat it as a special case.[^POS-86193]

## `ops.json` and `contract.json` are authoritative, and not the objects in memory

`ops.json` is written by one process, and some time later another one reads it and runs the operations. In between, people review it, compare two versions in Git, or search it when something has gone wrong, and a hash is computed from it. None of this works with objects in memory. So people review the JSON, the hash is computed from it, and `db migrate` runs what it says[^POS-52617][^POS-28733] ([ADR 192](../../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)). The contract works in the same way: `contract.json` is what other tools read[^POS-26203] ([ADR 097](../../../architecture%20docs/adrs/ADR%20097%20-%20Tooling%20runs%20on%20canonical%20JSON%20only.md)).

What is written has to be complete, so that the reader needs nothing else. `ops.json` therefore doesn't contain the objects from which `migration plan` has started, but the finished result.[^POS-27063] For SQL, this is the text of each statement with its parameters, which only has to be sent.

If the code that reads the file works with classes, the JSON and the classes have the same form.[^POS-73219] This is true of the contract, and of the commands for MongoDB in `ops.json`. When the file is read, it is checked, and the code behind this check relies on the objects.[^POS-68869] As a rule, each field of a class is then a plain value that JSON can express, and can't be changed.[^POS-19283] There are two exceptions, one to the plain values and one to the same form:

- **A command for MongoDB can contain values that JSON can't express,** such as a date or an `ObjectId`. In the file, these stand as *Extended JSON*, MongoDB's own notation for them ([ADR 188](../../../architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md)).
- **In a contract, a target may add fields that it needs only while it works with the contract.** The code that writes the file leaves them out.

**It is used** if data is kept from one process to the next, if it must be possible to reproduce or audit it, or if people review it.[^POS-44222]

**It isn't used** for values that are never stored, for configuration in which nothing has several kinds, and for services. Nor is it used for data that is needed very often and quickly, or that has to be a `Map`, a `Set` or a `Date`. Such data gets a separate form for storage, and the two forms are accepted on purpose.[^POS-99263]

**These mistakes undo it:**

- **A field contains a `Map`, a `Set`, a `Date` or a function,** apart from the exceptions above. This gives no error, but what is read back is something else: a date is then a text, and a map is empty.
- **A class needs a `toJSON()` of its own.** This shows that the two forms have become different. The difference has to be resolved, and the method only hides it.[^POS-51082]
- **A hash is computed from the objects in memory.**[^POS-28733] They can differ from one version of Node.js to the next.
- **Objects are created from JSON that nobody has checked.**[^POS-68869] Each renamed field and each difference between versions then gets into them.

## Extensions add their types to Prisma ORM by declaration merging

An extension can add methods to the ORM client. The one for pgvector gives each model with a vector field a method that finds the nearest rows. The ORM client computes the types of these methods, and needs pgvector's for this, although it doesn't depend on that package. The application shouldn't have to name them either.

For this, TypeScript has *declaration merging*. A package closer to the core declares an interface, the *registry*, and others add entries to it with `declare module`.[^POS-74807] The ORM client computes its types from all entries ([ADR 272](../../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).

The entries of all packages that a program loads come together. So as soon as one file imports pgvector, TypeScript knows its entries in the whole program, even for a client that was created without pgvector.

**It is used** if all of this is true:

- A computation in another package needs the types, and the application can't pass them as a type argument.
- An entry has an effect only with data that its own package brings, such as fields with its codecs, or that every contract for its target has. Otherwise, methods would appear in applications that don't use the package.[^POS-66645]
- The entry can stand in a module that every program loads which needs it, such as the entry point of the package.[^POS-13751]

**It isn't used** in these cases:

- **The types belong to the contract.** They are in `contract.d.ts`, which mustn't load anything for a single way to write queries.[^POS-29749]
- **A type argument can carry them,** above all one that TypeScript infers.
- **Two packages could use the same key for different things.** So a key contains the name of its owner, as in `pgvector/nearest`.[^POS-99872] Kinds of indexes have no such registry:[^POS-24396] a contract would otherwise offer those of every loaded package ([ADR 210](../../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).

The registry stands in the innermost package on which both sides can depend,[^POS-52464] like an interface that is implemented further out. If an entry also has behavior, this carries the same key, and two with one key are refused.[^POS-86838]

**These mistakes undo it:** the registry stands where a package that contributes to it can't depend on it, or an entry stands in a module that only some programs load. In the second case, the types are missing there, without any error. This also happens with a library that uses the types only inside its functions: its declaration file doesn't import the module, so an application that loads only this library has no entries. How a registry is written in TypeScript is described in [TypeScript and Architecture Patterns](../../../reference/typescript-patterns.md#registries-that-packages-extend).
