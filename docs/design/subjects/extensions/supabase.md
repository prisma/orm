---
type: Subject Page
title: "The extension for Supabase"
description: "How the extension for Supabase works: the clients for a user, for a visitor and for trusted code on the server, how the user gets onto the connection and off it again, how Supabase's own tables are checked and read, and why no query spans both contracts. For example: a missing role is an error, and a changed Supabase table only a warning. What extensions are in general is explained on Extensions."
x-presents: [POS-35131, POS-97074]
x-belongs-to: /design/subjects/extensions.md
---

# The extension for Supabase

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

The extension for Supabase, `@prisma/orm-extension-supabase`, brings a client that runs each query as the user for whom it is meant. It also describes Supabase's own tables in a contract, so that the application can refer to them. Supabase is a service that hosts PostgreSQL databases, and brings tables of its own, for example for the users who sign in.

With this client, the application can send a query only after it has said for whom. On Supabase, the database itself can decide which rows somebody may see, by *row-level security*. The team turns this on for a model with `@@rls`, and writes policies, for example that a user may read only their own profile. To apply a policy, the database has to know for which user a query runs, and in which *role*, such as that of all users who have signed in. If a query lacked this, it could return rows that the user must not see, without any error.

## `asUser`, `asAnon` and `asServiceRole` each give a client for one role

`supabase()` creates an object without methods for queries, and each of these three gives a client that has them:[^POS-83060]

[^POS-83060]: **POS-83060.** The application must choose a role before it can query: what `supabase()` creates has no methods for queries, and `asUser`, `asAnon` and `asServiceRole` each give a client that has them. *Applies to:* The extension for Supabase. If it fell back to the role with which the application logs in, it could silently bypass row-level security, as the role `postgres` does. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query)

```ts
const db = await supabase({ contract, url, jwksUrl });

const userDb = await db.asUser(jwt);  // a user who has signed in
const anonDb = db.asAnon();           // a visitor who hasn't
const admin = db.asServiceRole();     // trusted code on the server
```

With row-level security, a query of the client for a user returns only what the policies allow, although it names no user. If a policy says that users may read only their own profile, this query returns only their own:

```ts
const mine = await userDb.orm.public.Profile.select('id', 'username').all();
```

The three clients correspond to roles that Supabase creates in every database: `authenticated`, `anon` and `service_role`. Each needs to have been granted access to a table before it can query it.[^POS-78096] The team grants this itself, and only for tables with row-level security.[^POS-14625] For the first two, the policies then decide which rows a query sees. Without row-level security, they would see all rows. `service_role` bypasses these policies.

[^POS-78096]: **POS-78096.** Each of the roles `authenticated`, `anon` and `service_role` needs to have been granted access to a table before it can query it. *Applies to:* Supabase, for every table. `service_role` bypasses the policies for row-level security, and not this.
[^POS-14625]: **POS-14625.** The team has to grant Supabase's roles access to the application's tables itself, and should do so only for tables with row-level security. *Applies to:* Applications with the extension for Supabase, for `anon`, `authenticated` and `service_role`. Prisma ORM never plans such a grant. The team writes it in SQL: if `db migrate` changes the database, as a `rawSql` operation in the migration that creates the table. For a table that is already deployed, the team runs the SQL once in each database, and adds the operation to the next migration that changes the contract, not to one that has been applied, nor to one of its own. Until then, it also runs the SQL in each new database. In a namespace other than `public`, the roles also need access to the schema. Supabase's Data API uses the same roles, so access to a table without row-level security exposes all its rows.

`asUser` checks the token, a *JSON Web Token*, before it takes a connection.[^POS-23525] The token is refused if it has expired or wasn't signed with the right key. The keys come either from the address given as `jwksUrl` or from a secret. The role is taken from the token, and is `authenticated` if the token names none.[^POS-35425]

[^POS-23525]: **POS-23525.** `asUser` must check the token before it takes a connection, and refuse one that has expired or wasn't signed with the right key. *Applies to:* The extension for Supabase. The keys come from the address given as `jwksUrl` or from a secret, given as `jwtSecret`. The application must give exactly one of the two, and both or neither is an error.
[^POS-35425]: **POS-35425.** The role of a client from `asUser` must be taken from the token, and be `authenticated` if the token names none. *Applies to:* The extension for Supabase.

The application always has to choose one of the three clients, because on Supabase there is no sensible query without a role. If the extension fell back to the role with which the application logs in, it could silently bypass row-level security, as the role `postgres` does.

## The extension sets the role and the user on the connection

The extension sets the role and the content of the token on a connection before it runs a query for a user there, and resets both afterwards.[^POS-31955] It takes this connection from the pool. This applies to every connection that the client for a user takes. If each query had to bring the user along, one without them would be enough to return the rows of others. This could easily happen, because a call of the ORM client can send several statements. As it is, no place in the code can forget the user ([ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).[^POS-31955][^POS-81174]

[^POS-31955]: **POS-31955.** The extension for Supabase must set the role and the claims on a connection before it runs a query there. *Applies to:* Every query for a user, for visitors who haven't signed in, or for `service_role`. The separate client for Supabase's own tables, `db.asServiceRole().supabase`, sets none. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)
[^POS-81174]: **POS-81174.** A client for a role must never give out a connection without the role and the claims. *Applies to:* The extension for Supabase: the clients for a user, for visitors who haven't signed in and for `service_role`. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)

When the work is done, the extension resets the connection and gives it back to the pool.[^POS-56913] If the reset fails, it destroys the connection instead.[^POS-61901] Otherwise the next request could run as the user of the last one.

[^POS-56913]: **POS-56913.** The extension must reset a connection before it goes back to the pool. *Applies to:* The extension for Supabase, for every connection on which it has set a role. *Why:* [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)
[^POS-61901]: **POS-61901.** If a connection can't be reset, the extension must destroy it. *Applies to:* The extension for Supabase, because the next request could otherwise run as another user. *Why:* [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)

The extension holds the connection until the work on it has ended, and not beyond.[^POS-48659]

[^POS-48659]: **POS-48659.** A connection on which the role and the claims are set must be held until its work has ended, and not beyond. *Applies to:* The extension for Supabase, for example for a single statement or a transaction. What runs in a transaction, also a nested transaction, uses the connection of this transaction.

The user is set for the connection, and not only for a transaction.[^POS-15984] PostgreSQL could undo a setting for a transaction by itself, but every single statement would then have to run in one. So the application must not connect through a pooler that can give each transaction another connection.[^POS-47677]

[^POS-15984]: **POS-15984.** The role and the claims must be set for the connection, and not only for a transaction. *Applies to:* The extension for Supabase, because every single statement would otherwise have to run in a transaction.
[^POS-47677]: **POS-47677.** An application with the extension for Supabase must connect directly or through Supabase's session pooler, and never through its transaction pooler. *Applies to:* The extension for Supabase, because it sets the role and the claims for the whole connection. The transaction pooler has port 6543.

No *middleware*, the code with which an application observes and changes its queries, can leave out the role or the user, because they are set below it.[^POS-82572] If a middleware answers a query itself, however, the query doesn't reach the connection at all. Prisma ORM's cache therefore neither answers nor stores a query on a *dedicated connection*, one that is kept for certain queries, such as that of a client for a user, because its role can decide which rows are returned ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).[^POS-91226] And the client for a user has no method that gives out the bare connection.[^POS-81174] So whether a query could run without a user can be answered by looking at the methods of this client, and nobody has to check every place that sends a query.

Only for Supabase's own tables is there a further client, which uses the role with which the application logs in.[^POS-44128] This is chosen on purpose, and the client can be reached only from the one for trusted code, which bypasses row-level security anyway. The next section explains it.

[^POS-44128]: **POS-44128.** The role with which the application logs in may be used for the application's queries only in one place, for Supabase's own tables. *Applies to:* The extension for Supabase: `db.asServiceRole().supabase`. The runtime itself also reads the contract signature with this role, before a client for a role takes its connection.

[^POS-82572]: **POS-82572.** What an extension sends directly on a connection to set it up must not pass through middleware, so that no middleware can observe, move or remove it. *Applies to:* Extensions that extend the runtime of a SQL database, such as the one for Supabase. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [Runtime and middleware](../runtime-and-middleware.md#an-extension-can-set-up-a-connection-so-that-no-middleware-can-undo-it), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)
[^POS-91226]: **POS-91226.** The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results. *Applies to:* Every read, also an annotated one. *Why:* [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query), [Writing a middleware](../runtime-and-middleware/writing-middleware.md#a-stored-result-can-be-wrong-for-a-read-in-a-transaction-or-on-a-connection-that-somebody-holds)

## `asServiceRole` also gives access to Supabase's own tables

The client for trusted code has a second client inside it, `admin.supabase`, which works with the extension's contract and queries Supabase's own tables.[^POS-14302] An administrator sometimes needs data from them, for example a list of the users who can sign in, and the application's contract doesn't have these tables:

[^POS-14302]: **POS-14302.** The ORM client and the query builder must reach Supabase's own tables only through a separate client, `db.asServiceRole().supabase`. *Applies to:* The extension for Supabase. The clients for a user and for visitors who haven't signed in don't have it. If the application refers to such a table with a foreign key, its own queries can't follow it. *Why:* [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)

```ts
const admin = db.asServiceRole();
const users = await admin.supabase.orm.auth.AuthUser.select('id', 'email').all();
```

Only the client for trusted code has `supabase`.[^POS-14302] On the clients for users and visitors, it doesn't exist, and TypeScript shows that. Whoever can read these tables usually sees the data of all users, and that is work for trusted code. TypeScript offers the fields that `AuthUser` has in the extension's contract.

**The queries of `admin.supabase` run as the role with which the application logs in, and not as `service_role`.**[^POS-13756] On Supabase, `service_role` isn't allowed to read the tables of the schema `auth`. The role `postgres`, which stands in a project's connection string, is. So this works in a new project without changing any privileges. An application that logs in with a role of its own has only what this role may do.[^POS-13756] If the application passes in its own pool, it has to reset what its own code has set on a connection, such as a role, before it gives the connection back.[^POS-97668] The commands and the application should connect as `postgres`. The role `prisma` from Supabase's guide for Prisma doesn't work with the extension, because it can't switch to the three roles.[^POS-46267]

[^POS-13756]: **POS-13756.** The client for Supabase's own tables must set no role, and run as the role with which the application has logged in. *Applies to:* `db.asServiceRole().supabase`, because `service_role` may not read the tables for signing in. If the application logs in with a role of its own, the client has only the rights of this role: without rights on a table, the read fails, and if the role doesn't bypass row-level security, a read can return fewer rows without an error. *Why:* [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-set-up-a-connection-for-example-with-a-users-role-where-no-middleware-can-interfere)
[^POS-97668]: **POS-97668.** An application that passes its own pool to `supabase()` has to reset the settings that its own code has made on a connection, such as a role, before it gives the connection back. *Applies to:* The extension for Supabase. The client for Supabase's own tables, `db.asServiceRole().supabase`, sets no role and would otherwise run with these settings.
[^POS-46267]: **POS-46267.** With the extension for Supabase, the commands and the application should connect as the role `postgres`, and never as the role `prisma` from Supabase's guide for Prisma. *Applies to:* Applications with the extension for Supabase. The role `prisma` has no access to the schema `auth` and can't switch to `anon`, `authenticated` or `service_role`, so no client for a role works with it. An application on Supabase without the extension can use it.

**`admin.supabase` is meant for reading.** The role `postgres` can also write to these tables, and the extension doesn't prevent it.[^POS-87206] But Supabase can change them with a new version. To create users or reset passwords, use Supabase's own API for administrators, which is made to be stable ([ADR 237](../../../architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)).[^POS-21038]

[^POS-87206]: **POS-87206.** The client for Supabase's own tables is meant for reading, although the extension doesn't prevent a write. *Applies to:* `db.asServiceRole().supabase`, because Supabase can change its tables with a new version.
[^POS-21038]: **POS-21038.** To create users or reset passwords, an application should use Supabase's own API for administrators, and not write to its tables. *Applies to:* Applications on Supabase.

## The application's contract and Supabase's are never merged

The application's client and `admin.supabase` each belong to one contract.[^POS-60586] They share the pool of connections. A plan carries the hash of its contract, and runs only with this contract. A merged contract would have a third hash, which neither the application's plans nor the signature in the database contain.

[^POS-60586]: **POS-60586.** The application's client and the client for Supabase's own tables must each belong to one contract, and the two contracts must never be merged. *Applies to:* The extension for Supabase. The two clients share the pool of connections.

The ORM client and the query builder of the application offer only its own models and tables, and those of `admin.supabase` only Supabase's.[^POS-18683] So neither can read `Profile` and `AuthUser` together. No transaction spans the two clients, either.[^POS-33090] What connects the two is the foreign key, which the database enforces.

[^POS-18683]: **POS-18683.** No query of the ORM client or the query builder may span the application's tables and Supabase's own. *Applies to:* The extension for Supabase. The foreign key connects them in the database.
[^POS-33090]: **POS-33090.** No transaction can span the application's client and the client for Supabase's own tables. *Applies to:* The extension for Supabase. The client for Supabase's own tables, `db.asServiceRole().supabase`, has no method for transactions at all.

`admin.supabase` also doesn't compare its contract with the *signature* of the application, the record in the database that says with which of the application's contracts it was last signed.[^POS-24173] It would compare two different contracts.

[^POS-24173]: **POS-24173.** The client for Supabase's own tables must not compare its contract with the contract signature of the application. *Applies to:* `db.asServiceRole().supabase`, because it has a contract of its own.

## `db verify` warns about changed Supabase tables, and fails on a missing role

Prisma ORM checks what the extension's contract lists, but never plans a change to it: the tables of the schemas `auth` and `storage`, and the three roles.[^POS-89758]

[^POS-89758]: **POS-89758.** Prisma ORM must check Supabase's tables and roles, but never plan a change to them. *Applies to:* The schemas `auth` and `storage` and the three roles, in the contract of the extension for Supabase.

- **A missing or different table is a warning.**[^POS-35131] Supabase owns its tables and changes them, and the team can't change them back. A query that uses the changed column can still fail. What Supabase has added is reported only with `--strict`.
- **A missing role is an error,** in `db verify` and in `db sign`.[^POS-97074] It usually means that the application is connected to a database that isn't one of Supabase's.
- **The application's foreign key to a Supabase table is checked with the application's contract,** like any other.[^POS-88267] If the key or its table is gone, that is an error, in `db verify` and in `db sign`.

[^POS-35131]: **POS-35131.** A table or an enum type of Supabase that is missing or differs from the extension's contract must only be a warning. *Applies to:* `db verify` and `db sign`, for the schemas `auth` and `storage`, because Supabase owns them and changes them. This includes columns, indexes and constraints. What the extension's contract doesn't have there, such as a new table or the application's own policy on `storage.objects`, is reported only with `--strict`, and as a warning. Supabase's other schemas are never reported. The exception is a foreign key of the application to such a table: if the key or its table is gone, both commands fail, unless the application's own table has the control policy `observed`. A missing role is an error, too. *Why:* [Extensions](../extensions.md#an-extensions-tables-have-their-own-contract-and-the-applications-models-can-refer-to-them)
[^POS-97074]: **POS-97074.** If one of Supabase's roles is missing in the database, `db verify` and `db sign` must fail. *Applies to:* The roles `anon`, `authenticated` and `service_role`, in the contract of the extension for Supabase. `db sign` then doesn't sign this contract. It still signs the application's if the database satisfies that one, but fails all the same.
[^POS-88267]: **POS-88267.** A foreign key of the application to a table of an extension must be checked with the application's contract, and be an error if the key or the table to which it refers is gone. *Applies to:* `db verify` and `db sign`, for example for a foreign key to Supabase's `auth.users`. If the application's own table has the control policy `observed`, it is only a warning, as for any other foreign key.
