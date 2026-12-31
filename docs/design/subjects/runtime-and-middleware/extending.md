---
type: Subject Page
title: "Extending the runtime"
description: "What the runtime of a new family or target has to supply, how an extension sets up a connection that no middleware can interfere with, and how a package reports what it does for the user as one call. For example: the ORM client reports its calls with the same functions that any other package can use. For authors of families, targets and extensions."
x-presents: [POS-71370]
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Extending the runtime

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

The *framework*, the code that serves all databases, calls the hooks of middleware while a query is on its way. This page is for somebody who adds to it: a *[family](../../glossary.md#family)*, which is what several databases have in common, a *[target](../../glossary.md#target)*, the support for one database, or an extension. The steps of a query are on [Runtime and middleware](../runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it).

## A family of databases defines how its plans become statements and how its drivers run them

The framework never looks at what a plan is to do in the database, because this has another form for SQL than for MongoDB.[^POS-29536] The runtime of a family extends that of the framework, and supplies:[^POS-75268]

[^POS-29536]: **POS-29536.** The framework must never look at what a plan is to do in the database. *Applies to:* Every plan, because this has another form in each family.
[^POS-75268]: **POS-75268.** The runtime of a family must extend that of the framework, and supply how a plan becomes what the driver takes, how the driver runs it for its rows and for the number of changed rows, and how everything is closed. *Applies to:* Every family. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-same-code-runs-the-queries-for-every-database-so-one-middleware-can-serve-them-all)

- how a plan becomes what the driver takes, for SQL a statement with its parameters
- how the driver runs it for its rows
- how the driver runs it for the number of changed rows
- how everything is closed

This is all that the framework requires.[^POS-12583] Two steps are up to the family. If middleware is to rewrite queries, the family supplies a hook for it, as SQL does.[^POS-57951] And if middleware is to see the values of parameters before codecs convert them, the family has to separate writing the statement from converting the values, and call `beforeEncode` in between.[^POS-91065] SQL and MongoDB both do ([ADR 215](../../../architecture%20docs/adrs/ADR%20215%20-%20Runtime%20middleware%20lifecycle%20beforeExecute%20before%20encodeParams.md)).

[^POS-12583]: **POS-12583.** The framework must require nothing of the runtime of a family except how a plan becomes what the driver takes, how the driver runs it for its rows, how it runs it for the number of changed rows, and how everything is closed. *Applies to:* Every family. A hook for rewriting queries, and calling `beforeEncode` before codecs convert the values, are up to the family.
[^POS-57951]: **POS-57951.** A family may offer middleware a hook to rewrite queries. *Applies to:* SQL has it with `beforeCompile`. MongoDB doesn't.
[^POS-91065]: **POS-91065.** A family in which middleware is to see the parameters before codecs convert them has to separate writing the statement from converting the values, and call `beforeEncode` in between. *Applies to:* Every family. SQL and MongoDB both do.

There is one runtime for each family, and no general one inside it to which it passes everything on.[^POS-21349] There was one before. Each method then existed twice, and the calls of middleware had to be kept the same in two places. Now a family can't differ in them by accident, and a middleware that uses only what the framework offers works with every family ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-tier%20runtime.md)).[^POS-30076]

[^POS-21349]: **POS-21349.** There must be one runtime for each family, and no general one inside it to which it passes everything on. *Applies to:* Every family. Each method would otherwise exist twice.
[^POS-30076]: **POS-30076.** A middleware that uses only what the framework offers must work with every family. *Applies to:* Every middleware that names no family and no database, such as the cache. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-same-code-runs-the-queries-for-every-database-so-one-middleware-can-serve-them-all)

What only SQL needs, such as the check of the contract signature, is in the runtime of the SQL family.[^POS-18279] A target extends the runtime of its family in the same way, and adds only what its database needs.[^POS-39243]

[^POS-18279]: **POS-18279.** What only SQL needs must be in the runtime of the SQL family, and not in that of the framework. *Applies to:* For example the check of the contract signature.
[^POS-39243]: **POS-39243.** The runtime of a target must extend that of its family, and add only what its database needs. *Applies to:* Every target of the SQL family. MongoDB has only the runtime of its family. *Why:* [Runtime and middleware](../runtime-and-middleware.md#the-same-code-runs-the-queries-for-every-database-so-one-middleware-can-serve-them-all)

## Applications use a runtime by its interface, and only an extension extends its class

An application gets its runtime from a function such as `postgres()`, and knows it by its interface.[^POS-42903] So the class behind it can change. The class for PostgreSQL is exported all the same, because an extension in another package has to be able to extend it, as the one for Supabase does.[^POS-34478] It is meant to be extended, and not to be used as a type. Its name may change in any release, because the form of the class isn't promised until a second extension uses it ([ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).[^POS-36317]

[^POS-42903]: **POS-42903.** An application must know its runtime only by its interface, so that the class behind it can change. *Applies to:* Every runtime. *Why:* [Structures that recur in the code](../packages-and-layering/recurring-structures.md#services-such-as-adapters-are-used-through-their-interface-and-their-classes-stay-private)
[^POS-34478]: **POS-34478.** The class of the runtime for PostgreSQL must be exported, but only so that an extension in another package can extend it, and never to be used as a type. *Applies to:* PostgreSQL. The extension for Supabase extends it. *Why:* [Structures that recur in the code](../packages-and-layering/recurring-structures.md#services-such-as-adapters-are-used-through-their-interface-and-their-classes-stay-private)
[^POS-36317]: **POS-36317.** The name and the form of the exported class of the runtime for PostgreSQL may change in any release. *Applies to:* PostgreSQL, until a second extension uses the class.

## An extension can set up a connection, for example with a user's role, where no middleware can interfere

With the extension for Supabase, an application says for whom it queries, usually for the user who has sent the request. Row-level security then decides which rows this user may see. For this, the database has to know the role of the query, such as that of all users who have signed in, and the *claims*, which say which user it is. If a query ran without them, it could return the data of others, and nobody would notice.

So the extension takes a connection from the runtime, sets the role and the claims on it, and only then runs queries there.[^POS-31955] What it sends directly on this connection doesn't pass through middleware: no middleware can observe, move or remove it.[^POS-82572] The queries themselves go through all the usual steps.[^POS-63956]

[^POS-31955]: **POS-31955.** The extension for Supabase must set the role and the claims on a connection before it runs a query there. *Applies to:* Every query for a user, for visitors who haven't signed in, or for `service_role`. The separate client for Supabase's own tables, `db.asServiceRole().supabase`, sets none. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [The extension for Supabase](../extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards)
[^POS-82572]: **POS-82572.** What an extension sends directly on a connection to set it up must not pass through middleware, so that no middleware can observe, move or remove it. *Applies to:* Extensions that extend the runtime of a SQL database, such as the one for Supabase. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [The extension for Supabase](../extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards), [Runtime and middleware](../runtime-and-middleware.md#an-extension-can-set-up-a-connection-so-that-no-middleware-can-undo-it)
[^POS-63956]: **POS-63956.** The queries of the application on a connection that an extension has set up must go through all the usual steps, with middleware. *Applies to:* Extensions that extend the runtime of a SQL database, such as the one for Supabase.

Both belong to the connection, and not to the single call.[^POS-13064] If each call had to set them, a call that reaches the connection in another way would lack them. The ORM client, for example, takes its connections itself. So the client for a user never gives out a connection without them.[^POS-81174]

[^POS-13064]: **POS-13064.** The role and the claims must belong to the connection, and not to the single call. *Applies to:* The extension for Supabase, because a call that reaches the connection in another way would lack them.
[^POS-81174]: **POS-81174.** A client for a role must never give out a connection without the role and the claims. *Applies to:* The extension for Supabase: the clients for a user, for visitors who haven't signed in and for `service_role`. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [The extension for Supabase](../extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards)

There is one deliberate exception. An administrator's code can read Supabase's own tables, such as `auth.users`, through a separate client, `db.asServiceRole().supabase`.[^POS-14302] This one sets no role, and runs as the role with which the application has logged in.[^POS-13756] The role `service_role` may not read the tables for signing in, and the role `postgres`, with which applications usually log in, may ([ADR 237](../../../architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)).

[^POS-14302]: **POS-14302.** The ORM client and the query builder must reach Supabase's own tables only through a separate client, `db.asServiceRole().supabase`. *Applies to:* The extension for Supabase. The clients for a user and for visitors who haven't signed in don't have it. If the application refers to such a table with a foreign key, its own queries can't follow it. *Why:* [The extension for Supabase](../extensions/supabase.md#asservicerole-also-gives-access-to-supabases-own-tables)
[^POS-13756]: **POS-13756.** The client for Supabase's own tables must set no role, and run as the role with which the application has logged in. *Applies to:* `db.asServiceRole().supabase`, because `service_role` may not read the tables for signing in. If the application logs in with a role of its own, the client has only the rights of this role: without rights on a table, the read fails, and if the role doesn't bypass row-level security, a read can return fewer rows without an error. *Why:* [The extension for Supabase](../extensions/supabase.md#asservicerole-also-gives-access-to-supabases-own-tables)

When the work is done, the extension resets the connection before it goes back to the pool.[^POS-56913] If that fails, the connection is destroyed, because the next request could otherwise run as another user.[^POS-61901]

[^POS-56913]: **POS-56913.** The extension must reset a connection before it goes back to the pool. *Applies to:* The extension for Supabase, for every connection on which it has set a role. *Why:* [The extension for Supabase](../extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards)
[^POS-61901]: **POS-61901.** If a connection can't be reset, the extension must destroy it. *Applies to:* The extension for Supabase, because the next request could otherwise run as another user. *Why:* [The extension for Supabase](../extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards)

Two rules apply to every extension that sets up connections:

- **It takes each connection from the runtime, and never from the driver.**[^POS-64988] The runtime checks the contract signature before it gives out the first connection. If the check came later, it would need a second connection while the first is held, and a pool with only one would block itself.
- **If several runtimes share a driver, none of them closes it.** Their owner closes the runtimes first, and then the driver, once.[^POS-56585]

[^POS-64988]: **POS-64988.** An extension that sets up connections must take each one from the runtime, and never from the driver. *Applies to:* Extensions that extend the runtime of a SQL database, because the runtime checks the contract signature before it gives out the first connection.
[^POS-56585]: **POS-56585.** If several runtimes share a driver, none of them may close it: their owner closes the runtimes first, and then the driver, once. *Applies to:* SQL databases, for example the two runtimes of the client for Supabase. If the application has passed its own pool, the client leaves the pool open.

## A package that runs queries for the user can report them to middleware as one call

The runtime sees single statements, and can't know that three of them are one call of the ORM client. So the ORM client tells it. It starts an *[activity](../../glossary.md#activity)*, and sends its statements beneath it.[^POS-74785] This is how it begins:

[^POS-74785]: **POS-74785.** The ORM client must report each of its calls to the runtime as an activity, and send the statements of the call beneath it. *Applies to:* The ORM client on SQL databases.

```ts
const call = await startActivityOn(runtime, {
  kind: 'orm-call',
  contentHash: () => ormCallContentHash(runtime, method, plan),
  annotations,
});
if (call.intercepted) {
  // first check that call.intercepted.result is a possible result of this call
  await call.end({ outcome: 'succeeded' });
  return call.intercepted.result;
}
const rows = await call.query(plan).toArray();
```

In every case, the package has to end the activity with `call.end`: with the outcome `succeeded` and the result, with `failed` if its work has thrown an error, or with `stopped` if the caller has stopped reading.[^POS-63612] Otherwise middleware isn't told of the end, and `db.close()` waits forever for the activity.

[^POS-63612]: **POS-63612.** A package that starts an activity has to end it in every case: as succeeded, with the result, as failed, or as stopped if the caller has stopped reading. *Applies to:* Every activity that a package starts, on SQL databases. If a middleware has answered it, the package needn't pass the result. If the activity isn't ended, middleware isn't told of the end, and `db.close()` waits forever. Without the result, a cache can't store it.

Any other package can do the same, because these functions are public.[^POS-71370] The ORM client has no way of its own into the runtime. A package chooses a kind with a hyphen, which can never be one of the runtime's own.[^POS-96813]

[^POS-71370]: **POS-71370.** The functions with which a package reports its work as an activity must be public, and the ORM client must use the same ones. *Applies to:* SQL databases. The ORM client has no way of its own into the runtime.
[^POS-96813]: **POS-96813.** The kind of an activity that a package has defined must contain a hyphen, and one that the runtime has defined must not. *Applies to:* Every activity. The kinds of the runtime are `statement` and `transaction` so far, and a later release can add others. A package that breaks this gets an error, from TypeScript and at run time. *Why:* [Writing a middleware](writing-middleware.md#middleware-sees-statements-transactions-and-calls-of-the-orm-client-as-a-tree-of-activities)

If a middleware has already answered the call, the package checks that the answer is a possible result of this call, returns it, and sends nothing. If the answer doesn't fit, the package ends the call as failed and doesn't return it.[^POS-50198] `contentHash` gives a hash of what the call does, for a cache that needs a key. It is computed only if a middleware asks.[^POS-48214]

[^POS-50198]: **POS-50198.** If a middleware has answered an activity, the package that started it has to check the answer, return it and send nothing. *Applies to:* Every activity that a package starts, on SQL databases. The framework doesn't know the type of the answer, so only the package can tell whether it fits. If it doesn't fit, the package ends the activity as failed and doesn't return the answer. Otherwise it ends the activity as succeeded.
[^POS-48214]: **POS-48214.** The hash of an activity's content must be computed only if a middleware asks for it. *Applies to:* Every activity that a package starts, on SQL databases. The package supplies the function `contentHash` for it.

The types that applications see don't show these functions, because an application doesn't need them.[^POS-38822]

[^POS-38822]: **POS-38822.** The types that applications see must not show the functions for activities. *Applies to:* `db`, `tx` and what `db.runtime()` returns, on SQL databases.

## The runtime refuses three ways in which a package can misuse its activities

These are:

- **A statement for an activity that has already ended,** or whose transaction is being or has been committed or rolled back. Nothing is sent.[^POS-15886]
- **A statement of an activity on a connection, if a transaction has been opened there since the activity started, and is still open.**[^POS-45755] Suppose that a package has started an activity on a connection, and then a transaction is opened there. A statement of the activity would run in the transaction, but would be reported as committed before the transaction has committed. Middleware relies on this outcome, for example to remove an entry from a cache.
- **Ending an activity while a statement of it is still running.** The activity then fails, and the error says how many statements or activities are open.[^POS-94976] This is a mistake in the package. If the runtime ended them silently, nobody would find it.

[^POS-15886]: **POS-15886.** The runtime must refuse a statement for an activity that has already ended, or whose transaction is being or has been committed or rolled back. *Applies to:* SQL databases, and just so a new activity or transaction beneath it. Nothing is sent.
[^POS-45755]: **POS-45755.** The runtime must refuse a statement that an activity sends on a connection while a transaction is open there that was opened after the activity had started. *Applies to:* SQL databases, for activities that a package has started on a connection. The statement would run in the transaction, but be reported as committed before that has committed. The package sends it on the transaction instead, or starts the activity there. On a client with a single connection and no pool, the runtime can't see it if a statement is sent through `db`.
[^POS-94976]: **POS-94976.** If a package ends an activity while a statement or an activity beneath it is still open, the activity must fail, and the error must say how many are open. *Applies to:* SQL databases. If the runtime ended them silently, nobody would find the mistake.

## The ORM client can use a runtime, a connection or a transaction, because all three run plans in the same way

The ORM client is `db.orm`, a part of the client `db`. It sends its plans to the client's runtime, to a connection, or, as `tx.orm`, to a transaction. All three have the same two functions: run a plan for its rows, and run a plan for the number of changed rows.[^POS-27644] So the ORM client runs its plans in the same way on each. It asks only whether a transaction is open, because a write of several statements then needs a savepoint.[^POS-21693] It takes this interface from the same place as the runtime, and declares none of its own, which could become different over time.[^POS-19465]

[^POS-27644]: **POS-27644.** The runtime, a connection and a transaction must have the same two functions, one that runs a plan for its rows and one that runs it for the number of changed rows. *Applies to:* SQL databases, so that the ORM client runs its plans in the same way on each.
[^POS-21693]: **POS-21693.** The ORM client may ask only whether a transaction is open, and must otherwise not distinguish where it sends its plans. *Applies to:* The ORM client on SQL databases, for a write that takes several statements and then needs a savepoint.
[^POS-19465]: **POS-19465.** The ORM client must take the interface through which it runs plans from the same place as the runtime, and declare none of its own. *Applies to:* The ORM client on SQL databases.

Some code wraps a runtime, for example to record each statement. If it replaces these two functions, it also has to wrap the member `activitySource`, through which activities are started, each activity that this starts, and the `tx` of the activity's transactions.[^POS-32660] The ORM client sends its statements by way of an activity, and they would otherwise go past the wrapper.

[^POS-32660]: **POS-32660.** Code that wraps a runtime and replaces its two functions for running plans also has to wrap the member `activitySource`, each activity that it starts, and the `tx` of a transaction that is opened on such an activity. *Applies to:* SQL databases, because the statements of the ORM client would otherwise go past the wrapper.
