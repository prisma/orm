---
type: Subject Page
title: "Packages and layering"
description: "Which packages there are, also for extensions: what they are called, contain, declare and export, what they may import, and why. Also the structures that recur in the code, with when to use each and when not: interfaces that a higher layer implements, services behind an interface and a factory, trees of frozen classes with a visitor, trees on three levels, JSON as the canonical form, and registries of types. For example: packages contain ES modules only. At which level a package is released belongs to \"Versions and support\"."
x-belongs-to: /design/overview.md
---

# Packages and layering

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Prisma ORM is divided into many packages, and where a package stands decides what it may import. This page explains the design. The rules in full, with the folder tree, stand in [Package Layering](../../architecture%20docs/Package-Layering.md), the reasons in [ADR 140](../../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md), and how packages are named in [Package Naming Conventions](../../reference/Package%20Naming%20Conventions.md). The second half of the page describes [structures that recur in the code](#structures-that-recur-in-the-code).

## The design

Suppose that a package for SQL databases imports a type from a package for MongoDB. This is forbidden. Otherwise, a change for MongoDB could break SQL, and nobody could work on one of the two without knowing the other.

Every package has a place on three independent axes:

- **The domain** says to which part of the product it belongs: the framework, which knows no database, one of the families, such as SQL, the targets, or the extensions.
- **The layer** says how far it is from the core. From the core outwards, there are core, authoring, tooling, lanes, runtime and adapters. A *lane* is a way to write a query, such as the query builder.
- **The [plane](../glossary.md#plane)** says in which phase it works. The *control plane* authors and emits contracts, and plans and runs migrations. The *execution plane* builds and runs queries. The *shared plane* has what both need. Folders and `architecture.config.json` call the first two `migration` and `runtime`.

**An import has to be allowed on all three axes.** Take `@internal/sql-builder`, the SQL query builder. It is in the domain SQL, the layer lanes and the execution plane:

| It wants to import | Allowed? |
| --- | --- |
| The tree of a SQL query, from the same layer | Yes |
| The SQL runtime | No. Same domain and plane, but a layer further out |
| The TypeScript builder for SQL contracts | No. Same domain, and a layer closer to the core, but in the control plane |
| The query builder for MongoDB | No. Another family |

**Why:** when contracts, queries and the ORM stood in one package, a change to one could break any other, and the runtime was tied to SQL. The grid turns the principle [Thin core, fat targets](../principles.md#thin-core-fat-targets-the-core-stays-small-and-what-is-specific-to-a-database-is-in-its-target) into something that can be checked. It stops accidental dependencies before they merge, prevents cycles, and limits how far a change reaches. It also gives a new family a shape to copy: MongoDB was added beside SQL without touching SQL's packages. Families repeat some patterns instead of sharing code across this boundary, and that duplication is accepted.

### What may import what

- **The framework imports no other domain.** A family imports only the framework, and never another family. Targets import the framework and the families. Extensions may import from any domain.
- **A layer imports only itself and layers closer to the core,** and never one further out. So dependencies point one way, as in Clean Architecture. Extensions have no order of layers.
- **The packages of one database are ordered, too:** each imports only those that come before it, so its target, adapter and driver, and the *facade*, which an application installs and which puts them together, stay separate, and an application can replace one of them ([Databases](databases.md#the-design) says what each does). They stand in one folder ([ADR 278](../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md)).
- **The control plane and the execution plane never import each other's code.** They communicate through artifacts: the execution plane reads what the control plane produces, such as `contract.json`. The shared plane imports neither. A package that belongs to both has an entry point for each, and no module that mixes them. The config imports the entry points of the control plane, so emitting a contract loads no code of the runtime.
- **Examples, integration tests and scripts have no layer.** They use many layers, so the rules don't bind them.

### Where shared code goes

- **Code that several layers share lives at or below every layer that uses it.** If there is no such layer, the shape is wrong.
- **What families share goes to the framework only if it is an affordance,** something that every family fills in, such as an interface or a base class. Otherwise, the coupling has to be redesigned. One class is an exception, `AsyncIterableResult`, whose constructor opens and closes what a layer needs for its rows ([ADR 366](../../architecture%20docs/adrs/ADR%20366%20-%20A%20layer%20opens%20what%20a%20query%20needs%20on%20the%20first%20read%20of%20its%20rows.md)). It is no precedent: the rule holds for all other code.
- **Code that several targets share only so that they can reuse it is no affordance,** and stays out of the framework. If it depends on no database and no family, it stands beside the targets; if only one family can use it, it belongs to that family ([ADR 314](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md)).
- **No package is called "utils".** A package that everyone imports needs a scope that says what it is for.

### What a package exports

Exports are curated, have no side effects, and stand in named entry points for each module. So only imported components end up in a bundle, and the public interface stays the same when code moves inside. A *barrel file*, which only gathers exports of others, hides what a package really uses. The published name is the only import specifier, and the folders are for people and for the checks. The name of a family's package begins with its family, that of a database's package names its role and the database, and layers generally don't appear in names. Types are named with the words that the team uses when it speaks, also if two names then don't look alike.

As a rule, what a package offers in public are types, and not the identity of its classes. The nodes of a tree are the exception. A public interface that is Generally Available and gets a successor goes on working, marked as deprecated, until the next major version. Internal code, and anything below that level, is changed outright, without a layer that keeps the old form alive. An exception is the old name of a function that moves up a level ([Versions and support](../../oss/versioning.md#a-function-can-be-below-its-packages-level)).

## Structures that recur in the code

Some structures recur in the code of every subject. This section explains each of them: what problem it solves, when it is used, and when it isn't. A decision record (ADR) has a choice that was made once, and this section has the shapes that recur because of such choices.

A structure belongs here if all of this is true:

- **It has at least two adopters in the code,** or a second one is committed. A shape that occurs once stays in its ADR. Wait for the second instance.
- **It crosses subsystems.** One that fits inside a single subsystem belongs to the page of its subject.
- **It is about structure,** and not about tactics such as which library to use, which belong to the rules for agents and contributors.

| You have this situation | Use |
| --- | --- |
| Code calls something that is implemented further from the core, and importing it would make a cycle | [An interface at the lowest place that can name its types](#an-interface-that-is-implemented-further-out) |
| Shared code needs behavior that differs by target | [An adapter](databases.md#how-the-framework-gets-behavior-that-only-a-target-knows) |
| A feature that not every database has | [A capability](databases.md#how-a-feature-that-not-every-database-has-is-used) |
| A service with state, such as a registry, a runtime, an adapter or a driver | [An interface and a factory function](#a-service-with-state-interface-and-factory-function) |
| A tree with many kinds of nodes and several consumers, each of which must notice a new kind | [Frozen classes and a visitor](#a-tree-of-many-kinds-frozen-classes-and-a-visitor) |
| Such a tree crosses from the framework to a target, and targets add kinds of their own | [Three levels](#one-tree-on-three-levels-framework-family-and-target) |
| Data that one process writes and another reads | [JSON as the canonical form](#data-that-outlives-a-process-json-is-canonical) |
| A package contributes types that a computation in another package has to see | [A registry that packages extend](#types-that-a-package-contributes-a-registry-that-packages-extend) |
| Code deep inside a contract build has advice for the user | [One place that collects warnings](errors.md#warnings-while-a-contract-is-built) |

### An interface that is implemented further out

The framework's emitter has to call something that SQL does in one way and MongoDB in another. It can't import the families, because the framework imports no other domain. So the framework declares an interface in its own layer, each family implements it, and the framework calls it without ever knowing who does. Such an interface is called an SPI, a service provider interface. Imports still flow in one direction: caller and implementer both import the interface.

**It lives in the package closest to the core that can still name its types** ([ADR 185](../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md)). In that example, this is the framework's core layer. If it lives further out, with its implementers, the caller has to import outwards. If it lives further in, the interface itself has to import outwards, to name its own types.

**Use one** when all of this is true: code has to call something further from the core, more than one implementer exists, such as one for each family or target, and the variation can't be a method of a class that the framework owns.

**Don't use one** in these cases:

- **The framework can model the variation itself,** as an abstract method of a class. Prefer that. An SPI that is declared only to avoid extending a class is over-abstraction.
- **There is exactly one implementer, and no plausible second one.** Such an SPI is a misnamed concrete type.
- **The variation is the behavior of a target.** That is what an [adapter](databases.md#how-the-framework-gets-behavior-that-only-a-target-knows) is for, which is an SPI with a stronger naming convention.

**Take care** that no type which only implementers need gets into the interface, because every implementer then has to know it. Whatever it names should be something that the caller uses. An SPI can also be a visitor: the migration runner depends on a visitor interface, and the adapter implements it, so the runner never imports the driver ([ADR 198](../../architecture%20docs/adrs/ADR%20198%20-%20Runner%20decoupled%20from%20driver%20via%20visitor%20SPIs.md)).

### A service with state: interface and factory function

Somebody who uses a `Runtime` calls its methods. They never see the class behind it, never construct it, and never test for it with `instanceof`. The package exports the interface and a function that creates one:

```ts
// what consumers see
export interface Runtime {
  query<Row>(plan: Plan<Row>): AsyncIterable<Row>;
  close(): Promise<void>;
}

// the class stays private to the package
class RuntimeImpl implements Runtime { /* … */ }

// the only way to get one; it returns the interface
export function createRuntime(options: RuntimeOptions): Runtime {
  return new RuntimeImpl(options);
}
```

So a consumer can't depend on the internal state, and the implementation can be exchanged: a test implements the interface and doesn't subclass anything.

**Use it** for a stateful service with a lifecycle, such as a registry, a runtime, an adapter, a driver or a connection pool, whose users hold it without looking inside.

**Don't use it** in these cases:

- **Nodes of a tree that are dispatched by kind and written to JSON.** Services hide their classes; the nodes of a tree *are* their classes.
- **Values without internal state.** A frozen plain object with an exported type is simpler.
- **A "service" with one method and no lifecycle.** That is a function.

**An adapter is both an SPI and a service,** and both rules apply. Where its interface lives follows from the section above, and that it is created by a function and keeps its class private follows from this one.

**Take care** of three things. The factory's return type is the interface. A method on the class that isn't on the interface is invisible to its users, and a trap for whoever maintains it. And one re-export of the class from a public entry point lets others construct it or test for it.

Two cases are exceptions. A class that another package has to extend is exported for that alone, and never to depend on it as a type ([ADR 230](../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)). And a class with private properties that is part of an exported type has to be exported by name, because TypeScript refuses it otherwise ([TypeScript and Architecture Patterns](../../reference/typescript-patterns.md#exception-classes-with-private-properties-in-exported-types)).

### A tree of many kinds: frozen classes and a visitor

The operations of a migration are a tree of kinds: create a table, add a column, drop an index, and one that only PostgreSQL has, create an extension. Several walks consume it: one prints TypeScript, one runs the operations, one compares two sets. When a new kind arrives, every walk has to know it. Forgetting one is a bug that nobody notices until production.

So each kind is a small concrete class, with a literal `kind`, that extends an abstract base. Consumers dispatch through a visitor, which has one method for each kind, instead of through a `switch`:

```ts
abstract class OperationNode {
  abstract readonly kind: string;
  abstract accept<R>(visitor: OperationVisitor<R>): R;
}

export class CreateTable extends OperationNode {
  readonly kind = 'createTable' as const;
  constructor(readonly table: string) {
    super();
    freezeNode(this);
  }
  accept<R>(visitor: OperationVisitor<R>): R {
    return visitor.createTable(this);
  }
}

// AddColumn looks the same

export interface OperationVisitor<R> {
  createTable(node: CreateTable): R;
  addColumn(node: AddColumn): R;
}
```

**A tree with several consumers takes a visitor, so that a new kind is a compile error in every walk that hasn't handled it.** Dispatching with `switch (node.kind)` everywhere works until a new kind lands, and the compiler can't tell which of them need a new case. Each instance is frozen in its constructor. If one could change after it was built, it would no longer round-trip through JSON, and no walk could rely on what an earlier one has seen. The literal `kind` lets a consumer that isn't a visitor recognize a single node, and a tree can also have a rewriter, which returns a changed copy. Why the operations of migrations are classes and not plain objects is in [ADR 193](../../architecture%20docs/adrs/ADR%20193%20-%20Class-flow%20as%20the%20canonical%20migration%20authoring%20strategy.md).

**Use it** when both are true: the tree has more than two kinds, and several distinct walks consume it, such as planning, rendering and comparing. It is worth the more if targets add kinds of their own, and it goes well with a tree that is [written to JSON](#data-that-outlives-a-process-json-is-canonical) and read back.

**Don't use it** in these cases:

- **Stateful services,** as above.
- **A single value that nobody dispatches on.** An interface and a frozen literal are enough.
- **A tree with one consumer,** however many kinds it has. A union of plain objects and a single `switch` are cheaper to read.
- **Structures on a hot path, where allocation dominates.** An instance for each node costs measurably more than a plain object. Measure first.

**Take care** that no constructor forgets to freeze, and don't offer the abstract base to consumers: they see the framework's interface and the union of the concrete classes. The base of a family is exported only so that targets and extensions can extend it for the kinds that they add.

### One tree on three levels: framework, family and target

PostgreSQL needs an operation for `CREATE EXTENSION`. MongoDB doesn't, and shouldn't have to invent an empty one just because PostgreSQL has it. But the framework still has to walk the operations of every target, to hash or to show them, without knowing all kinds ahead of time.

So such a tree is built on three levels. The ADRs call this the *three-layer* IR, but these aren't the layers of the axis above. The **framework** declares an interface that every kind on every target satisfies, for operations their name, their class and a label. The **family** extends it for its model of persistence. The **target** has the concrete classes, also for kinds that nobody else has. It is the only layer that knows its full set. Consumers dispatch through the level that they know. The contract, the schemas that are compared, and the operations of migrations are built this way ([Data Contract](../../architecture%20docs/subsystems/1.%20Data%20Contract.md#in-memory-representation-polymorphic-ir-class-hierarchy), [ADR 195](../../architecture%20docs/adrs/ADR%20195%20-%20Planner%20IR%20with%20two%20renderers.md), [ADR 225](../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).

**Use it** when both are true: a tree is consumed on several levels, and targets have to extend its kinds.

**Don't use it** in these cases:

- **Every target produces the same shape.** The [plan](queries.md#a-plan-has-two-levels) is the example: each family has its own, every target of the family lowers into it, and none extends it ([ADR 011](../../architecture%20docs/adrs/ADR%20011%20-%20Unified%20Plan%20Model.md)).
- **Types that only the framework has, or that never leave a target.** The other levels would add nothing.
- **Services.** And if what varies is behavior and not the shape of data, it is an [adapter](databases.md#how-the-framework-gets-behavior-that-only-a-target-knows).

**Take care** in three ways:

- **Don't lift a concept of one target into the framework to share code.** A field in the framework's interface that only one target uses means that the framework has learned about a target. Keep the interface minimal.
- **Drop the family level where it adds nothing.**
- **A kind that only one target has is expected,** and no violation. It still satisfies the framework's interface, so that nothing has to treat it as a special case.

### Data that outlives a process: JSON is canonical

A migration emits `ops.json`. Some time later, another process reads the file and runs the operations. In between, somebody reviews it, compares versions, searches it during an incident, and a tool hashes it. None of this works if the canonical form is a tree of class instances. So the JSON is what counts: the bytes that the runner reads, that the hash covers, and that a person reviews ([ADR 192](../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md), [ADR 097](../../architecture%20docs/adrs/ADR%20097%20-%20Tooling%20runs%20on%20canonical%20JSON%20only.md)).

In memory, code walks classes, and the two forms have **the same shape**: each field is a plain readonly value with a stable JSON encoding. What a target adds to its instances only for behavior at run time is the exception, and is left out by the code that writes the file ([Contract Emission](../../architecture%20docs/subsystems/2.%20Contract%20Emitter%20%26%20Types.md#rehydration-via-the-per-target-contractserializer-spi)). When a file is read, it is validated at the boundary, and the code inside trusts the instances. Identity is computed from the canonical JSON, and never from the instances themselves. For a contract, this JSON is made from the contract that was loaded, and not taken from the bytes of the file, so spaces or the order of keys in a file don't matter.

**Use it** when one of these is true: data persists across processes, it has to be reproduced, attested or audited, or people review it.

**Don't use it** in these cases:

- **Values that never persist.** A frozen plain object is enough.
- **Configuration without kinds to dispatch on.** A typed record is simpler than classes.
- **Structures on a hot path, or that need a `Map`, a `Set` or a `Date`.** Model the persistent form separately, and accept two shapes on purpose.
- **Services.**

**Take care** in four ways:

- **A `Map`, a `Set`, a `Date` or a method in a field silently round-trips wrong:** a date comes back as text, and a map as `{}`.
- **A class that needs a `toJSON()` of its own shows that the two shapes have diverged.** This has to be resolved, and not covered up by the method.
- **Don't hash what is in memory,** because it can differ between versions of the runtime.
- **Don't build instances from JSON that nobody validated.** They inherit every renamed field and every mismatch of versions.

### Types that a package contributes: a registry that packages extend

The PostgreSQL target gives every model with a full-text index a search method, and pgvector gives every model with a vector field one that finds the nearest rows. The ORM client computes the types of these *collection methods*, and the application writes no type argument for it.

This works by *module augmentation*: a package closer to the core declares an interface, the registry, and others add entries to it with `declare module`. So the types that a package contributes reach a generic computation in another package, without the application naming them ([ADR 272](../../architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md)).

**Use it** if all of this is true:

- A computation in another package has to see the types, and the application can't pass them as a type argument.
- The contribution takes effect only for data that its own package introduces, such as fields with its codecs, or that every contract of its target has. Then loading one that a contract doesn't use is harmless. Otherwise, entries would show up in programs that never installed the package.
- The extension of the interface can stand in a module that every program which needs it already loads, such as the package's entry point.

**Don't use it** in these cases:

- **The types belong to the contract.** They travel in `contract.d.ts`, which must not load a registration for one query interface.
- **A type argument can carry the contribution.** Prefer an inferred one.
- **Two packages could register one key with different meanings.** The registry is global to a program, and the entries of every loaded package merge. So a key names its owner, such as `pgvector/nearest`. Index types have no such registry for this reason ([ADR 210](../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)).

**Take care** in two ways:

- **The registry stands in the package closest to the core on which both sides can depend,** as an [interface that is implemented further out](#an-interface-that-is-implemented-further-out) does. If a contributor can't depend on it, the contribution splits across packages, and a program that loads only one of them doesn't see it.
- **Behavior that belongs to an entry carries the same key,** and two with one key are refused.

How such a registry is written in TypeScript, and which mistakes leave it silently empty, is in [TypeScript and Architecture Patterns](../../reference/typescript-patterns.md#registries-that-packages-extend).

## More rules

- **What we publish is named `@prisma/orm-*`** ([ADR 242](../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md)). For a package from somebody else, we recommend `prisma-orm-<name>` ([ADR 308](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md)).
- **Our packages name each other as peer dependencies,** so that an application has one copy of each ([ADR 329](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 140: Package Layering & Target-Family Namespacing](../../architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20%26%20Target-Family%20Namespacing.md): Each package has a domain, a layer and a plane, and these decide what it may import. The framework imports no other domain, and no family another. A layer imports only itself and layers closer to the core. Migration and runtime code never import each other. Under `3-targets`, folder numbers give the order. CI doesn't check the domain rules between packages.
- [ADR 153: Extension Package Naming Convention](../../architecture%20docs/adrs/ADR%20153%20-%20Extension%20Package%20Naming%20Convention.md): Inside this repository, the private package of an extension is always named `@internal/extension-<name>`, such as `@internal/extension-pgvector`, and never `ext-<name>`. The names under which Prisma publishes extensions are in ADR 242, and those of community packages in ADR 308.
- [ADR 185: SPI types live at the lowest consuming layer](../../architecture%20docs/adrs/ADR%20185%20-%20SPI%20types%20live%20at%20the%20lowest%20consuming%20layer.md): An interface that the framework calls and each family or target implements is defined once, in the lowest layer that has the types it needs. Its place doesn't depend on who implements it. So `EmissionSpi`, which family emitters implement, stands in `@internal/framework-components/emission`, in the core layer, and `@internal/contract` depends on no framework package.
- [ADR 242: Public npm surface: single `@prisma` scope with consolidated publish packages](../../architecture%20docs/adrs/ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md): All published packages are `@prisma/orm-*`: facades, extensions, library integrations, and the platform packages they are built on. All others are private. Each module is published from one package, and others re-export it, never bundle a copy. Application code imports from the facade and extensions, with two exceptions in the config. No package of this repository publishes a command: the `prisma` command runs ours.
- [ADR 278: Each database's packages live in one folder](../../architecture%20docs/adrs/ADR%20278%20-%20Each%20database%27s%20packages%20live%20in%20one%20folder.md): The target, adapter, driver, test kit and facade of a database are packages in `packages/3-targets/<db>/`. Their folders are numbered, and a package imports only from lower numbers, which CI checks. Code shared by several databases stands in `0-shared/`. MariaDB stands inside `mysql/`. Extension packs stay in `packages/3-extensions/`, also if they work with only one database.
- [ADR 308: Community packages are named `prisma-orm-<name>`](../../architecture%20docs/adrs/ADR%20308%20-%20Community%20packages%20are%20named%20prisma-orm-name.md): A package for Prisma 8 that somebody else publishes is named `prisma-orm-<name>`, or `@scope/prisma-orm-<name>`, whatever it adds, and lists the keyword `prisma-orm-extension`. The name has no word for the kind of package. Tools find packages by the keyword. The name is only a recommendation, but `prisma orm init --target` refuses an unknown package without the keyword.
- [ADR 313: Postgres extension packs are published by tier](../../architecture%20docs/adrs/ADR%20313%20-%20Postgres%20extension%20packs%20are%20published%20by%20tier.md): Packs for the extensions that PostgreSQL ships and marks as trusted, such as `citext`, share one package, `@prisma/orm-postgres-contrib`, with entry points for each. Those for its other extensions share a second package. Each third-party extension, such as pgvector, has its own package. Once published, a pack never moves to another package.
- [ADR 314: Code shared by several targets' type implementations lives in one package](../../architecture%20docs/adrs/ADR%20314%20-%20Code%20shared%20by%20several%20targets%27%20type%20implementations%20lives%20in%20one%20package.md): Value logic that the types of several databases use, such as finding `Temporal` or checking decimal text, lives in `@internal/type-implementations`, in `packages/3-targets/0-shared/`. It depends on no database and no family, and holds no codec classes, SQL or errors: each target keeps its own. It is published inside `@prisma/orm-framework`, so that a process has one copy.
- [ADR 329: An application lists the platform packages, and our packages name each other as peers](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md): Our packages name each other as peer dependencies, never as ordinary ones, and the application lists them all, so that it has one copy of each. `prisma orm init` writes the lines. An extension names the platform packages, not a facade, except Supabase's. The engine of the `prisma` tool isn't listed. The tool refuses ORM commands if its copy of our packages isn't the application's.
- [ADR 345: A package publishes what someone outside it uses, and only a facade passes on another package's names](../../architecture%20docs/adrs/ADR%20345%20-%20A%20package%20publishes%20what%20someone%20outside%20it%20uses%2C%20and%20only%20a%20facade%20passes%20on%20another%20package%27s%20names.md): A package at General Availability publishes a path or name only if generated files, applications, our documentation or another package or product of ours use it, or a published signature names it. Only a facade re-exports names of our other packages. Exceptions need a listed reason, and `pnpm lint:deps` checks this. No published name contains "internal".

**Undivided Page**

- [Package Layering & Naming Conventions](../../architecture%20docs/Package-Layering.md): Decides which package may import which, by domain, layer and plane, how internal packages are named, and what to register for a new one. Explains the folder tree under `packages/`, which package stands where, and how `pnpm lint:deps` checks imports. ADR 140 is newer where the two differ, for example on what targets may import.
- [Repo Map & Layering](../../onboarding/Repo-Map-and-Layering.md): It decides how the source files of a database's packages divide into the migration, runtime and shared planes, where code goes that several databases share, and how a new target package is registered. It explains how `pnpm lint:deps` checks this, and why the registered globs may not overlap. ADR 140 forbids some imports that it allows, such as from shared code.
- [Extension Packs — Naming and Layout Conventions](../../reference/Extension-Packs-Naming-and-Layout.md): Decides how the private packages of extensions are named, where they stand in the repository, and what they may import. Explains the source folders, the entry points and the entries in `architecture.config.json` that a new extension needs. What it says of entry points is partly out of date.
- [Package Naming Conventions](../../reference/Package%20Naming%20Conventions.md): Decides which scope a package has (`@prisma`, `@internal` or `@repo`), how packages of each kind are named, and that only what stands in `packages/9-public/` is published. Explains the folders, how packages list each other in the workspace, and which checks enforce this. ADR 242 decides the published packages.

**Pages of other subjects that concern this one**

- [ADR 015: ORM as an optional extension over the SQL query builder](../../architecture%20docs/adrs/ADR%20015%20-%20ORM%20as%20Optional%20Extension.md) (Queries): The ORM client is its own package above the SQL family, and no package of the family depends on it. It builds the same relational AST as the SQL query builder and writes no SQL. The builder has no models, relations or includes. Applications can use the builder or raw SQL alone, but the database packages always bundle the ORM.
- [ADR 163: Provider-invoked source interpretation packages](../../architecture%20docs/adrs/ADR%20163%20-%20Provider-invoked%20source%20interpretation%20packages.md) (Data contract): Code that parses and interprets one way of writing a contract, such as the Prisma schema language, stands in an authoring package of its own, which the contract's provider calls. The interpreter reads no files or config and returns structured diagnostics. The command line only calls `contract.source.load()` and never imports such a package, so new sources need no change there.
- [ADR 219: Database driver coupling: framework owns user-facing types; driver is a single-major peer dependency](../../architecture%20docs/adrs/ADR%20219%20-%20Database%20driver%20coupling%20-%20framework%20owns%20user-facing%20types%20and%20driver%20is%20a%20single-major%20peer%20dependency.md) (Databases): The application installs the database driver, such as `pg` or `mongodb`, as a peer dependency, and we support one major version at a time. A new major is a breaking release of ours. We re-export driver classes that users exchange with us, such as `ObjectId`, without wrapping them, and build no published type from the driver's option types.
- [ADR 222: Version support policy](../../architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) (Versions and support): The oldest supported version of a runtime, database or TypeScript is one that our tests run against. From release 8.0, it rises only in a new major version, or once its maker no longer supports it. The record lists all minimums, and where tests miss them. Deno isn't supported, and packages contain ES modules only. TypeScript is the only optional peer dependency that a package may declare.
- [ADR 324: Generated files import from the module the facade names](../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md) (Data contract): The config names the module from which `contract.d.ts` imports its types, and the one for migration files. The facade's `defineConfig` sets both, also in a facade from another author. If a name is missing, the command stops and writes nothing. Nothing is read from `package.json` or a list of packages. Each target, adapter and extension states an importable module for its types.
- [ADR 328: A library integration uses only published entrypoints, and its models live in the application's contract](../../architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md) (Extensions): A package that connects an outside library, such as `@prisma/orm-better-auth`, imports only packages that Prisma publishes, as exact peer dependencies. The library's tables are models in the application's own contract, not in a contract space. The package reports missing models, and adds them to the Prisma schema only when the developer asks. It never changes the database's tables.
- [ADR 366: A layer opens what a query needs on the first read of its rows](../../architecture%20docs/adrs/ADR%20366%20-%20A%20layer%20opens%20what%20a%20query%20needs%20on%20the%20first%20read%20of%20its%20rows.md) (Runtime and middleware): A result of Prisma ORM is made with a function that gets its rows, and the function runs on the first read: `new AsyncIterableResult(() => rows)`. An awaited result takes all rows at once. What a layer opens for the rows, such as a connection, it opens in that function. If it has to be closed, that happens once, and the layer learns how the reading ended. A generator, which gives row by row, is the special case and has a name of its own.

<!-- recall:end -->
