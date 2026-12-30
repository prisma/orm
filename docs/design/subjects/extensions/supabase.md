---
type: Subject Page
title: "The extension for Supabase"
description: "How the extension for Supabase works: the clients for a user, for a visitor and for trusted code on the server, how the user gets onto the connection and off it again, how Supabase's own tables are checked and read, and why no query spans both contracts. For example: a missing role is an error, and a changed Supabase table only a warning. What extensions are in general is explained on Extensions."
x-presents: [POS-35131, POS-97074]
x-belongs-to: /design/subjects/extensions.md
---

# The extension for Supabase

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

Supabase is a service that hosts PostgreSQL databases, and brings tables of its own, for example for the users who sign in. The extension `@prisma/orm-extension-supabase` does two things. It describes Supabase's tables in a contract, so that the application can refer to them. And it brings a client that runs each query as the user for whom it is meant. [Extensions](../extensions.md#on-supabase-the-application-chooses-a-role-before-it-can-query) says why. This page explains how both work.

## `asUser`, `asAnon` and `asServiceRole` each give a client for one role

`supabase()` creates an object without methods for queries.[^POS-83060] Each of these three gives a client that has them:

```ts
const db = await supabase({ contract, url, jwksUrl });

const userDb = await db.asUser(jwt);  // a user who has signed in
const anonDb = db.asAnon();           // a visitor who hasn't
const admin = db.asServiceRole();     // trusted code on the server
```

They correspond to roles that Supabase creates in every database: `authenticated`, `anon` and `service_role`. Each needs to have been granted access to a table before it can query it.[^POS-78096] For the first two, the policies for row-level security then decide which rows a query sees. `service_role` bypasses these policies.

`asUser` checks the token, a *JSON Web Token*, before it takes a connection.[^POS-23525] The token is refused if it has expired or wasn't signed with the right key. The keys come either from the address given as `jwksUrl` or from a secret. The role is taken from the token, and is `authenticated` if the token names none.[^POS-35425]

The application always has to choose one of them, because on Supabase there is no sensible query without a role. If the extension fell back to the role with which the application logs in, it would silently bypass row-level security. This role is used in one place only, [for Supabase's own tables](#asservicerole-also-gives-access-to-supabases-own-tables).[^POS-44128] There it is chosen on purpose, and can be reached only from the client for trusted code, which bypasses row-level security anyway.

## The role and the user are set on the connection before a query, and reset afterwards

When the application runs a query for a user, the extension takes a connection from the pool. It sets the role and the content of the token on it.[^POS-31955] Then it runs the work: a single statement, a whole call of the ORM client with all its statements, or a transaction. All of them run on this connection, so all have the user ([ADR 230](../../../architecture%20docs/adrs/ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)).[^POS-38611]

When the work is done, the extension resets the connection and gives it back to the pool.[^POS-56913] If the reset fails, it destroys the connection instead.[^POS-61901] Otherwise the next request could run as the user of the last one.

Each operation gets a connection for itself in this way. It is held until the operation has ended, and not beyond.[^POS-48659]

The user is set for the connection, and not only for a transaction.[^POS-15984] PostgreSQL could undo a setting for a transaction by itself, but every single statement would then have to run in one.

All this happens below the *middleware*, the code with which an application observes and changes its queries. So a middleware can't leave it out.[^POS-82572] If a middleware answers a query itself, however, the query doesn't reach the connection at all. Prisma ORM's cache therefore neither answers nor stores a query on a held connection, such as that of a client for a user, because its role can decide which rows are returned ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)).[^POS-91226] And the client for a user has no method that gives out the bare connection.[^POS-81174] So whether a query could run without a user can be answered by looking at the methods of this client, and nobody has to check every place that sends a query.

## `asServiceRole` also gives access to Supabase's own tables

An administrator sometimes needs data from Supabase's tables, for example a list of the users who can sign in. The application's contract doesn't have these tables. The client for trusted code therefore has a second one inside it, `admin.supabase`, which works with the extension's contract:[^POS-14302]

```ts
const admin = db.asServiceRole();
const users = await admin.supabase.orm.auth.AuthUser.select('id', 'email').all();
```

Only this client has `supabase`.[^POS-14302] On the clients for users and visitors, it doesn't exist, and TypeScript shows that. Whoever can read these tables usually sees the data of all users, and that is work for trusted code. TypeScript offers the fields that `AuthUser` has in the extension's contract.

**Its queries run as the role with which the application logs in, and not as `service_role`.**[^POS-13756] On Supabase, `service_role` isn't allowed to read the tables of the schema `auth`. The role `postgres`, which stands in a project's connection string, is. So this works in a new project without changing any privileges. An application that logs in with a role of its own has only what this role may do.[^POS-13756]

**It is meant for reading.** The role `postgres` can also write to these tables, and the extension doesn't prevent it.[^POS-87206] But Supabase can change them with a new version. To create users or reset passwords, use Supabase's own API for administrators, which is made to be stable ([ADR 237](../../../architecture%20docs/adrs/ADR%20237%20-%20Supabase-internal%20access%20is%20a%20service_role-only%20secondary%20root.md)).[^POS-21038]

## The application's contract and Supabase's are never merged

The application's client and `admin.supabase` each belong to one contract.[^POS-60586] They share the pool of connections. A plan carries the hash of its contract, and runs only with this contract. A merged contract would have a third hash, which fits neither the application's plans nor the signature in the database.

The ORM client and the query builder of the application offer only its own models and tables, and those of `admin.supabase` only Supabase's.[^POS-18683] So neither can read `Profile` and `AuthUser` together. No transaction spans the two clients, either.[^POS-33090] What connects the two is the foreign key, which the database enforces.

The second client also doesn't compare its contract with the *signature* of the application, the record in the database of which contract the application's tables satisfy.[^POS-24173] It would compare two different contracts.

## `db verify` warns about changed Supabase tables, and fails on a missing role

The extension's contract describes the tables of the schemas `auth` and `storage`, and the three roles. Prisma ORM checks them, but never plans a change to them.[^POS-89758]

- **A different table is a warning.**[^POS-35131] Supabase owns its tables and changes them, and the team can't change them back. A query that uses the changed column can still fail. What Supabase has added is reported only with `--strict`.
- **A missing role is an error,** in `db verify` and in `db sign`.[^POS-97074] It usually means that the application is connected to a database that isn't one of Supabase's.
- **The application's foreign key to a Supabase table is checked with the application's contract,** like any other.[^POS-88267] If it is gone, that is an error.
