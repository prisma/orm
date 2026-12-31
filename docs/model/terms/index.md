# Term

* [TRM-725680: `db verify`](TRM-725680-db-verify.md) - `db verify` is the command that checks whether a database satisfies the contract, and changes nothing.
* [TRM-824846: `migration check`](TRM-824846-migration-check.md) - `migration check` is the command that checks whether the migrations in the repository and their graph are sound, and changes nothing.
* [TRM-794178: Activity](TRM-794178-activity.md) - An activity is one act that the middleware of the runtime observes: a statement, a transaction, or an act that a package reports which runs queries for the user, such as a call of the ORM client.
* [TRM-350399: Adapter](TRM-350399-adapter.md) - An adapter is the part of a target that writes statements in the language of the database.
* [TRM-482614: Aggregate root](TRM-482614-aggregate-root.md) - An aggregate root is a model that has a table or collection of its own, is no variant, and is a starting point for queries.
* [TRM-798489: Base](TRM-798489-base.md) - The base of a variant is the model that the variant specializes and whose fields it has, too.
* [TRM-670468: Capability](TRM-670468-capability.md) - A capability is a feature that a version of a database or a connection provides and that a contract can require, such as `RETURNING`.
* [TRM-157563: Cast](TRM-157563-cast.md) - A cast is a conversion that a data type declares for values of another type which it takes, and which is applied to values that are written in a contract source.
* [TRM-500067: Change policy](TRM-500067-change-policy.md) - The change policy of a database says by which strategies it may be changed: `migrate`, `reconcile` or both.
* [TRM-925116: Client](TRM-925116-client.md) - A client is the object with which an application runs its queries, usually called `db`; older documents and the code also call a package that runs queries for the user a client.
* [TRM-617968: Code invariant](TRM-617968-code-invariant.md) - A code invariant is a condition that Prisma ORM's own code assumes, such as that a switch covers every known kind.
* [TRM-685208: Codec](TRM-685208-codec.md) - A codec converts the values of a data type between JavaScript and the database, in both directions.
* [TRM-121741: Collection](TRM-121741-collection.md) - A collection is the object of the ORM client on which the queries for one model are written, such as `db.orm.public.User`.
* [TRM-441832: Contract](TRM-441832-contract.md) - A contract is an agreement between an application and its database that can be checked: it describes the models, how they are stored, and the capabilities that the application requires.
* [TRM-764973: Contract IR](TRM-764973-contract-ir.md) - The Contract IR is the contract in memory, as a tree of objects that never change, with the same content as `contract.json`.
* [TRM-293719: Contract provider](TRM-293719-contract-provider.md) - A contract provider is the part of the config that says where the source of the contract is and in which format it is written.
* [TRM-997488: Contract reference](TRM-997488-contract-reference.md) - A contract reference is what a command accepts where it needs a contract, such as a hash, the name of a ref or the folder of a migration.
* [TRM-839923: Contract signature](TRM-839923-contract-signature.md) - A contract signature is a record in a database that says with which contract one of its contract spaces was last signed.
* [TRM-795438: Contract source](TRM-795438-contract-source.md) - A contract source is the file or files in which a team writes its models, in the Prisma Schema Language or in TypeScript.
* [TRM-358749: Contract space](TRM-358749-contract-space.md) - A contract space is a contract with its migrations and its signature.
* [TRM-161012: Contract store](TRM-161012-contract-store.md) - The contract store is the place in a database that keeps the contracts of the migrations that were run there, one copy for each storage hash.
* [TRM-985250: Control client](TRM-985250-control-client.md) - The control client is the object with which a TypeScript program does the work of the commands on a database.
* [TRM-496231: Control plane](TRM-496231-control-plane.md) - The control plane is the code that works when an application is built or its database is changed: it reads and emits contracts, plans and runs migrations, and verifies databases.
* [TRM-231312: Control policy](TRM-231312-control-policy.md) - A control policy is what a contract says about a table or another object in the database: whether Prisma ORM may change it, and how strictly `db verify` checks it.
* [TRM-478289: Convenience type](TRM-478289-convenience-type.md) - A convenience type is named for what a field means in the application, such as `DateTime`, and stands for one explicit type of the database.
* [TRM-170059: Data invariant](TRM-170059-data-invariant.md) - A data invariant is a change of data, such as a backfill, that a migration performs and declares by name.
* [TRM-797021: Data protection policy](TRM-797021-data-protection-policy.md) - The data protection policy of a database says whether a change to it may lose data or remove row-level security.
* [TRM-744722: Data type](TRM-744722-data-type.md) - A data type is the type of a value that Prisma ORM stores or passes to the database, such as `pg/numeric`.
* [TRM-875015: Database config](TRM-875015-database-config.md) - The database config is the record in which a database keeps the settings that hold for all of it, at present its change policy and its data protection policy.
* [TRM-598056: Dedicated connection](TRM-598056-dedicated-connection.md) - A dedicated connection is one that the application or an extension keeps for certain queries, such as those of one user, until their work is done.
* [TRM-926400: Descriptor](TRM-926400-descriptor.md) - A descriptor is an object that never changes and that says what a part is and what it contributes, so that parts can be put together without running anything.
* [TRM-368257: Discriminator](TRM-368257-discriminator.md) - The discriminator is the field of a base model whose value says which variant a record is.
* [TRM-572191: Drift](TRM-572191-drift.md) - Drift is a difference between a contract and a database, such as one that a change by hand has made.
* [TRM-280450: Driver](TRM-280450-driver.md) - A driver is the part of a target that connects to the database: it wraps a library, such as `pg`, and manages connections and transactions.
* [TRM-288510: Emission](TRM-288510-emission.md) - Emission is the generation of `contract.json` and `contract.d.ts` from the contract in memory.
* [TRM-337281: Enum](TRM-337281-enum.md) - An enum is a list of the values that a field may have, each with a name for the application.
* [TRM-230992: Error code](TRM-230992-error-code.md) - An error code is the name by which programs recognize an error, such as `MIGRATION.HASH_MISMATCH`.
* [TRM-597487: Execution hash](TRM-597487-execution-hash.md) - The execution hash is the hash of the section `execution` of a contract, which says for which fields the client generates the value, and with which generator.
* [TRM-919579: Execution plan](TRM-919579-execution-plan.md) - An execution plan is what the runtime makes from a query plan and the driver sends: the statement in the form that the database receives.
* [TRM-183473: Execution plane](TRM-183473-execution-plane.md) - The execution plane is the code that works while the application runs: it validates the contract, and builds and runs queries.
* [TRM-106329: Explicit type](TRM-106329-explicit-type.md) - An explicit type is a type for a field that fixes both the type of the column and the value that the application reads, such as `TimestamptzJsDate`.
* [TRM-950640: Extension](TRM-950640-extension.md) - An extension is a component that adds features to Prisma ORM, such as data types, operations of a database or behaviour of its own; in the wide sense, it is every part that is built on the public interface of Prisma ORM, such as the support for a database.
* [TRM-207938: Facade](TRM-207938-facade.md) - A facade is the package from which the code of an application imports Prisma ORM, one for each database, such as `@prisma/orm-postgres`.
* [TRM-203565: Family](TRM-203565-family.md) - A family is a group of databases that share their basic characteristics, such as the SQL databases with their tables, columns and joins.
* [TRM-368871: Finalized](TRM-368871-finalized.md) - An activity is finalized when its effects are final, with one of the outcomes committed, rolled back or unknown.
* [TRM-747674: Finding](TRM-747674-finding.md) - A finding is a problem that a command was asked to look for and has found, such as a column that `db verify` misses in a database.
* [TRM-778865: Framework component](TRM-778865-framework-component.md) - A framework component is one of the five kinds of parts that make up a configuration of Prisma ORM: family, target descriptor, adapter, driver and extension.
* [TRM-122342: Generator](TRM-122342-generator.md) - A generator is the part of the client that makes a value which a write leaves out.
* [TRM-545732: Init contribution](TRM-545732-init-contribution.md) - An init contribution is what a facade tells `prisma orm init`: the default export of its entry point `init`, with the first contract, the text of `db.ts` and the drivers of the database.
* [TRM-800054: Instance](TRM-800054-instance.md) - An instance is an object with state that is made from a descriptor while a program runs, usually by its function `create()`.
* [TRM-356904: Interceptor](TRM-356904-interceptor.md) - An interceptor is a hook with which a middleware can change, stop or answer a statement while the runtime runs it, or answer a whole activity of a package.
* [TRM-303803: Ledger](TRM-303803-ledger.md) - The ledger is the log in a database of what has changed it and when.
* [TRM-923714: Library integration](TRM-923714-library-integration.md) - A library integration is a package that lets a library, such as Better Auth, store its data through the client of the application; it is no extension, because it adds nothing to Prisma ORM.
* [TRM-370009: Lifecycle event](TRM-370009-lifecycle-event.md) - A lifecycle event is one of the three hooks that every activity has: `activityStarted`, when the act begins, `activityEnded`, when it ends, and `activityFinalized`, when its effects are final.
* [TRM-408701: Maturity level](TRM-408701-maturity-level.md) - The maturity level of a package or a function says how finished it is: Early Access, Preview, Release Candidate or Generally Available (GA).
* [TRM-732432: Middleware](TRM-732432-middleware.md) - A middleware is an object of hooks that the runtime calls while it runs queries: lifecycle events, which observe, and interceptors, which can change, stop or answer something.
* [TRM-360911: Migrate](TRM-360911-migrate.md) - To migrate means to change a live database along the migration graph, with `prisma db migrate`.
* [TRM-967784: Migration](TRM-967784-migration.md) - A migration is a folder of files with the operations that take a database from one contract to another.
* [TRM-462611: Migration graph](TRM-462611-migration-graph.md) - The migration graph is the graph whose nodes are contracts and whose edges are the migrations between them.
* [TRM-647839: Migration hash](TRM-647839-migration-hash.md) - The migration hash is the hash of the content of a migration, its operations and its manifest, and identifies it.
* [TRM-417418: Migration reference](TRM-417418-migration-reference.md) - A migration reference is what a command accepts where it needs a migration: the folder of the migration or its hash.
* [TRM-742182: Mixin](TRM-742182-mixin.md) - A mixin is a set of members with a name in a Prisma schema, which is written once and can be included in any number of blocks of one kind.
* [TRM-359063: Model](TRM-359063-model.md) - A model describes data whose records have an identity of their own and a lifecycle.
* [TRM-665932: Namespace of a contract](TRM-665932-namespace-of-a-contract.md) - A namespace of a contract is a group of entities, such as models or tables, with names of its own, and a part of the address of each of them.
* [TRM-251527: Namespace of an extension](TRM-251527-namespace-of-an-extension.md) - The namespace of an extension is the unique name that identifies it.
* [TRM-667933: Naming mode](TRM-667933-naming-mode.md) - The naming mode of a database object with SQL text says where its name comes from: it is wire-named if Prisma ORM derives the name, and exact-named if the author states it.
* [TRM-782402: Native enum](TRM-782402-native-enum.md) - A native enum is a type of PostgreSQL's own whose values are a fixed list.
* [TRM-443071: ORM client](TRM-443071-orm-client.md) - The ORM client is the part of Prisma ORM in which a query is written with models and relations, and which can run several statements for one call.
* [TRM-622491: Owner](TRM-622491-owner.md) - The owner of a model is the model inside whose records it is stored; `owner` in the contract names it.
* [TRM-834483: Plan](TRM-834483-plan.md) - A plan is what Prisma ORM writes down before it runs a query or changes the schema: the one statement of a query, or the operations that change a database.
* [TRM-634160: Plane](TRM-634160-plane.md) - A plane is one of the three parts into which code is divided by when it runs: the control plane, the execution plane and the shared plane.
* [TRM-160485: Planner](TRM-160485-planner.md) - The planner is the part of a target that works out which operations are necessary to change a database.
* [TRM-633409: Platform package](TRM-633409-platform-package.md) - A platform package is one of the packages on which authors of extensions build: the framework, the toolchain, the families and the targets.
* [TRM-394053: Prisma contract space](TRM-394053-prisma-contract-space.md) - The Prisma contract space is the contract space, named `_prisma`, for the tables that Prisma ORM keeps for itself in a database.
* [TRM-766675: Profile hash](TRM-766675-profile-hash.md) - The profile hash is the hash of the sorted list of the capabilities that a contract requires.
* [TRM-300111: Query builder](TRM-300111-query-builder.md) - A query builder is an interface with types for writing queries of exactly one statement each, which are built from the tables and columns of a SQL database or as a pipeline of MongoDB.
* [TRM-830908: Query plan](TRM-830908-query-plan.md) - A query plan is what a way to write queries builds: it says what the query means, before the runtime writes the statement.
* [TRM-323113: Raw column](TRM-323113-raw-column.md) - A raw column is a column of a type that no target and no extension of the application knows, written with `Raw` and the name that the database prints for the type.
* [TRM-775528: Raw SQL](TRM-775528-raw-sql.md) - Raw SQL is SQL that the user writes as text: a whole statement with `db.raw.sql`, or a piece of a query with `fns.raw`.
* [TRM-381352: Ref](TRM-381352-ref.md) - A ref is a named pointer to a contract, which is stored in a file of the repository.
* [TRM-580219: Relation](TRM-580219-relation.md) - A relation is a connection between two models in the contract.
* [TRM-209532: Release number](TRM-209532-release-number.md) - The release number is the first two parts of a version, such as `8.3`, which every package of one release shares.
* [TRM-934089: Root version](TRM-934089-root-version.md) - The root version is the `version` in the `package.json` at the root of the repository: it names the release to which a commit belongs, and decides what the publish workflow publishes.
* [TRM-923996: Runner](TRM-923996-runner.md) - The runner is the part of a target that carries out the operations of a migration or an update in the database.
* [TRM-775336: Runtime types](TRM-775336-runtime-types.md) - The runtime types are the four types of the SQL family for something that runs statements: `Runtime`, `ClientRuntime`, and two that are called `RuntimeQueryable`.
* [TRM-425421: Schema](TRM-425421-schema.md) - The schema is the structure that a database actually has: its tables, columns, indexes and constraints, or its collections and indexes.
* [TRM-676094: Serverless client](TRM-676094-serverless-client.md) - The serverless client is the client that `postgresServerless()` creates, for platforms on which each request opens a database connection of its own.
* [TRM-198878: Shared plane](TRM-198878-shared-plane.md) - The shared plane is the code that both the control plane and the execution plane need, such as the types of a contract.
* [TRM-437575: Snapshot store](TRM-437575-snapshot-store.md) - The snapshot store is the folder `migrations/snapshots/` of a repository, which holds the contracts that migrations and refs name.
* [TRM-372027: Specialization](TRM-372027-specialization.md) - Specialization means that a variant adds fields of its own to a base model; seen from the base, which has what its variants share, it is called generalization.
* [TRM-894596: Stack](TRM-894596-stack.md) - A stack is a set of framework components that were put together for one plane, with everything that they contribute.
* [TRM-588157: Statement](TRM-588157-statement.md) - A statement, where it is about migrations, is a flag of the command line that says what a change between two contracts means, such as `--rename` or `--delete`.
* [TRM-790906: Storage hash](TRM-790906-storage-hash.md) - The storage hash is the hash of the section `storage` of a contract, and identifies the contract in the migration graph.
* [TRM-512109: Supplied mixin](TRM-512109-supplied-mixin.md) - A supplied mixin is a mixin that a source of the contract provides and the Prisma schema doesn't declare, such as the lists of capabilities.
* [TRM-681454: Tag](TRM-681454-tag.md) - A tag is the word before a text in backticks or quotes in a Prisma schema that names the data type of the text, as in `` date`2027-03-14` ``.
* [TRM-260257: Target](TRM-260257-target.md) - A target is the component of Prisma ORM that provides support for one database, such as PostgreSQL or MongoDB.
* [TRM-711809: Target descriptor](TRM-711809-target-descriptor.md) - The target descriptor is the part of a target that describes the database: its types, the kinds of objects in it, its migrations, and the capabilities of each version.
* [TRM-120002: Target package](TRM-120002-target-package.md) - A target package is the published package that provides a target, such as `@prisma/orm-target-postgres`.
* [TRM-332714: Trait](TRM-332714-trait.md) - A trait is something that can be done with the values of a codec, such as comparing or ordering them.
* [TRM-960715: Type choice](TRM-960715-type-choice.md) - A type choice is the declaration with which a package says which explicit type a convenience type stands for with each combination of its arguments.
* [TRM-576238: Type implementation](TRM-576238-type-implementation.md) - A type implementation is the code that implements the types of a target: codecs, data types and generators for `now()`.
* [TRM-755640: Value object](TRM-755640-value-object.md) - A value object is an object that the values of its fields alone define, without an identity: two with the same values are interchangeable.
* [TRM-317284: Value set](TRM-317284-value-set.md) - A value set is the list of the stored values of an enum in the section `storage` of a contract, to which columns refer.
* [TRM-561681: Variant](TRM-561681-variant.md) - A variant is a model that specializes another one, its base, and whose records are recognized by a value of the discriminator.
* [TRM-557194: Wire name](TRM-557194-wire-name.md) - A wire name is the name that Prisma ORM derives for a database object: a prefix, an underscore, and eight characters of a hash of its content.
