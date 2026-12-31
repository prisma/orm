---
type: Subject Page
title: "Extending the runtime"
description: "Where code of yours can extend the runtime: how the runtime of a family or target turns a plan into a statement and sends it, how an extension prepares a connection before queries run there, and how a package reports several statements as one call. Also what a runtime of your own has to keep. For example: the ORM client sends its statements by way of an activity, so an extension that sets a user on a connection needs an activity source of its own. For authors of families, targets, extensions and packages that send queries. How you write a middleware is on Writing a middleware."
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Extending the runtime

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

You can extend the runtime of Prisma ORM in three places: how a plan becomes a statement and is sent, what happens on a connection before a query runs there, and which statements belong together as one activity, such as a call of your package. The rest it does itself.

| You want to | You supply | You are the author of |
| --- | --- | --- |
| run plans on another kind of database | [a runtime that extends the framework's](#a-familys-runtime-calls-the-adapter-and-then-the-driver) | a family or a target |
| set something on a connection before queries run on it | [a runtime that extends that of the database](#an-extension-can-prepare-a-connection-before-queries-run-on-it) | an extension |
| report several statements to middleware as one activity | [an activity](#a-package-can-report-several-statements-to-middleware-as-one-activity) | a package that sends queries for its users |

**What middleware is told has to be true, because it acts on it.**[^POS-509179] If the cache hears that a change was committed, it removes an entry. If it heard this too early, another request could store the old rows again. If it never heard it, it would go on returning them. So the *framework*, the part that serves every database, tells middleware what has begun, what has ended, and with which outcome, and calls the hooks of all middleware in their order.[^POS-41868] This is written once[^POS-52858], so whoever builds on the runtime can't do it differently by accident. Two things remain for you: a family calls the hook `beforeEncode` itself[^POS-91065], and a package says how its own call has ended.[^POS-63612]

[^POS-509179]: **POS-509179.** What middleware is told about an activity, such as that a change was committed, must be true, because middleware acts on it. *Scope:* Every activity on every database, also those that a package reports and those of a runtime that somebody else has written. If the cache heard of a commit too early or never, it would answer with old rows.
[^POS-41868]: **POS-41868.** The hooks of several middleware must run in the order in which the application lists the middleware. *Scope:* Every hook, on every database. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Writing a middleware](writing-middleware.md#hooks-run-in-the-order-in-which-middleware-is-listed)
[^POS-52858]: **POS-52858.** The calls of middleware, the events and their outcomes must be written once, in the framework, and not again in each family. *Scope:* Every family and every target.
[^POS-91065]: **POS-91065.** A family in which middleware is to see the parameters before codecs convert them has to separate writing the statement from converting the values, and call `beforeEncode` in between. *Scope:* Every family. SQL and MongoDB both do.
[^POS-63612]: **POS-63612.** A package that starts an activity has to end it in every case: as succeeded, with the result, as failed, or as stopped if the caller has stopped reading. *Scope:* Every activity that a package starts, on SQL databases. If a middleware has answered it, the package needn't pass the result. If the activity isn't ended, middleware isn't told of the end, and `db.close()` waits forever. Without the result, a cache can't store it.

If you only want to log, change or answer queries, you need nothing of this page, and [write a middleware](writing-middleware.md). If your code wraps a runtime, for example to record each statement, one section concerns you: [Code that wraps a runtime also has to wrap `activitySource`, or it misses the statements of the ORM client](#code-that-wraps-a-runtime-must-also-wrap-activitysource).

## A family's runtime calls the adapter and then the driver

The runtime of a *[family](../../glossary.md#family)*, the code for what several databases have in common, such as all SQL databases, extends that of the framework and supplies four things:[^POS-75268]

[^POS-75268]: **POS-75268.** The runtime of a family must extend that of the framework, and supply how a plan becomes what the driver takes, how the driver runs it for its rows and for the number of changed rows, and how everything is closed. *Scope:* Every family. *Explained in:* [Adding a family of databases: You write what depends on your data model or query language](../databases/adding-a-family.md#you-write-what-depends-on-your-data-model-or-query-language), [Adding a family of databases: Your family implements the interfaces that the framework defines](../databases/adding-a-family.md#your-family-implements-the-interfaces-that-the-framework-defines)

- how a plan becomes what the driver takes, for SQL a statement with its parameters, and for MongoDB a command
- how the driver runs it for its rows
- how the driver runs it for the number of changed rows
- how everything is closed[^POS-75268]

**For the first of these, it doesn't write the statement itself.** It gives the plan to the *[adapter](../../glossary.md#adapter)*, the part of a *[target](../../glossary.md#target)*, the support for one database, that writes statements in its language, and passes on to the *[driver](../../glossary.md#driver)* what comes back.[^POS-37903] The runtime does the steps around this: it calls the hooks that belong to the family, and has the values of the parameters converted. So if you write a target, how your database writes a statement belongs in your adapter, and not in a runtime.[^POS-25954]

[^POS-37903]: **POS-37903.** The runtime must have the adapter write the statement of a plan, and pass it on to the driver without looking into it. *Scope:* Every query on every database that no middleware stops or answers itself. On SQL databases, the statement of a prepared query is written only once, when it is prepared. On MongoDB, the adapter then writes it without its values, and puts these in at each run, before which the runtime checks the values of `$limit` and `$skip`. *Explained in:* [Databases: A target consists of a descriptor, an adapter and a driver](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The driver manages connections and transactions](../databases.md#the-driver-manages-connections-and-transactions)
[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Scope:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Explained in:* [Glossary](../../glossary.md#adapter), [Principles](../../principles.md#the-framework-defines-interfaces-and-each-databases-code-implements-them), [Databases](../databases.md), [Databases: A target consists of a descriptor, an adapter and a driver](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Databases: Differences between databases belong in the target or the family](../databases.md#differences-between-databases-belong-in-the-target-or-the-family), [Structures that recur in the code](../packages-and-layering/recurring-structures.md#structures-that-recur-in-the-code), [Queries](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand), [Plans, and new ways to write a query](../queries/plans.md), [Plans, and new ways to write a query: A package can add its own way to write queries](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps)

The framework requires nothing else.[^POS-12583] It never looks at what a plan is to do in the database, because this has another form for SQL than for MongoDB.[^POS-29536]

[^POS-12583]: **POS-12583.** The framework must require nothing of the runtime of a family except how a plan becomes what the driver takes, how the driver runs it for its rows, how it runs it for the number of changed rows, and how everything is closed. *Scope:* Every family. A hook for rewriting queries, and calling `beforeEncode` before codecs convert the values, are up to the family.
[^POS-29536]: **POS-29536.** The framework must never look at what a plan is to do in the database. *Scope:* Every plan, because this has another form in each family.

Two further steps are up to the family:

- **A hook with which middleware can rewrite a query.** SQL has one, `beforeCompile`, and MongoDB has none.[^POS-57951]
- **The hook `beforeEncode`, in which middleware sees the parameters before codecs convert them.** The runtime of the family calls this hook itself. For this, it first has the adapter write the statement, then calls the hook, and has the values converted only afterwards. SQL and MongoDB both do[^POS-91065] ([ADR 215](../../../architecture%20docs/adrs/ADR%20215%20-%20Runtime%20middleware%20lifecycle%20beforeExecute%20before%20encodeParams.md)).

[^POS-57951]: **POS-57951.** A family may offer middleware a hook to rewrite queries. *Scope:* SQL has it with `beforeCompile`. MongoDB doesn't.

There is one runtime for each family, and no general one inside it to which it passes everything on.[^POS-21349] Otherwise, each method would exist twice, and the calls of middleware would have to be kept the same in two places ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-tier%20runtime.md)).

[^POS-21349]: **POS-21349.** There must be one runtime for each family, and no general one inside it to which it passes everything on. *Scope:* Every family. Each method would otherwise exist twice, and the calls of middleware would have to be kept the same in two places.

What only one family needs is in its runtime, such as the comparison of the contract signature in that of SQL.[^POS-18279] A target extends the runtime of the SQL family in the same way, and adds only what its database needs. MongoDB has only the runtime of its family.[^POS-39243] What else belongs to a family is on [Adding a family of databases](../databases/adding-a-family.md), and what belongs to a target on [Adding a database](../databases/adding-a-database.md).

[^POS-18279]: **POS-18279.** What only SQL needs must be in the runtime of the SQL family, and not in that of the framework. *Scope:* For example the check of the contract signature.
[^POS-39243]: **POS-39243.** The runtime of a target must extend that of its family, and add only what its database needs. *Scope:* Every target of the SQL family. MongoDB has only the runtime of its family.

## An extension can prepare a connection before queries run on it

Such an extension takes a connection from the runtime, sends its own statements on it, and only then runs the queries of the application there. The extension for Supabase, for example, sets for which user the queries run, and the database then decides which rows this user may see.[^POS-31955] This is possible on SQL databases.

[^POS-31955]: **POS-31955.** The extension for Supabase must set the role and the claims on a connection before it runs a query there. *Scope:* Every query for a user, for visitors who haven't signed in, or for `service_role`. The separate client for Supabase's own tables, `db.asServiceRole().supabase`, sets none. *Explained in:* [Glossary](../../glossary.md#dedicated-connection), [The extension for Supabase: The extension for Supabase](../extensions/supabase.md#the-extension-for-supabase), [The extension for Supabase: The extension sets the role and the user on the connection](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection)

**The functions for this may change in any release.** They are in *Early Access*, as the `ea` in their names says, and the form of the class isn't promised until a second extension uses it.[^POS-36317] So you publish a new version of your extension for each release of Prisma ORM, and name a narrow range such as `~8.3.0` ([Publishing an extension](../extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases)).[^POS-25242]

[^POS-36317]: **POS-36317.** The name and the form of the exported class of the runtime for PostgreSQL may change in any release. *Scope:* PostgreSQL: the class `Ea_PostgresRuntimeImpl` and its functions with `ea_` in their names, until a second extension uses the class.
[^POS-25242]: **POS-25242.** An extension or a library integration that uses a package which isn't Generally Available must accept this package only within one minor version. *Scope:* Every extension and library integration that Prisma publishes, except a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. The range names the level, such as `~8.3.0-ea.0`, because `~8.3.0` accepts no version with such a suffix. For packages that are Generally Available, its range stays wide, because it may use an unfinished function of such a package only if the function is on a list that Prisma keeps. Within a major version, names are only added to this list, and those on it keep working. For those of others, all of this is a recommendation, except the list: if they use an unfinished function in a package that is Generally Available, the range for this package should be one such as `~8.3.0`, which still accepts 8.3.1. *Explained in:* [Library integrations](../extensions/connecting-another-library.md#the-applications-developers-change-the-librarys-models-and-tables), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)

**On PostgreSQL, you name `@prisma/orm-postgres` as a peer dependency,** because you extend a class of this package. Other extensions must not name the package from which an application imports its client, so that they work with each such package for the database.[^POS-93595] Yours works only with this one, as our extension for Supabase does.[^POS-31174]

[^POS-93595]: **POS-93595.** An extension must not depend on a package that applications import for their database, such as `@prisma/orm-postgres`. *Scope:* Every extension, because others can publish such a package, too, and the extension should work with each. The exception is an extension that extends the client or the runtime of such a package, as the one for Supabase does: it names this package as a peer dependency, and works only with it. On PostgreSQL, this is `@prisma/orm-postgres`, because the extension extends a class of this package. *Explained in:* [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#an-extension-is-built-on-the-platform-packages-not-on-a-facade)
[^POS-31174]: **POS-31174.** An extension must list the packages of Prisma ORM that its code uses, and no others, as peer dependencies. *Scope:* Every extension, because Prisma ORM doesn't accept a value that a second copy of its packages has created. *Explained in:* [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Adding a family of databases](../databases/adding-a-family.md#your-package-needs-the-keyword-prisma-orm-extension-and-peer-dependencies), [Publishing an extension](../extensions/publishing-an-extension.md#an-extension-uses-the-applications-copy-of-the-platform-packages), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-application-lists-our-packages-because-they-are-peer-dependencies)

You need five things:

- **A class that extends the runtime of the database.** For PostgreSQL, this is `Ea_PostgresRuntimeImpl` from `@prisma/orm-postgres/runtime`. It is exported only to be extended, and never to be used as a type.[^POS-34478] The design speaks only of PostgreSQL and SQLite. That the class for SQLite, `SqliteRuntimeImpl`, is there to be extended, too, stands only in [ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md).
- **`ea_acquireRawConnection()`** gives you a connection. No middleware is called for what you send directly on it, so none can observe, move or remove it.[^POS-82572]
- **`ea_queryAgainstQueryable()` and `ea_executeStatisticsAgainstQueryable()`** run a plan of the application on this connection, the first for its rows, the second for the number of changed rows. The plan takes all the usual steps, with middleware.[^POS-63956]
- **An `activitySource` of your own,** through which the ORM client sends its statements. Without it, they run on connections that you haven't prepared[^POS-840654], as the [next section](#no-query-may-run-without-the-user-that-your-extension-sets) explains.
- **A function that creates the client,** as `supabase()` does. It creates your runtime, and gives the application only an interface, so that you can change the class.[^POS-42903]

[^POS-34478]: **POS-34478.** The class of the runtime for PostgreSQL must be exported, but only so that an extension in another package can extend it, and never to be used as a type. *Scope:* PostgreSQL. The extension for Supabase extends it. *Explained in:* [Writing an extension](../extensions/writing-an-extension.md#writing-an-extension), [Structures that recur in the code](../packages-and-layering/recurring-structures.md#a-service-exports-its-interface-and-keeps-its-class-private)
[^POS-82572]: **POS-82572.** What an extension sends directly on a connection to set it up must not pass through middleware, so that no middleware can observe, move or remove it. *Scope:* Extensions that extend the runtime of a SQL database, such as the one for Supabase. *Explained in:* [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query)
[^POS-63956]: **POS-63956.** The queries of the application on a connection that an extension has set up must go through all the usual steps, with middleware. *Scope:* Extensions that extend the runtime of a SQL database, such as the one for Supabase.
[^POS-840654]: **POS-840654.** An extension that prepares connections has to give the ORM client an `activitySource` of its own, whose statements run on prepared connections, too. *Scope:* Extensions that extend the runtime of a SQL database. The ORM client doesn't send its statements through `query` and `execute`, so with the `activitySource` of the runtime, they would run on connections without the settings, such as the user, and without an error.
[^POS-42903]: **POS-42903.** An application must know its runtime only by its interface, so that the class behind it can change. *Scope:* Every runtime. *Explained in:* [Structures that recur in the code](../packages-and-layering/recurring-structures.md#a-service-exports-its-interface-and-keeps-its-class-private)

The complete example is [the runtime of the extension for Supabase](../../../../packages/3-extensions/supabase/src/runtime/supabase-runtime.ts). Look there for `openRoleSession`, which prepares and resets a connection, and for `forRole`, which gives everything that a client for one user needs to send queries, with its `activitySource`. How you build an `activitySource` is described in no document, so this code is the only example.

**What the extension sets belongs to the connection, and not to a single call.** A call of the ORM client takes a connection by itself, and can send several statements on it. If each call had to set the user, it would be enough for one to lack it, and a query would return the rows of others ([ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).[^POS-13064]

[^POS-13064]: **POS-13064.** What an extension sets on a connection for queries, such as a role and the claims, must belong to the connection, and not to the single call. *Scope:* Extensions that extend the runtime of a SQL database, such as the one for Supabase, because a call that reaches the connection in another way would lack it. The ORM client, for example, takes connections by itself, and can send several statements for one call. *Explained in:* [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Writing an extension](../extensions/writing-an-extension.md#writing-an-extension)

Every such extension has to follow three rules:

- **It resets a connection before giving it back to the pool, and destroys it if this fails.** Otherwise, the next request would run with the settings of the last one. On PostgreSQL, `RESET ALL` isn't enough if you have set a role, because it leaves the role as it is. You also need `RESET ROLE`.[^POS-970658]
- **It takes each connection from the runtime, and never from the driver.** The runtime compares the contract signature before it gives out the first one. If this happened later, it would need a second connection while the first is in use, and a pool with only one would block itself.[^POS-64988]
- **If several runtimes share a driver, none of them closes it.** Their owner closes the runtimes first, and then the driver, once.[^POS-56585]

[^POS-970658]: **POS-970658.** An extension that sets something on a connection must reset it before giving the connection back to the pool, and destroy the connection if this fails. *Scope:* Extensions that extend the runtime of a SQL database, because the next request would otherwise run with the settings of the last one. On PostgreSQL, `RESET ALL` leaves a role as it is, so an extension that has set one also sends `RESET ROLE`. The extension for Supabase does it for every connection on which it has set a role. *Explained in:* [Glossary](../../glossary.md#dedicated-connection), [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection)
[^POS-64988]: **POS-64988.** An extension that sets up connections must take each one from the runtime, and never from the driver. *Scope:* Extensions that extend the runtime of a SQL database, because the runtime checks the contract signature before it gives out the first connection. If this happened while the extension already holds one from the driver, it would need a second connection, and a pool with only one would block itself.
[^POS-56585]: **POS-56585.** If several runtimes share a driver, none of them may close it: their owner closes the runtimes first, and then the driver, once. *Scope:* SQL databases, for example the two runtimes of the client for Supabase. If the application has passed its own pool, the client leaves the pool open.

## No query may run without the user that your extension sets

If your extension sets a user or a role on the connection, a query without this setting can return the rows of others, and no error tells you. So the client that you give to the application must have no way to a connection that isn't prepared.[^POS-644333] Whether a query can run without a user can then be seen from the methods of this client, and nobody has to check every place that sends a query. These are the ways in which it can happen all the same, the most dangerous first:

[^POS-644333]: **POS-644333.** The client that an extension gives to an application must have no way to a connection that the extension hasn't prepared. *Scope:* Extensions that set a user, a role or the like on a connection, because a query without it can return the rows of others, and no error tells anybody. The runtime's own `connection()` and `execute()` are such a way, so the application never gets the runtime itself. The exception is a client that sets nothing on purpose, as the one for Supabase's own tables (POS-13756).

- **The ORM client goes past your functions.** It doesn't send its statements through your `query` and `execute`, but by way of an *activity*, which it starts through the member `activitySource`. If your client passes on that of the runtime, these statements run without the user. So your client needs an `activitySource` of its own, whose statements run on prepared connections, too.[^POS-840654] Its activities also need the `scope` `'connection'`, because the cache can store the result of a whole call of the ORM client, and give it to the next user. [Code that wraps a runtime](#code-that-wraps-a-runtime-must-also-wrap-activitysource) has to replace the same member.
- **The cache answers one user with the rows of another.** It leaves out queries on a [dedicated connection](the-cache.md#the-cache-never-answers-a-read-in-a-transaction-or-on-a-dedicated-connection), and recognizes them by their `scope`.[^POS-91226] So you pass `scope: 'connection'` with each plan that you run on your connection.[^POS-834489]
- **Your class inherits methods that prepare nothing.** `connection()` and `execute()` of the runtime still work, and give or use an ordinary connection. So the application must never get the object itself, but only a client whose methods all use prepared connections.[^POS-644333]
- **The preparation fails halfway.** For example, the role is set, and the user isn't. Then you run no query on this connection and destroy it, because its state is unknown.[^POS-371772]
- **A pooler gives each transaction another connection.** What you have set for one user is then on a connection that also serves others. So the application must not connect through such a pooler.[^POS-407759] Supabase's *transaction pooler* is one[^POS-47677] ([The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection)).

[^POS-91226]: **POS-91226.** The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results. *Scope:* Every read, also an annotated one. *Explained in:* [Glossary](../../glossary.md#dedicated-connection), [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [The cache](the-cache.md#the-cache-never-answers-a-read-in-a-transaction-or-on-a-dedicated-connection), [Writing a middleware](writing-middleware.md#answers-from-middleware-can-be-wrong-in-transactions-or-on-dedicated-connections)
[^POS-834489]: **POS-834489.** An extension must run each plan and start each activity on a connection that it has prepared with the `scope` `'connection'`. *Scope:* Extensions that extend the runtime of a SQL database. The cache recognizes by it the reads that it has to leave out, and would otherwise answer one user with the rows of another.
[^POS-371772]: **POS-371772.** If an extension can't finish preparing a connection, it must run no query there and destroy the connection. *Scope:* Extensions that extend the runtime of a SQL database, for example if the role is set and the user isn't, because the state of the connection is then unknown.
[^POS-407759]: **POS-407759.** An application whose extension sets something on a connection must not connect through a pooler that gives each transaction another connection. *Scope:* Extensions that extend the runtime of a SQL database, because what was set for one user would be on a connection that also serves others. For Supabase, POS-47677 says which pooler this is.
[^POS-47677]: **POS-47677.** An application with the extension for Supabase must connect directly or through Supabase's session pooler, and never through its transaction pooler. *Scope:* The extension for Supabase, because it sets the role and the claims for the whole connection. The transaction pooler has port 6543. *Explained in:* [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection)

**Send the values as parameters, and never put them into the text of the statement.**[^POS-622822] A user's name or id comes from outside, and as text it could change the statement, which is an *SQL injection*. PostgreSQL takes no parameter in `SET role = …`, but it does in this function:

[^POS-622822]: **POS-622822.** An extension must send the values that it sets on a connection as parameters, and never put them into the text of the statement. *Scope:* Extensions that extend the runtime of a SQL database, because a user's name or id comes from outside and could change the statement as text (SQL injection). PostgreSQL takes no parameter in `SET role = …`, but does in `SELECT set_config($1, $2, false)`.

```sql
SELECT set_config($1, $2, false)
```

The first parameter is the name of the setting, such as `role`, and the second its value. With `false`, the setting applies to the connection until it is reset, and not only to one transaction.

Supabase's client for its own tables sets no user, on purpose. Why is explained on [The extension for Supabase](../extensions/supabase.md#asservicerole-also-gives-access-to-supabases-own-tables).[^POS-13756]

[^POS-13756]: **POS-13756.** The client for Supabase's own tables must set no role, and run as the role with which the application has logged in. *Scope:* `db.asServiceRole().supabase`, because `service_role` may not read the tables for signing in. If the application logs in with a role of its own, the client has only the rights of this role: without rights on a table, the read fails, and if the role doesn't bypass row-level security, a read can return fewer rows without an error. *Explained in:* [The extension for Supabase](../extensions/supabase.md#asservicerole-also-gives-access-to-supabases-own-tables)

## A package can report several statements to middleware as one activity

You start an *[activity](../../glossary.md#activity)* for the call, and send its statements beneath it.[^POS-71370] A middleware can then show them together, answer the whole call, or act when all of it is final. Without this, the runtime can't know that the statements belong together. It is possible on SQL databases. On MongoDB, middleware sees only single statements.[^POS-73758]

[^POS-71370]: **POS-71370.** The functions with which a package reports its work as an activity must be public, and the ORM client must use the same ones. *Scope:* SQL databases. The ORM client has no way of its own into the runtime. *Explained in:* [Plans, and new ways to write a query](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-73758]: **POS-73758.** Middleware must see the activities as a tree, so that it can tell which statements belong to which transaction or call. *Scope:* Every activity. A statement in a transaction lies beneath it, and one that a call of the ORM client sends lies beneath the call. The ORM client reports its calls on SQL databases only, and on MongoDB, each statement stands alone. *Explained in:* [Glossary](../../glossary.md#activity), [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final), [Writing a middleware: Middleware sees which transaction or call a statement belongs to](writing-middleware.md#middleware-sees-which-transaction-or-call-a-statement-belongs-to), [Writing a middleware: A middleware keeps its state in the activity's context](writing-middleware.md#a-middleware-keeps-its-state-in-the-activitys-context)

This package, for example, needs two queries for a report. `orders` and `returns` are their plans, and `checkReport` is a function of the package:

```ts
import { planContentHashOn, startActivityOn } from '@prisma/orm-family-sql/runtime';

const call = await startActivityOn(runtime, {
  kind: 'sales-report',
  contentHash: async () => {
    const first = await planContentHashOn(runtime, orders);
    const second = await planContentHashOn(runtime, returns);
    return `sales-report-${first}-${second}`;
  },
});

let report;
try {
  if (call.intercepted) {
    // a middleware has answered; checkReport throws if this can't be a report
    report = checkReport(call.intercepted.result);
  } else {
    report = {
      orders: await call.query(orders).toArray(),
      returns: await call.query(returns).toArray(),
    };
  }
} catch (error) {
  await call.end({ outcome: 'failed' });
  throw error;
}

if (call.intercepted) await call.end({ outcome: 'succeeded' });
else await call.end({ outcome: 'succeeded', result: report });
return report;
```

The ORM client uses the same public functions, and has no way of its own into the runtime.[^POS-71370] It starts an activity even if a call sends only one statement, or none.[^POS-74785] Otherwise, middleware would see different things for the same code, because how many statements a call needs depends on the database ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).

[^POS-74785]: **POS-74785.** The ORM client must report each of its calls to the runtime as an activity, and send the statements of the call beneath it. *Scope:* The ORM client on SQL databases.

You choose the `kind`. It has to contain a hyphen, so that it can never be one of the runtime's own. Without one, you get an error.[^POS-96813] `contentHash` returns a hash of what the call does, for a cache that needs a key, and is called only if a middleware asks for it.[^POS-48214] `planContentHashOn` gives you the hash of one plan.

[^POS-96813]: **POS-96813.** The kind of an activity that a package has defined must contain a hyphen, and one that the runtime has defined must not. *Scope:* Every activity. The kinds of the runtime are `statement` and `transaction` so far, and a later release can add others. A package that breaks this gets an error, from TypeScript and at run time. *Explained in:* [Glossary](../../glossary.md#activity), [Writing a middleware](writing-middleware.md#middleware-sees-which-transaction-or-call-a-statement-belongs-to)
[^POS-48214]: **POS-48214.** The hash of an activity's content must be computed only if a middleware asks for it. *Scope:* Every activity that a package starts, on SQL databases. The package supplies the function `contentHash` for it.

**You have to end the activity in every case:** as `succeeded` with the result, as `failed` if your code has thrown an error, or as `stopped` if the user has stopped reading. Otherwise, middleware isn't told of the end, and `db.close()` waits for it forever.[^POS-63612]

**If several writes belong together, run them with `call.transaction`.**[^POS-532925] It runs your function in a transaction beneath the activity, and rolls back if the function throws an error:

[^POS-532925]: **POS-532925.** Several writes of a package that belong together must run in the transaction of its activity, which `transaction` opens beneath the activity. *Scope:* SQL databases. It rolls back if the function throws an error. If the activity was started in a transaction, it is a savepoint of that one.

```ts
await call.transaction(async (tx) => {
  await tx.execute(insertOrder);
  await tx.execute(insertItems);
});
```

If the activity was started in a transaction, this becomes a savepoint of it ([Transactions](transactions.md)).[^POS-10959]

[^POS-10959]: **POS-10959.** A transaction that is started in another one, with `tx.transaction`, must always run in a savepoint, and never join the outer one. *Scope:* SQL databases, to any depth. There is no option to choose otherwise. If it joined the outer one, and the caller handled its error, the changes made before the error would stay and be committed. *Explained in:* [Transactions](transactions.md), [Transactions: A nested transaction is always a savepoint](transactions.md#a-nested-transaction-is-always-a-savepoint)

**If middleware has answered the call, you send nothing.** The framework doesn't know what a possible result of your call is, so you check the answer. If it fits, you end the activity as succeeded, without a result of your own, and return the answer. If it doesn't fit, you end the activity as failed, and don't return it.[^POS-50198]

[^POS-50198]: **POS-50198.** If a middleware has answered an activity, the package that started it has to check the answer, return it and send nothing. *Scope:* Every activity that a package starts, on SQL databases. The framework doesn't know the type of the answer, so only the package can tell whether it fits. If it doesn't fit, the package ends the activity as failed and doesn't return the answer. Otherwise it ends the activity as succeeded.

The runtime refuses what would make the report to middleware wrong:

- **A statement for an activity that has ended,** or whose transaction is being or has been committed or rolled back. Nothing is sent.[^POS-15886]
- **A statement on a connection where a transaction was opened after the activity had started, and is still open.** It would run in this transaction, but be reported as committed before the transaction has committed. Send it on the transaction, or start the activity there. On a client with a single connection and no pool, the runtime can't see this if the statement is sent through `db`.[^POS-45755]
- **An end that comes too early,** while a statement or another activity beneath the activity is still open. The activity then fails, and the error says how many are open. If the runtime ended them silently, nobody would find the mistake.[^POS-94976]

[^POS-15886]: **POS-15886.** The runtime must refuse a statement for an activity that has already ended, or whose transaction is being or has been committed or rolled back. *Scope:* SQL databases, and just so a new activity or transaction beneath it. Nothing is sent.
[^POS-45755]: **POS-45755.** The runtime must refuse a statement that an activity sends on a connection while a transaction is open there that was opened after the activity had started. *Scope:* SQL databases, for activities that a package has started on a connection. The statement would run in the transaction, but be reported as committed before that has committed. The package sends it on the transaction instead, or starts the activity there. On a client with a single connection and no pool, the runtime can't see it if a statement is sent through `db`.
[^POS-94976]: **POS-94976.** If a package ends an activity while a statement or an activity beneath it is still open, the activity must fail, and the error must say how many are open. *Scope:* SQL databases. If the runtime ended them silently, nobody would find the mistake.

You can start an activity on the runtime, on a connection or on a transaction. All three run plans with the same two functions, `query` for rows and `execute` for the number of changed rows, so your package can work in the same way on each.[^POS-27644]

[^POS-27644]: **POS-27644.** The runtime, a connection and a transaction must have the same two functions, one that runs a plan for its rows and one that runs it for the number of changed rows. *Scope:* SQL databases, so that the ORM client runs its plans in the same way on each.

The types that applications see don't show the functions for activities, because an application doesn't need them.[^POS-38822]

[^POS-38822]: **POS-38822.** The types that applications see must not show the functions for activities. *Scope:* `db`, `tx` and what `db.runtime()` returns, on SQL databases.

## Code that wraps a runtime must also wrap `activitySource`

If your code replaces `query` and `execute` of a runtime, for example to record each statement, the statements of the ORM client go past it. They are sent by way of an activity, which is started through the member `activitySource`. So your wrapper has to replace four things more:[^POS-32660]

[^POS-32660]: **POS-32660.** Code that wraps a runtime and replaces its two functions for running plans also has to wrap the member `activitySource`, each activity that it starts, and the `tx` of a transaction that is opened on such an activity. *Scope:* SQL databases, because the statements of the ORM client would otherwise go past the wrapper. Four things have to be replaced: `activitySource` itself; `query` and `execute` of each activity that it starts; the `activitySource` and `startActivity` of each activity, by which it starts further ones; and `query`, `execute` and `activitySource` of the `tx`.

- `activitySource` itself
- `query` and `execute` of each activity that it starts
- what each activity uses to start further ones, its own `activitySource` and `startActivity`
- `query`, `execute` and `activitySource` of the `tx` that the `transaction` of such an activity gives to its function[^POS-32660]

An extension that prepares connections doesn't wrap this member, but [supplies one of its own](#no-query-may-run-without-the-user-that-your-extension-sets).[^POS-840654]

## Your own runtime must check each plan and call all middleware

You can also write a whole runtime, which takes the same plans.[^POS-54252] Applications will use it with the same middleware, so it has to keep the same promises ([ADR 017](../../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)):

[^POS-54252]: **POS-54252.** Somebody else may write a runtime, the part that runs plans. *Scope:* Every runtime that isn't Prisma ORM's own.

- **It checks the hash of the contract in each plan before it runs the plan,**[^POS-11784] and refuses a plan for another contract or another target.[^POS-18454]
- **It never changes a plan.** Whoever wants another query makes a new plan.[^POS-90397]
- **It calls the hooks of the application's middleware,** those that observe and those that change or answer a query ([Writing a middleware](writing-middleware.md)), in the order in which the middleware is registered.[^POS-48236]
- **Its documentation says when it calls middleware, and what for.**[^POS-59186]
- **It doesn't turn an error into a warning** if a plan violates a rule, unless the application has set this explicitly.[^POS-815885]

[^POS-11784]: **POS-11784.** The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract. *Scope:* Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract. *Explained in:* [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Purpose](../../purpose.md#project-intent), [Data contract](../data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Queries: For a single query, you can use the builder or SQL instead](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Queries: Every query passes your middleware, however you write it](../queries.md#every-query-passes-your-middleware-however-you-write-it), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [The ORM client](../queries/orm-client.md#middleware-sees-each-statement-of-a-call-as-a-plan), [Plans, and new ways to write a query](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Runtime and middleware](../runtime-and-middleware.md#runtime-and-middleware)
[^POS-18454]: **POS-18454.** A runtime that somebody else has written must refuse a plan that was built for another target than its own. *Scope:* Every runtime that isn't Prisma ORM's own.
[^POS-90397]: **POS-90397.** A plan must never change once it is built. *Scope:* Every plan on every database, also in a runtime that somebody else has written. Whoever wants another query makes a new plan. *Explained in:* [Glossary](../../glossary.md#plan), [Principles](../../principles.md#prisma-orm-writes-down-what-it-will-do-and-does-only-that), [Queries: A plan describes exactly one statement, which you can read beforehand](../queries.md#a-plan-describes-exactly-one-statement-which-you-can-read-beforehand), [Queries: MongoDB has the same three ways to write a query](../queries.md#mongodb-has-the-same-three-ways-to-write-a-query), [Plans, and new ways to write a query](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries)
[^POS-48236]: **POS-48236.** A runtime that somebody else has written must run the lifecycle events and interceptors of the application's middleware, and call the middleware in the order in which it is registered. *Scope:* Every runtime that isn't Prisma ORM's own. ADR 271 has the events and the interceptors.
[^POS-59186]: **POS-59186.** A runtime that somebody else has written must document when it calls middleware and what for. *Scope:* Every runtime that isn't Prisma ORM's own.
[^POS-815885]: **POS-815885.** A runtime that somebody else has written must not turn an error into a warning if a plan violates a rule, unless the application has set this explicitly. *Scope:* Every runtime that isn't Prisma ORM's own.
