---
type: Subject Page
title: "Errors"
description: "What an error of Prisma ORM tells a person, a program or an agent: the kinds of errors, their fields and codes, what stays the same between versions, what it may advise, when a mistake is found, how the errors of SQL databases arrive, what is a bug, a finding or only a warning, and which data is safe to pass on. For example: no error advises the user to reset a database. Which errors one part has belongs to the page on that part, and how a command prints them to \"Command line\"."
x-presents: [POS-37063]
x-belongs-to: /design/overview.md
---

# Errors

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Every error of Prisma ORM is meant to tell its reader why something went wrong, and what to do next.[^POS-97775] Prisma ORM is designed for agents as well as for people, and scripts and applications also have to react to errors. So an error has a text for people, and its facts as data for programs.[^POS-63001]

The example on this page is a small application with a PostgreSQL database. A web page shows the users of one country. The country stands in the URL, as in `/users?country=DE`. The application has this model:

```prisma
model User {
  id      Int    @id @default(autoincrement())
  email   String @unique
  country String

  @@map("users")
}
```

The team adds a field, `city String?`. It then runs `prisma contract emit`, which writes the *[contract](../glossary.md#contract)*, the file that describes the data that the application needs. But it forgets to plan the *[migration](../glossary.md#migration-noun)*, the versioned change that adds the column to the database. The deploy runs `prisma db migrate --json`, and gets the following error, shown here without some of its fields. Migrations connect one contract with another in a graph, and the text calls a migration an *edge* of this graph:

```json
{
  "code": "MIGRATION.PATH_UNREACHABLE",
  "summary": "Current contract has no planned migration path",
  "why": "No migration edge connects \"9f1e02ab…\" to the target \"4b1c77d0…\" in contract space \"app\". …",
  "nextActions": [
    { "kind": "run-command", "label": "Plan the missing edge", "command": "prisma migration plan --from 9f1e02ab…" },
    { "kind": "run-command", "label": "Apply it", "command": "prisma db migrate" }
  ],
  "meta": { "kind": "pathUnreachable", "spaceId": "app", "fromHash": "9f1e02ab…", "targetHash": "4b1c77d0…" }
}
```

The first hash belongs to the contract that the database's *[contract signature](../glossary.md#contract-signature)* names, the record of the contract that it last satisfied. The second one belongs to the new contract ([Migrations](migrations.md)). The reader now knows that a migration is missing, and which commands plan and run it.

Which errors a part of Prisma ORM has is explained on the page about that part, and the [error reference](../../reference/error-reference.md) lists all codes.

## Prisma ORM has errors with a code, errors from a SQL database, and errors that report a bug

A program recognizes each of them in another way:

- **An error with a code of Prisma ORM,** such as `MIGRATION.PATH_UNREACHABLE`, reports what Prisma ORM has found itself. The commands also report this way what a database or the network has caused.[^POS-88397] The function `isStructuredError` recognizes it, and the next section describes its fields.[^POS-42660]
- **An error from a SQL database** reaches the application when one of its queries fails there. It is a `SqlQueryError` or a `SqlConnectionError`, which have [other fields](#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database). A program recognizes the one by `SqlQueryError.is`, and the other by `SqlConnectionError.is`.[^POS-98697]
- **An `InvariantError`** reports a bug in Prisma ORM. It has no code.[^POS-69425]

What a command was asked to look for is no error, but a *finding*.[^POS-17716] The table shows all four cases:

| Case | In the example | Who can do something | How it is reported |
| --- | --- | --- | --- |
| The user can correct something | The web page is opened without a country | Whoever wrote the code or gave the command | An error with a code |
| Something outside Prisma ORM fails or refuses | The database can't be reached, or an email address is taken | The application, or whoever runs the database | A query throws an error from the SQL database. A command reports an error with a code |
| A command finds what it was to look for | `db verify` finds no column `city` | The team | A finding in the result of the command |
| Prisma ORM has a bug | A state that should be impossible | The developers of Prisma ORM | An `InvariantError` |

## An error with a code can also give the cause and the next steps

- `code` is the name by which a program recognizes the error.
- `message` says what happened. In the JSON of a command, as above, it is called `summary`.
- `why` gives the cause.
- `nextActions` lists what the reader can do next.
- `meta` has the facts that belong to the code, such as the two hashes.
- `where` names the file, and the line if there is one.

The code and the message are always there, and the others only if they have something to say.[^POS-28258] If the reader can do nothing, for example, there is no next step. Apart from the name `summary` and [a few details](errors/fields.md), these fields are the same for a command and inside the application. So whoever knows one form can read the other ([ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

A next step is data, too. In the sentence "Plan the migration with `migration plan`, or restore the deleted one", an agent would first have to find the two actions and the command. So each step says of which kind it is, for example a command to run, a file to edit, or a choice that the user has to make.[^POS-89214] A command can be run as it is written, except where only the user can supply something.[^POS-13414] This place is marked with angle brackets, as in `<name>`. [The fields of an error](errors/fields.md) lists all fields and kinds.

## Programs compare an error's code, and never its text

A code such as `ORM.ARGUMENT_INVALID` consists of a namespace and a name. The namespace says in which kind of work something went wrong.[^POS-47757] `ORM` stands for writing a query with the ORM client or the query builder, `CONTRACT` for the contract, `MIGRATION` for migrations, and `DRIVER` for the exchange with the database. It doesn't say which database is in use, or which package of Prisma ORM found the mistake. Only an extension can have a namespace with its own name. So the code stays the same if a check moves from one package to another.[^POS-21295] Prisma 8 will never have numbers such as Prisma 7's `P2002`, which nobody understands without a table[^POS-20368] ([ADR 305](../../architecture%20docs/adrs/ADR%20305%20-%20Prisma%208%20has%20no%20P2002-style%20error%20codes.md)).

In everything that is *Generally Available*, the highest level of maturity, codes, fields and the data in `meta` keep their names within a major version, and fields their types. None of them is removed.[^POS-36023] Three things can change in any release: the text, the suggested steps, and how Prisma ORM handles the failure.[^POS-88438] So a program compares the code and never the text[^POS-96068] ([Versioning](../../oss/versioning.md#what-stays-compatible)).

A release can also add codes, fields, and data in `meta`.[^POS-52529] Without new codes, a new kind of failure would have to use an existing one, which would then mean two things. So a program has to accept fields that it doesn't know, and needs a branch for unknown codes[^POS-61229] ([ADR 341](../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

In the application, somebody opens the web page without a country. The code has declared `country` as a `string`, but its value is `undefined`. The ORM client refuses the query, because without this filter it would return the users of all countries.[^POS-86182] The application answers that the request was wrong:

```ts
import { isStructuredError } from '@prisma/orm-postgres/runtime';

try {
  return await db.orm.public.User.where({ country }).all();
} catch (error) {
  if (
    isStructuredError(error) &&
    error.code === 'ORM.ARGUMENT_INVALID' &&
    error.meta?.['problem'] === 'undefined-filter-value'
  ) {
    return badRequest();
  }
  throw error;
}
```

Many wrong arguments share the code `ORM.ARGUMENT_INVALID`. For most of them, `meta` has the field `problem`, which says what is wrong.[^POS-77094] The error reference lists its values, and [ADR 351](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md) defines the one for a missing filter value. A release can add values here, too, so a program that tells them apart also needs a branch for others.[^POS-97530]

`isStructuredError` recognizes an error by its code and message, and not by its class, so it works even if a project contains two copies of a package.[^POS-42660]

## Queries throw their errors, and `migrate` and `dbUpdate` return theirs in a result

If a query fails, the error is thrown, either by the call that builds the query or when its rows are read.[^POS-64972] So the application uses `try` and `catch`. An error also ends a loop over the rows.

`migrate` belongs to the *[control client](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)*, with which a program in TypeScript does the work of the commands. If `migrate` can't do its work, it returns the error in a result, and so do `dbInit`, `dbUpdate` and `dbSign`.[^POS-71379] `ok` says whether the function has succeeded. If so, the result has a `value`, and otherwise the error, as `failure`[^POS-60997] ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

The program still needs `try` and `catch`, because `connect()` of the control client throws if the database can't be reached, and a bug is thrown, too.

## An error is created where the mistake is found, and isn't replaced on the way

Prisma ORM writes an error in the place where it finds the mistake, because the code there knows what exactly has failed.[^POS-70472] It writes the code, the cause and usually the next steps. In the example, `db migrate` had both contracts before it, and could write the right hash behind `--from`. No other part then puts a message such as "the migration failed" in place of this one, or copies the error into another kind, because it would lose whatever it forgets to copy[^POS-46960] ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

What another part knows in addition can still be added:

- **Code that understands an error can put one of its own around it,** and keeps the first in the field `cause`.[^POS-94182] This is above all for faults from outside, such as a file that can't be read.
- **If a migration fails while it runs, the command adds the next steps.** The part that runs it, the *runner*, reports only the facts.[^POS-70648] Only the command knows what the user has typed, and in which folder.

## No error advises resetting a database or changing its policies

No error recommends resetting or dropping a database to solve a problem with a migration, a contract or its signature, and Prisma ORM has no command for a reset.[^POS-37063] The reason is that an agent acts on what an error offers. With this advice, it could delete the data to get rid of the error ([ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)).

A team can also record rules in a database. The *change policy* says, for example, that only migrations may change it, and the *data protection policy* that no data may be lost ([Migrations](migrations.md#a-team-can-record-in-a-database-which-changes-are-allowed-there)). If one of them forbids something, the error says how to correct the refused work, or, if this can't be done, to tell the owner of the database.[^POS-49880] It doesn't suggest changing the policy, not even to a stricter one, because such a change has to be the team's own decision.[^POS-98072] If the user has asked for the change with a flag, the advice repeats this flag.[^POS-56954] And if a recorded policy can't be read because it isn't valid, the error says to ask the owner to correct it[^POS-29105] ([Changing a database](migrations/changing-a-database.md)).

If somebody tries to add the missing column to production with `prisma db update`, which works without a migration, and the change policy allows only migrations, the command refuses. Its next step is to plan a migration and run it with `db migrate`.[^POS-79018]

Sometimes no command helps. If the version of the database lacks a *[capability](../glossary.md#capability)*, a feature that the contract requires, the error names it and offers no command ([Capabilities](databases/capabilities.md)).[^POS-80263]

## Prisma ORM catches mistakes in the editor, while emitting, and before a statement is sent

It reports a mistake as early as it can, because a mistake does more damage the later it is found:[^POS-33392]

- **While somebody writes a query,** TypeScript compares it with the contract. It marks `where({ contry: 'DE' })`, because `User` has no such field.[^POS-95194] In raw SQL, it can't check the names.
- **When the contract is emitted,** Prisma ORM checks that the models make sense in themselves, and needs no database for this.[^POS-54679] If somebody writes `@@index([contry])` in the Prisma schema, the error names the file and the line.[^POS-35112] It can report several mistakes in one run.[^POS-39808] The place stands only in the error and never in the contract, so the contract doesn't depend on the file in which a model stands.[^POS-97115]
- **Before a migration runs,** `migration check` finds migrations that are damaged, from the files alone.[^POS-87424] `db migrate --dry-run` reads the database as well, and would have reported the missing migration of the example before the deploy.
- **Before a statement is sent,** Prisma ORM checks what TypeScript couldn't see.[^POS-77818] This is how it found the missing country. It also refuses some values, because their type can't represent them exactly ([Types and values](types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)).[^POS-94379]
- **When the statement runs,** the database finds what only it can know, for example that an email address is taken.

If the code had declared `country` as `string | undefined`, TypeScript would have refused the query while it was written. The ORM client checks it all the same, because a type can be wrong, and JavaScript has none[^POS-86182] ([ADR 351](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)).

## `SqlQueryError` and `SqlConnectionError` have the same form for every SQL database

Prisma ORM brings the errors of all SQL databases into the same form,[^POS-99698] so that an application can handle them without knowing which database it has. A query that fails there throws one of two kinds:

- **A `SqlQueryError` means that the database has answered, and has refused something.**[^POS-36120] Mostly this is a statement, because of a constraint, a missing permission or a mistake in the SQL. It can also be the connection, if the server answers but refuses it: on PostgreSQL and MySQL, because the password is wrong, the database doesn't exist, or too many connections are open. `sqlState` says in five characters what kind of refusal it is, if this is known.[^POS-80194] `constraint` names the violated constraint, if the database gives its name.
- **A `SqlConnectionError` means that there was no working connection.**[^POS-79865] The server couldn't be reached, or the connection broke. On SQLite, it also means that the database is locked. If `transient` is `true`, another attempt might succeed.[^POS-17865]

In the application, a new user signs up with an email address that somebody else already has. PostgreSQL refuses the row, with the `sqlState` `23505`: a value that has to be unique is taken. In the example, this can only be the email address, because the database generates the `id`:

```ts
import { SqlQueryError } from '@prisma/orm-family-sql/errors';

try {
  await db.orm.public.User.create({ email, country });
} catch (error) {
  if (SqlQueryError.is(error) && error.sqlState === '23505') return emailTaken();
  throw error;
}
```

SQLite reports a violated unique constraint with a number of its own. Prisma ORM turns it into `23505`, so the same comparison works there, too.[^POS-69407] The original error is in `cause`, for whoever needs a detail that only this database supplies.[^POS-69380]

In a few situations, the application gets an error with a code instead. If the commit of a transaction fails, this is `RUNTIME.TRANSACTION_COMMIT_FAILED`, with the reason in `cause`.[^POS-62641] If a query on PostgreSQL takes longer than the limit set for the library `pg`, the error of `pg` gets the code `DRIVER.QUERY_TIMEOUT`.[^POS-25978] And if a request opens its own connection with the [serverless client](runtime-and-middleware/client.md), a failure there is `DRIVER.CONNECTION_FAILED`.[^POS-43274]

After a connection has failed, or the time limit of a statement has passed, a driver for a SQL database doesn't send the statement again, because the database may have run it already.[^POS-15191] The application decides whether a second attempt is safe ([Runtime and middleware](runtime-and-middleware.md#if-the-connection-to-a-sql-database-breaks-the-application-gets-an-error-and-decides-itself-whether-to-retry)).

## An `InvariantError` reports a bug in Prisma ORM

A bug shows in a state that should be impossible. Prisma ORM can't go on reliably from there, so it stops at once.[^POS-77645] An `InvariantError` has no code, because it isn't meant to be handled. It keeps its *stack trace*, the list of the calls that led to it, and a command asks the user to report it.[^POS-53256] If a bug looked like an ordinary error, it would stay hidden.

So whoever writes an error for something that was to be expected gives it a code of its own.[^POS-15217] Without one, nobody could tell it from a bug ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

## `db verify` reports a difference as a finding, and not as an error

`db verify` compares a database with the contract. If it finds that production has no column `city`, it has done its work. The missing column is a *finding*, a part of its result, and `ok` is `true`.[^POS-17716][^POS-33773] A script sees by the [exit code](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem) that there are findings. If `db verify` can't reach the database, it knows nothing about the column. Only this is an error, with `ok` as `false`.

In JSON, the findings stand in the list `diagnostics`. Each has [the same fields as an error with a code](errors/fields.md).[^POS-38347][^POS-36863]

## Prisma ORM warns about a problem that needn't stop the work

When a migration has run, Prisma ORM records in the database which contract it now satisfies. This is the *[contract signature](../glossary.md#contract-signature)*. Suppose that the new version of the application starts a minute before the migration has added `city`. A client for a SQL database then checks the contract signature, finds the old contract there, and writes a warning to its log.[^POS-35519] It runs the queries all the same, because an application must not stop over a record that Prisma ORM keeps for itself.[^POS-20659] The web page fails during this minute, because its query asks for all fields, also for `city`. A query for the email addresses alone works ([ADR 333](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)).

Without a logger of the application's own, the client's warnings go to the console.[^POS-55053] Otherwise nobody would learn of these problems ([ADR 340](../../architecture%20docs/adrs/ADR%20340%20-%20The%20client%20logs%20to%20the%20console%20when%20given%20no%20log.md)).

If a warning gives advice that its reader can't follow, it comes back whatever they do. It teaches them to ignore warnings, also those that matter. So there are limits to what we warn of. Suppose that the team later lets Supabase sign its users in, and that a model of the application refers to Supabase's table of users:

- **A warning advises only what its reader can do.**[^POS-77631] If Supabase drops an index of its own table, `db verify` states this as a warning. It gives no advice to restore the index, because the table belongs to Supabase ([Principles](../principles.md#advice-the-user-can-follow-a-warning-advises-only-what-its-reader-can-do)).
- **What the author has written on purpose is normally no reason for a warning.**[^POS-74182] With `onDelete: Cascade` in the relation, the database also deletes the row of the application when Supabase deletes the user. Prisma ORM doesn't warn, because the author has chosen this in the code.
- **Prisma ORM says what it has left out or couldn't check,** because the user would otherwise take the result for complete.[^POS-26187] If a table is marked as `external`, because somebody else changes it, `migration plan` leaves changes to it out of the migration, and names the table in a warning.

If the same warning applies to many objects of one contract, it is given once, with a list of their names[^POS-48949] ([Writing an error or a warning](errors/writing-errors.md#warnings-of-the-same-kind-are-collected-and-shown-together)).

## `meta` is safe to log, but `cause` and `detail` aren't always

`meta` can be written to a log or handed to an agent: it must be safe to pass on, and must contain no secrets[^POS-31760] ([ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)). For example, if a command can't reach the database, `meta` has the parts of its address, but not the password. The commands also remove passwords from what they print.[^POS-97948]

This isn't a promise about everything that hangs on an error.[^POS-24493] `cause` contains the original error of the database or a library, unchanged. A `SqlQueryError` also has the field `detail`, with what the database says in addition. If an email address is taken, PostgreSQL quotes it there. So it isn't enough to remove `cause`: an application that writes whole errors to a log has to decide who may read them.[^POS-57988]

If a value in the database can't be converted for the application, the error names the *[codec](../glossary.md#codec)*, the part that converts it, and usually the table and the column.[^POS-76687] The preview of the value in it shows at most a short piece.[^POS-19532]

