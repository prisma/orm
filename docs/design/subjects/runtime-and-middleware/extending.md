---
type: Subject Page
title: "Extending the runtime"
description: "Where code of yours can extend the runtime: how the runtime of a family or target turns a plan into a statement and sends it, how an extension prepares a connection before queries run there, and how a package reports several statements as one call. Also what a runtime of your own has to keep. For example: the ORM client sends its statements by way of an activity, so an extension that sets a user on a connection needs an activity source of its own. For authors of families, targets, extensions and packages that send queries. How you write a middleware is on Writing a middleware."
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# Extending the runtime

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

You can extend the runtime of Prisma ORM in three places: how a plan becomes a statement and is sent, what happens on a connection before a query runs there, and which statements belong together as one activity, such as a call of your package. The rest it does itself.

| You want to | You supply | You are the author of |
| --- | --- | --- |
| run plans on another kind of database | [a runtime that extends the framework's](#the-runtime-of-a-family-has-the-adapter-write-the-statement-and-the-driver-run-it) | a family or a target |
| set something on a connection before queries run on it | [a runtime that extends that of the database](#an-extension-can-prepare-a-connection-before-queries-run-on-it) | an extension |
| report several statements to middleware as one activity | [an activity](#a-package-can-report-several-statements-to-middleware-as-one-activity) | a package that sends queries for its users |

**What middleware is told has to be true, because it acts on it.** If the cache hears that a change was committed, it removes an entry. If it heard this too early, another request could store the old rows again. If it never heard it, it would go on returning them. So the *framework*, the part that serves every database, tells middleware what has begun, what has ended, and with which outcome, and calls the hooks of all middleware in their order. This is written once, so whoever builds on the runtime can't do it differently by accident. Two things remain for you: a family calls the hook `beforeEncode` itself, and a package says how its own call has ended.

If you only want to log, change or answer queries, you need nothing of this page, and [write a middleware](writing-middleware.md). If your code wraps a runtime, for example to record each statement, one section concerns you: [Code that wraps a runtime also has to wrap `activitySource`, or it misses the statements of the ORM client](#code-that-wraps-a-runtime-also-has-to-wrap-activitysource-or-it-misses-the-statements-of-the-orm-client).

## The runtime of a family has the adapter write the statement and the driver run it

The runtime of a *[family](../../glossary.md#family)*, the code for what several databases have in common, such as all SQL databases, extends that of the framework and supplies four things:

- how a plan becomes what the driver takes, for SQL a statement with its parameters, and for MongoDB a command
- how the driver runs it for its rows
- how the driver runs it for the number of changed rows
- how everything is closed

**For the first of these, it doesn't write the statement itself.** It gives the plan to the *[adapter](../../glossary.md#adapter)*, the part of a *[target](../../glossary.md#target)*, the support for one database, that writes statements in its language, and passes on to the *[driver](../../glossary.md#driver)* what comes back. The runtime does the steps around this: it calls the hooks that belong to the family, and has the values of the parameters converted. So if you write a target, how your database writes a statement belongs in your adapter, and not in a runtime.

The framework requires nothing else. It never looks at what a plan is to do in the database, because this has another form for SQL than for MongoDB.

Two further steps are up to the family:

- **A hook with which middleware can rewrite a query.** SQL has one, `beforeCompile`, and MongoDB has none.
- **The hook `beforeEncode`, in which middleware sees the parameters before codecs convert them.** The runtime of the family calls this hook itself. For this, it first has the adapter write the statement, then calls the hook, and has the values converted only afterwards. SQL and MongoDB both do ([ADR 215](../../../architecture%20docs/adrs/ADR%20215%20-%20Runtime%20middleware%20lifecycle%20beforeExecute%20before%20encodeParams.md)).

There is one runtime for each family, and no general one inside it to which it passes everything on. Otherwise, each method would exist twice, and the calls of middleware would have to be kept the same in two places ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-tier%20runtime.md)).

What only one family needs is in its runtime, such as the comparison of the contract signature in that of SQL. A target extends the runtime of the SQL family in the same way, and adds only what its database needs. MongoDB has only the runtime of its family. What else belongs to a family is on [Adding a family of databases](../databases/adding-a-family.md), and what belongs to a target on [Adding a database](../databases/adding-a-database.md).

## An extension can prepare a connection before queries run on it

Such an extension takes a connection from the runtime, sends its own statements on it, and only then runs the queries of the application there. The extension for Supabase, for example, sets for which user the queries run, and the database then decides which rows this user may see. This is possible on SQL databases.

**The functions for this may change in any release.** They are in *Early Access*, as the `ea` in their names says, and the form of the class isn't promised until a second extension uses it. So you publish a new version of your extension for each release of Prisma ORM, and name a narrow range such as `~8.3.0` ([Publishing an extension](../extensions/publishing-an-extension.md#an-extension-accepts-later-releases-as-long-as-it-uses-only-what-is-generally-available)).

**On PostgreSQL, you name `@prisma/orm-postgres` as a peer dependency,** because you extend a class of this package. Other extensions must not name the package from which an application imports its client, so that they work with each such package for the database. Yours works only with this one, as our extension for Supabase does.

You need five things:

- **A class that extends the runtime of the database.** For PostgreSQL, this is `Ea_PostgresRuntimeImpl` from `@prisma/orm-postgres/runtime`. It is exported only to be extended, and never to be used as a type. The design speaks only of PostgreSQL and SQLite. That the class for SQLite, `SqliteRuntimeImpl`, is there to be extended, too, stands only in [ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md).
- **`ea_acquireRawConnection()`** gives you a connection. No middleware is called for what you send directly on it, so none can observe, move or remove it.
- **`ea_queryAgainstQueryable()` and `ea_executeStatisticsAgainstQueryable()`** run a plan of the application on this connection, the first for its rows, the second for the number of changed rows. The plan takes all the usual steps, with middleware.
- **An `activitySource` of your own,** through which the ORM client sends its statements. Without it, they run on connections that you haven't prepared, as the [next section](#if-your-extension-sets-a-user-or-a-role-on-the-connection-no-query-may-run-without-it) explains.
- **A function that creates the client,** as `supabase()` does. It creates your runtime, and gives the application only an interface, so that you can change the class.

The complete example is [the runtime of the extension for Supabase](../../../../packages/3-extensions/supabase/src/runtime/supabase-runtime.ts). Look there for `openRoleSession`, which prepares and resets a connection, and for `forRole`, which gives everything that a client for one user needs to send queries, with its `activitySource`. How you build an `activitySource` is described in no document, so this code is the only example.

**What the extension sets belongs to the connection, and not to a single call.** A call of the ORM client takes a connection by itself, and can send several statements on it. If each call had to set the user, it would be enough for one to lack it, and a query would return the rows of others ([ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).

Every such extension has to follow three rules:

- **It resets a connection before giving it back to the pool, and destroys it if this fails.** Otherwise, the next request would run with the settings of the last one. On PostgreSQL, `RESET ALL` isn't enough if you have set a role, because it leaves the role as it is. You also need `RESET ROLE`.
- **It takes each connection from the runtime, and never from the driver.** The runtime compares the contract signature before it gives out the first one. If this happened later, it would need a second connection while the first is in use, and a pool with only one would block itself.
- **If several runtimes share a driver, none of them closes it.** Their owner closes the runtimes first, and then the driver, once.

## If your extension sets a user or a role on the connection, no query may run without it

If your extension sets a user or a role on the connection, a query without this setting can return the rows of others, and no error tells you. So the client that you give to the application must have no way to a connection that isn't prepared. Whether a query can run without a user can then be seen from the methods of this client, and nobody has to check every place that sends a query. These are the ways in which it can happen all the same, the most dangerous first:

- **The ORM client goes past your functions.** It doesn't send its statements through your `query` and `execute`, but by way of an *activity*, which it starts through the member `activitySource`. If your client passes on that of the runtime, these statements run without the user. So your client needs an `activitySource` of its own, whose statements run on prepared connections, too. Its activities also need the `scope` `'connection'`, because the cache can store the result of a whole call of the ORM client, and give it to the next user. [Code that wraps a runtime](#code-that-wraps-a-runtime-also-has-to-wrap-activitysource-or-it-misses-the-statements-of-the-orm-client) has to replace the same member.
- **The cache answers one user with the rows of another.** It leaves out queries on a [dedicated connection](the-cache.md#the-cache-never-answers-a-read-in-a-transaction-or-on-a-dedicated-connection), and recognizes them by their `scope`. So you pass `scope: 'connection'` with each plan that you run on your connection.
- **Your class inherits methods that prepare nothing.** `connection()` and `execute()` of the runtime still work, and give or use an ordinary connection. So the application must never get the object itself, but only a client whose methods all use prepared connections.
- **The preparation fails halfway.** For example, the role is set, and the user isn't. Then you run no query on this connection and destroy it, because its state is unknown.
- **A pooler gives each transaction another connection.** What you have set for one user is then on a connection that also serves others. So the application must not connect through such a pooler. Supabase's *transaction pooler* is one ([The extension for Supabase](../extensions/supabase.md#the-role-and-the-user-are-set-on-the-connection-before-a-query-and-reset-afterwards)).

**Send the values as parameters, and never put them into the text of the statement.** A user's name or id comes from outside, and as text it could change the statement, which is an *SQL injection*. PostgreSQL takes no parameter in `SET role = …`, but it does in this function:

```sql
SELECT set_config($1, $2, false)
```

The first parameter is the name of the setting, such as `role`, and the second its value. With `false`, the setting applies to the connection until it is reset, and not only to one transaction.

Supabase's client for its own tables sets no user, on purpose. Why is explained on [The extension for Supabase](../extensions/supabase.md#asservicerole-also-gives-access-to-supabases-own-tables).

## A package can report several statements to middleware as one activity

You start an *[activity](../../glossary.md#activity)* for the call, and send its statements beneath it. A middleware can then show them together, answer the whole call, or act when all of it is final. Without this, the runtime can't know that the statements belong together. It is possible on SQL databases. On MongoDB, middleware sees only single statements.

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

The ORM client uses the same public functions, and has no way of its own into the runtime. It starts an activity even if a call sends only one statement, or none. Otherwise, middleware would see different things for the same code, because how many statements a call needs depends on the database ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).

You choose the `kind`. It has to contain a hyphen, so that it can never be one of the runtime's own. Without one, you get an error. `contentHash` returns a hash of what the call does, for a cache that needs a key, and is called only if a middleware asks for it. `planContentHashOn` gives you the hash of one plan.

**You have to end the activity in every case:** as `succeeded` with the result, as `failed` if your code has thrown an error, or as `stopped` if the user has stopped reading. Otherwise, middleware isn't told of the end, and `db.close()` waits for it forever.

**If several writes belong together, run them with `call.transaction`.** It runs your function in a transaction beneath the activity, and rolls back if the function throws an error:

```ts
await call.transaction(async (tx) => {
  await tx.execute(insertOrder);
  await tx.execute(insertItems);
});
```

If the activity was started in a transaction, this becomes a savepoint of it ([Transactions](transactions.md)).

**If middleware has answered the call, you send nothing.** The framework doesn't know what a possible result of your call is, so you check the answer. If it fits, you end the activity as succeeded, without a result of your own, and return the answer. If it doesn't fit, you end the activity as failed, and don't return it.

The runtime refuses what would make the report to middleware wrong:

- **A statement for an activity that has ended,** or whose transaction is being or has been committed or rolled back. Nothing is sent.
- **A statement on a connection where a transaction was opened after the activity had started, and is still open.** It would run in this transaction, but be reported as committed before the transaction has committed. Send it on the transaction, or start the activity there. On a client with a single connection and no pool, the runtime can't see this if the statement is sent through `db`.
- **An end that comes too early,** while a statement or another activity beneath the activity is still open. The activity then fails, and the error says how many are open. If the runtime ended them silently, nobody would find the mistake.

You can start an activity on the runtime, on a connection or on a transaction. All three run plans with the same two functions, `query` for rows and `execute` for the number of changed rows, so your package can work in the same way on each.

The types that applications see don't show the functions for activities, because an application doesn't need them.

## Code that wraps a runtime also has to wrap `activitySource`, or it misses the statements of the ORM client

If your code replaces `query` and `execute` of a runtime, for example to record each statement, the statements of the ORM client go past it. They are sent by way of an activity, which is started through the member `activitySource`. So your wrapper has to replace four things more:

- `activitySource` itself
- `query` and `execute` of each activity that it starts
- what each activity uses to start further ones, its own `activitySource` and `startActivity`
- `query`, `execute` and `activitySource` of the `tx` that the `transaction` of such an activity gives to its function

An extension that prepares connections doesn't wrap this member, but [supplies one of its own](#if-your-extension-sets-a-user-or-a-role-on-the-connection-no-query-may-run-without-it).

## A runtime of your own has to refuse plans for another contract, and call all middleware in its order

You can also write a whole runtime, which takes the same plans. Applications will use it with the same middleware, so it has to keep the same promises ([ADR 017](../../../architecture%20docs/adrs/ADR%20017%20-%20Extension%20Compatibility%20Policy.md)):

- **It checks the hash of the contract in each plan before it runs the plan,** and refuses a plan for another contract or another target.
- **It never changes a plan.** Whoever wants another query makes a new plan.
- **It calls the hooks of the application's middleware,** those that observe and those that change or answer a query ([Writing a middleware](writing-middleware.md)), in the order in which the middleware is registered.
- **Its documentation says when it calls middleware, and what for.**
- **It doesn't turn an error into a warning** if a plan violates a rule, unless the application has set this explicitly.
