---
type: Subject Page
title: "Errors"
description: "What an error of Prisma ORM tells a person, a program or an agent: the kinds of errors, their fields and codes, what stays the same between versions, what it may advise, when a mistake is found, how the errors of SQL databases arrive, what is a bug, a finding or only a warning, and which data an error can contain. For example: no error advises you to reset a database. Which errors one part has belongs to the page on that part, and how a command prints them to \"Command line\"."
x-presents: [POS-37063]
x-belongs-to: /design/overview.md
---

# Errors

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

An error of Prisma ORM says what went wrong and, if it can, why and what you can do next,[^POS-97775] as text for people and as data for programs.[^POS-63001] With three exceptions, an error has a code,[^POS-15217] such as `MIGRATION.PATH_UNREACHABLE`, by which a program recognizes it, so it never has to interpret a sentence.[^POS-96068] This is most important for software agents, which do what an error says.[^ASM-930728]

[^POS-97775]: **POS-97775.** Every error is meant to tell its reader why something went wrong, and what to do next. *Scope:* Every error with a code of Prisma ORM. If the reader can do nothing, it suggests no next step.
[^POS-63001]: **POS-63001.** An error must have a text for people, and its facts as data for programs. *Scope:* Every error with a code of Prisma ORM. *Explained in:* [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)
[^POS-15217]: **POS-15217.** An error for something that was to be expected must have a code, so that nobody takes it for a bug. *Scope:* Every error that Prisma ORM writes for a mistake or a failure that it has found itself. The errors of a SQL database, `SqlQueryError` and `SqlConnectionError`, are recognized by their kind and not by a code, and on MongoDB, a query can fail with an error of MongoDB's own library (POS-897967). `TypeError` and `RangeError` are allowed for what they mean in JavaScript. *Explained in:* [The fields of an error](errors/fields.md#the-fields-of-an-error)
[^POS-96068]: **POS-96068.** A program that has to tell two errors or two findings apart must compare their codes, and not the text or the exit code. *Scope:* Every script, pipeline, agent and application that handles errors of Prisma ORM. If several failures share a code, a field in `meta`, such as `problem`, may tell them apart. For an error that a SQL database reports for a query, the application compares `sqlState` and the name of the constraint. *Explained in:* [Command line](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-failure-and-4-to-99-a-found-problem), [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)
[^ASM-930728]: **ASM-930728.** A software agent does what a message says. *Explained in:* [Principles](../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [The change policy and the data protection policy](migrations/policies.md#no-error-message-suggests-changing-a-policy)

The first exception is an error that reports a bug in Prisma ORM.[^POS-69425] The other two come from a query of your application that fails in the database. On a SQL database, most of these errors have a form of their own, which is the same for all SQL databases.[^POS-99698] On MongoDB, your application can get the error of MongoDB's own library.[^POS-897967]

[^POS-69425]: **POS-69425.** A bug in Prisma ORM must be reported as an `InvariantError`, which has no code. *Scope:* Every state that should be impossible. Nobody is meant to handle this error. *Explained in:* [Glossary](../glossary.md#invariant), [Writing an error or a warning](errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-99698]: **POS-99698.** The errors of a SQL database must reach the application in a form that is common to all SQL databases. *Scope:* Every SQL database: a query that fails there throws a `SqlQueryError` or a `SqlConnectionError`. An application on MongoDB doesn't get these two. Some failures have an error with a code instead, such as a commit that fails (POS-62641), a query that takes longer than the limit set for `pg` (POS-25978), and a serverless client that can't open its connection (POS-43274). POS-88397 names them all. *Explained in:* [Databases](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Adding a database](databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection), [Writing an error or a warning](errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-897967]: **POS-897967.** If a query fails in MongoDB, the application may get the error of MongoDB's own library, such as a `MongoServerError`. *Scope:* Applications on MongoDB, for which `SqlQueryError` and `SqlConnectionError` don't exist. A command reports such a failure as an error with a code (POS-88397).

The examples come from a small application with a PostgreSQL database. A web page shows the users of one country, which is a part of the URL, as in `/users?country=DE`. The application has this model:

```prisma
model User {
  id      Int    @id @default(autoincrement())
  email   String @unique
  country String

  @@map("users")
}
```

If a migration is missing, the command that runs migrations stops, and its error says how to plan the missing one.[^POS-924733] Suppose that a software agent works on your application, and has added the field `city String?` to the model. It has emitted the new *[contract](../glossary.md#contract)*. It binds your application and its database: the database must have what the contract lists, your application may use nothing else, and Prisma ORM enforces this. But the agent has forgotten to plan the *[migration](../glossary.md#migration-noun)*, the versioned change that adds the column. So on its development database, `prisma db migrate --json` stops with this error, shown here without some of its fields. *Edge* is another word for a migration:

[^POS-924733]: **POS-924733.** If no migration leads to the target contract, `db migrate` must stop, and its error must say how to plan the missing one. *Scope:* Every target, with the code `MIGRATION.PATH_UNREACHABLE`. If the signature of the database names a contract that isn't in the migration graph, POS-10450 says what the error gives.

```json
{
  "code": "MIGRATION.PATH_UNREACHABLE",
  "summary": "Current contract has no planned migration path",
  "nextActions": [
    { "kind": "run-command", "label": "Plan the missing edge", "command": "prisma migration plan --from 9f1e02ab…" },
    { "kind": "run-command", "label": "Apply it", "command": "prisma db migrate" }
  ],
  "meta": { "fromHash": "9f1e02ab…", "targetHash": "4b1c77d0…" }
}
```

The first hash belongs to the contract that the database's *[contract signature](../glossary.md#contract-signature)* names. This record says with which contract the database was last signed. The second one belongs to the new contract ([Migrations](migrations.md)). So the agent knows that a migration is missing, and which commands plan and run it. You can review the migration before it reaches production.

Which errors a part of Prisma ORM has is explained on the page about that part, and the [error reference](../../reference/error-reference.md) lists all codes.

## An error that Prisma ORM finds itself has a code

Most queries of your application that fail in the database give an error without a code, and so does a bug in Prisma ORM. An error with a code says that Prisma ORM couldn't do what was asked.[^POS-250413] And a *finding* is no error: a command was asked to look for a problem, and has found it.[^POS-17716] The kind also tells you who can correct the cause:

[^POS-250413]: **POS-250413.** If the work can't be done as the user has asked for it, code must report an error with a code, and otherwise at most a warning. *Scope:* All code of Prisma ORM that has a problem to report which is neither a finding (POS-434993) nor a bug (POS-69425). The cause may be a mistake of the user, a missing file or a server out of reach. *Explained in:* [Writing an error or a warning](errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-17716]: **POS-17716.** What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error. *Scope:* Every command whose job is a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. `db sign` is no such command, although it checks the database first: if it leaves a contract space unsigned, it fails with an error. *Explained in:* [Glossary: Finding](../glossary.md#finding), [Glossary: `db verify`](../glossary.md#db-verify), [Command line](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](command-line/what-a-script-can-rely-on.md), [Writing a command](command-line/writing-a-command.md#a-command-has-its-own-exit-code-only-if-scripts-need-it), [Writing an error or a warning](errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)

| What the program receives | When | Who can do something |
| --- | --- | --- |
| An **error with a code** | Prisma ORM has found that it can't do what was asked, for example because the web page was opened without a country. Commands also report this way that a database or the network has failed[^POS-88397] | You, if you wrote the code or gave the command, or whoever runs the database |
| A **`SqlQueryError`** or a **`SqlConnectionError`** | A query has failed in a SQL database, for example because an email address is taken[^POS-99698] | Your application, or whoever runs the database |
| An error of **MongoDB's own library**, such as a `MongoServerError` | A query has failed in MongoDB[^POS-897967] | Your application, or whoever runs the database |
| An **`InvariantError`** | Prisma ORM has a bug[^POS-69425] | The developers of Prisma ORM |
| A **finding** | A command has found what it was asked to look for, for example `db verify` that the column `city` is missing. This is no error[^POS-17716] | You |
| A **warning** | The work can be done, but there is something that you should know[^POS-250413] | It depends on the warning |

[^POS-88397]: **POS-88397.** A command must report a failure of the database or the network as an error with a code of Prisma ORM. *Scope:* Every command, with two exceptions: `orm init --probe-db` only warns if the check of the server fails, unless `--strict-probe` is passed, and a failure to send a telemetry report stays invisible. In the application, a query that fails in a SQL database throws a `SqlQueryError` or a `SqlConnectionError`, with these exceptions, which are errors with a code: a commit or rollback that fails, a query that exceeds the time limit of `pg`, a prepared statement on PostgreSQL that fails again after it was prepared anew, and a serverless client that can't connect.

A program recognizes the first two kinds of errors by a function:

- **`isStructuredError(error)`** is true of an error with a code.[^POS-42660] The next section describes its fields.
- **`SqlQueryError.is(error)`** and **`SqlConnectionError.is(error)`** recognize the errors of a SQL database,[^POS-98697] which have [other fields](#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database).

[^POS-42660]: **POS-42660.** A program must be able to recognize an error with a code of Prisma ORM by its code and message, without its class. *Scope:* `isStructuredError`, for example between the code for commands and the code for queries, in a project with two copies of a package, or after an error was sent over a network with its `message`. It checks only that there is a message and a code of the right form, so it also accepts an object like this that somebody else has built. It doesn't recognize the JSON of a command, which has a `summary` and no `message`: there, a program reads `code` directly. *Explained in:* [The fields of an error](errors/fields.md#isstructurederror-recognizes-an-error-by-its-fields-not-its-class)
[^POS-98697]: **POS-98697.** A program recognizes the errors of a SQL database with `SqlQueryError.is` and `SqlConnectionError.is`, and must not use `instanceof`. *Scope:* Every application on a SQL database.

An `InvariantError` isn't meant to be handled. Pass it on, like every other error that your program doesn't recognize.[^POS-923230]

[^POS-923230]: **POS-923230.** A program that handles errors has to pass on an `InvariantError` and every other error that it doesn't recognize. *Scope:* Every program, because a bug isn't meant to be handled, and an error that is swallowed stays hidden.

## An error can give its cause and the next steps

- `code` is the name by which a program recognizes the error.[^POS-28258]
- `message` says what happened. In the JSON of a command, as above, it is called `summary`.[^POS-31691]
- `why` gives the cause.[^POS-97775]
- `nextActions` lists what you can do next.[^POS-89214]
- `meta` has the facts that belong to the code, such as the two hashes.[^POS-63001]
- `where` names the file, and the line if there is one.[^POS-516907]

[^POS-28258]: **POS-28258.** An error must always have a code and a message, and other fields only if they have something to say. *Scope:* Every error with a code of Prisma ORM, inside a program. The other fields are `why`, `nextActions`, `where`, `meta`, `severity`, `cause` and `docsUrl`. In the JSON of a command, `nextActions` and `severity` are always there, too. *Explained in:* [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)
[^POS-31691]: **POS-31691.** In JSON, the field `summary` must take the place of `message`. *Scope:* Every error and finding that a command prints with `--json`. *Explained in:* [The fields of an error: Only `code` and `message` are always there](errors/fields.md#only-code-and-message-are-always-there), [The fields of an error: In JSON, `summary` replaces `message`, and `cause` is left out](errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out)
[^POS-89214]: **POS-89214.** Each next step of an error must be data, with its kind, and with a command or an address in a field of its own. *Scope:* Every error with a code and every finding, so that a program needn't take a sentence apart. *Explained in:* [Command line: With `--json`, a command prints one document with a published schema](command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Command line: An error says why it happened and what to do next](command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)
[^POS-516907]: **POS-516907.** The field `where` of an error must name a file that is concerned, as `path`, and the `line` if there is one. *Scope:* Every error and finding with a code of Prisma ORM that has this field, for example with the file of a ref. For a mistake in the contract source, it is the place of the mistake (POS-35112). *Explained in:* [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)

The code and the message are always there, and the others only if they have something to say.[^POS-28258] If you can do nothing, for example, there is no next step. Apart from the name `summary` and [a few details](errors/fields.md), these fields are the same for a command and inside the application.[^POS-691736] So if you know one form, you can read the other ([ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

[^POS-691736]: **POS-691736.** An error must have the same fields whether a program has caught it or reads it in the JSON of a command. *Scope:* Every error with a code of Prisma ORM, with these differences in JSON: `summary` takes the place of `message` (POS-31691), `cause` is missing (POS-58640), `nextActions` and `severity` are always there (POS-55750, POS-33970), and `docsUrl` may be added (POS-85289). *Explained in:* [The fields of an error: The fields of an error](errors/fields.md#the-fields-of-an-error), [The fields of an error: In JSON, `summary` replaces `message`, and `cause` is left out](errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out)

A next step is data, too. In the sentence "Plan the migration with `migration plan`, or restore the deleted one", an agent would first have to find the two actions and the command. So each step says of which kind it is, for example a command to run, a file to edit, or a choice that you have to make.[^POS-75205] A command can be run as it is written, except where only you can supply something.[^POS-89214][^POS-13414] This place is marked with angle brackets, as in `<name>`. [The fields of an error](errors/fields.md) lists all fields and kinds.

[^POS-75205]: **POS-75205.** The `kind` of a next step must tell a program what the reader has to do, and which other field to read. *Scope:* Every next step: `run-command`, `edit-file`, `open-url`, `user-choice` or `done`. *Explained in:* [Command line: With `--json`, a command prints one document with a published schema](command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Command line: An error says why it happened and what to do next](command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [The fields of an error](errors/fields.md#the-kind-of-a-next-step-says-what-you-have-to-do)
[^POS-13414]: **POS-13414.** In a command that a next step gives, what only the user can supply must be left open in angle brackets, and the rest must be ready to run. *Scope:* Every error and finding. The address of a database is left open, too, because it can contain a password. *Explained in:* [Command line](command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [The fields of an error](errors/fields.md#the-kind-of-a-next-step-says-what-you-have-to-do)

## Programs compare an error's code, and never its text

A code such as `ORM.ARGUMENT_INVALID` consists of a namespace and a name. The namespace says in which kind of work something went wrong.[^POS-47757] `ORM` stands for writing a query with the ORM client or the query builder, `CONTRACT` for the contract, `MIGRATION` for migrations, and `DRIVER` for the exchange with the database.[^POS-18001] It doesn't say which database is in use, or which package of Prisma ORM found the mistake, so the code stays the same if a check moves from one package to another.[^POS-21295] An extension can have a namespace with its own name.[^POS-66437] Prisma 8 will never have numbers such as Prisma 7's `P2002`, which nobody understands without a table[^POS-20368] ([ADR 305](../../architecture%20docs/adrs/ADR%20305%20-%20Prisma%208%20has%20no%20P2002-style%20error%20codes.md)).

[^POS-47757]: **POS-47757.** The namespace of a code must say in which kind of work something went wrong, and not which database is in use or which package found the mistake. *Scope:* Every error and finding. Only an extension can have a namespace with its own name. If only one database can have a problem while a query runs, a field in `meta` names it. *Explained in:* [Glossary](../glossary.md#error-code), [Writing an error or a warning](errors/writing-errors.md#a-codes-namespace-says-what-kind-of-work-went-wrong)
[^POS-18001]: **POS-18001.** Prisma ORM's own codes may use only the namespaces `CONFIG`, `CLI`, `CONTRACT`, `PSL`, `PLAN`, `RUNTIME`, `ORM`, `DRIVER` and `MIGRATION`. *Scope:* Every code of Prisma ORM itself. `CONFIG` is for loading and checking the config and for something required that it lacks, `CLI` for how a command was called and for setting up a project, `CONTRACT` for writing, emitting and validating a contract and for whether a database satisfies it, `PSL` for the text of a Prisma schema, `PLAN` for planning a query, `RUNTIME` for running one, `ORM` for writing one with the ORM client or the query builder, `DRIVER` for the exchange with the database, and `MIGRATION` for writing, planning and running migrations. An extension can also have a namespace with its own name. *Explained in:* [Writing an error or a warning](errors/writing-errors.md#a-codes-namespace-says-what-kind-of-work-went-wrong)
[^POS-21295]: **POS-21295.** A code must stay the same if the check for it moves from one package to another. *Scope:* Every code of Prisma ORM, for example if a check moves from the code for one database to the code that all share. *Explained in:* [Writing an error or a warning](errors/writing-errors.md#a-codes-namespace-says-what-kind-of-work-went-wrong)
[^POS-66437]: **POS-66437.** An extension may use its own name in capital letters as a namespace. *Scope:* Every extension. For one from somebody else, this is a convention, and Prisma ORM doesn't check whether the name is really the extension's. *Explained in:* [Writing an error or a warning](errors/writing-errors.md#an-extension-may-use-its-own-name-as-a-namespace)
[^POS-20368]: **POS-20368.** Prisma 8 must never have codes that are numbers, such as Prisma 7's `P2002`. *Scope:* Every error of Prisma 8. The `sqlState` of an error from a SQL database is the database's own.

In everything that is *Generally Available*, the highest level of maturity, codes, fields and the data in `meta` keep their names within a major version, and fields their types. None of them is removed.[^POS-36023] Three things can change in any release: the text, the suggested steps, and how Prisma ORM handles the failure.[^POS-88438] So a program compares the code and never the text[^POS-96068] ([Versioning](../../oss/versioning.md#what-stays-compatible)).

[^POS-36023]: **POS-36023.** Within a major version, a release must not remove or rename an error code, a field of an error, or data in `meta` that the error reference lists for a code, or change the type of a field. *Scope:* What is Generally Available, except for the codes of other people's extensions. *Explained in:* [Glossary](../glossary.md#error-code), [Writing an error or a warning](errors/writing-errors.md#a-new-kind-of-failure-usually-gets-a-code-of-its-own)
[^POS-88438]: **POS-88438.** The text of an error or a warning, the steps that it suggests, and how Prisma ORM handles the failure may change in any release. *Scope:* Every error, finding and warning. The codes and fields of what is Generally Available stay the same within a major version.

A release can also add codes, fields, and data in `meta`.[^POS-52529] Without new codes, a new kind of failure would have to use an existing one, which would then mean two things. So your program has to accept fields that it doesn't know, and needs a branch for unknown codes.[^POS-61229] A type that we publish with a list of error codes is open for the same reason: it has a member for the codes that a later release adds, so a new code breaks nobody's build[^POS-18459] ([ADR 341](../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

[^POS-52529]: **POS-52529.** A release may add error codes, fields of an error, and data in `meta`. *Scope:* Every release. The values of `severity` and the kinds of next steps are closed sets, which change only with a new major version.
[^POS-61229]: **POS-61229.** A program that handles errors has to accept fields that it doesn't know, and needs a branch for unknown codes. *Scope:* Every program, because any release can add both.
[^POS-18459]: **POS-18459.** A type that lists error codes for users must be open: it must have a member for codes that a later release adds. *Scope:* Every published type of this kind, so that a new code breaks nobody's build.

To handle an error, your application compares the code,[^POS-96068] and lets every other error pass.[^POS-923230] Suppose that somebody opens the web page without a country. Your code has declared `country` as a `string`, but its value is `undefined`. The ORM client refuses the query, because without this filter it would return the users of all countries.[^POS-86182] Your application answers that the request was wrong:

[^POS-86182]: **POS-86182.** The ORM client must refuse a filter with a value that is `undefined`: TypeScript reports it where the types show it, and otherwise the call fails before anything is sent. *Scope:* Every filter in the ORM client, for a read, an update or a delete. `null` is no such value and means "has no value". A value that is required has to be checked before the query. A condition that is optional is written with `with`, and on SQL databases, `optionalFilters` does this for several equality conditions. *Explained in:* [Queries](queries.md#the-orm-client-queries-models-and-their-relations), [The ORM client](queries/orm-client.md), [The ORM client: The ORM client](queries/orm-client.md#the-orm-client), [The ORM client: The ORM client refuses `undefined` filters, and unfiltered updates and deletes](queries/orm-client.md#the-orm-client-refuses-undefined-filters-and-unfiltered-updates-and-deletes)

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

Many wrong arguments share the code `ORM.ARGUMENT_INVALID`. For most of them, `meta` has the field `problem`, which says what is wrong.[^POS-77094] The error reference lists its values, and [ADR 351](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md) defines the one for a missing filter value. A release can add values here, too, so if your program tells them apart, it also needs a branch for others.[^POS-97530]

[^POS-77094]: **POS-77094.** If an error has the code `ORM.ARGUMENT_INVALID`, the field `problem` in its `meta` says what is wrong with the argument. *Scope:* Most errors with this code. The error reference lists the values, such as `undefined-filter-value`. *Explained in:* [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)
[^POS-97530]: **POS-97530.** A program that tells the values of `problem` apart also needs a branch for others, because a release can add values. *Scope:* Every program that reads this field in the `meta` of an error.

`isStructuredError` recognizes an error by its code and message, and not by its class, so it works even if your project contains two copies of a package.[^POS-42660]

## Queries throw their errors, while `migrate` and `dbUpdate` return them

If a query fails, the error is thrown, either by the call that builds the query or when its rows are read.[^POS-64972] The rows are read one after the other, and an error has to be able to end this at any of them. So use `try` and `catch` in your application, for the call and for the reading alike.[^POS-763327]

[^POS-64972]: **POS-64972.** If a query fails, its error must be thrown, and not returned in a result. *Scope:* Every query of an application, either by the call that builds the query or when its rows are read. It also ends a loop over the rows.
[^POS-763327]: **POS-763327.** An application has to catch the errors of a query both where it makes the call and where it reads the rows. *Scope:* Every query, with `try` and `catch`, because the rows are read one after the other and an error can end this at any of them.

`migrate` belongs to the *[control client](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)*, with which your program in TypeScript can do the work of the commands.[^POS-82343] Such a function is called once and gives one answer, and its caller should be able to handle a failure that was to be expected. So if `migrate` can't do its work, it returns the error in a result, and so do `dbInit`, `dbUpdate` and `dbSign`.[^POS-71379] `ok` says whether the function has succeeded. If so, the result has a `value`, and otherwise the error, as `failure`[^POS-60997] ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

[^POS-82343]: **POS-82343.** A program must be able to initialize, update, migrate, sign and verify a database with the control client, without starting a command. *Scope:* Programs in TypeScript, such as a build tool or a script in a pipeline. *Explained in:* [Glossary](../glossary.md#control-client), [Command line](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)
[^POS-71379]: **POS-71379.** If `migrate`, `dbInit`, `dbUpdate` or `dbSign` of the control client can't do its work, it must return its error in a result, and not throw it. *Scope:* These four functions. Thrown are a failure of `connect()`, a call before `connect()`, a missing driver, and a bug in Prisma ORM. `bringPrismaContractSpaceUpToDate` throws its errors, too. *Explained in:* [Command line](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)
[^POS-60997]: **POS-60997.** A function that returns its error must give a result with `ok`, and with the `value` if it has succeeded or the error as `failure` if not. *Scope:* Every function that returns its expected errors, such as the handlers of the commands, the runner that executes migrations, functions inside a package that return a result, and `migrate`, `dbInit`, `dbUpdate` and `dbSign` of the control client. The JSON document of a command has `result` and `error` instead.

Your program still needs `try` and `catch`, because `connect()` of the control client throws if the database can't be reached, and a bug is thrown, too.[^POS-71379]

## The code that finds a mistake writes the error

Prisma ORM writes an error in the place where it finds the mistake, because the code there knows what exactly has failed.[^POS-70472] It writes the code, the cause and usually the next steps. In the example, `db migrate` had both contracts before it, and could write the right hash behind `--from`. No other part then replaces the error by a vaguer one, such as "the migration failed", or copies it into another kind, because it would lose whatever it forgets to copy[^POS-46960] ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

[^POS-70472]: **POS-70472.** An error must be written in the place where the mistake is found, with its code, its cause and usually the next steps. *Scope:* Every error with a code of Prisma ORM. If a migration fails while it runs, the command adds the next steps, because only it knows what the user has typed. *Explained in:* [Writing an error or a warning](errors/writing-errors.md#writing-an-error-or-a-warning)
[^POS-46960]: **POS-46960.** No other part may replace an error by a more general one, or copy it into another kind of error. *Scope:* Every error with a code of Prisma ORM on its way from the place where the mistake was found to the user. Code that understands an error may put one of its own around it.

Another part may add what it knows, as long as the first error stays available[^POS-94182]:

[^POS-94182]: **POS-94182.** Only code that understands an error may put one of its own around it, and must keep the first in the field `cause`. *Scope:* Every error, above all a fault from outside, such as a file that can't be read. *Explained in:* [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)

- **Code that can say more to the user can put an error of its own around the first,** and keeps this one in the field `cause`. A program then sees the new code.[^POS-94182] This is above all for faults from outside, such as a file that can't be read.
- **If a migration fails while it runs, the command adds the next steps.** The part that runs it, the *runner*, reports only the facts.[^POS-70648] Only the command knows what you have typed, and in which folder.

[^POS-70648]: **POS-70648.** The runner must report what failed as facts, and the command line must write the advice. *Scope:* Every failure of a run, on every target.

## No error advises resetting a database or changing its policies

No error recommends resetting or dropping a database to solve a problem with a migration, a contract or its signature, and Prisma ORM has no command for a reset.[^POS-37063] An agent acts on what an error offers,[^ASM-930728] so with this advice, it could delete the data to get rid of the error ([ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)).

[^POS-37063]: **POS-37063.** Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract. *Scope:* Every database, also one whose data is disposable. Whoever has created an empty scratch database to rehearse a deploy may drop it afterwards, because this repairs nothing. *Explained in:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

If a policy of the database forbids something, the error doesn't suggest changing the policy. Such policies are rules that you record in a database. The *change policy* says, for example, that only migrations may change it, and the *data protection policy* that no data may be lost ([Migrations](migrations.md#each-database-can-record-which-changes-it-allows)). The error says how to correct the refused work, or, if this can't be done, to tell the owner of the database. It suggests no other policy, not even a stricter one, because such a change has to be your own decision. With the flag `--permit-policy-change`, a command writes new policies into the database.[^POS-96283] An error may offer this flag only if you have given it yourself.[^POS-56954] If the repository declares other policies for the database than are recorded there, the error names the difference, and says to report it to the owner of the database.[^POS-49880][^POS-98072] And if a recorded policy can't be read because it isn't valid, the error says to ask the owner to correct it[^POS-29105] ([The change policy and the data protection policy](migrations/policies.md)).

[^POS-96283]: **POS-96283.** Only a run with `--permit-policy-change` may write the policies that a ref declares into the database, and only after its other changes have succeeded. *Scope:* `db migrate`, `db update` and the control API, on every target. On MongoDB, a run that then finds a change by another command fails, and the policies that it wrote stay. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Scope:* Every error, warning and next action. *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-49880]: **POS-49880.** If the policies of a database or a ref forbid something, the error must say how to correct the refused work, or, if this can't be done, to tell the owner of the database. *Scope:* The change policy and the data protection policy, in every command and in the control client. If the refused operation belongs to an extension, the error says to ask the extension's author for a version without it. If a ref declares other policies than the database records, the error names the difference and says to report it to the owner of the database. *Explained in:* [The change policy and the data protection policy: The change policy and the data protection policy](migrations/policies.md#the-change-policy-and-the-data-protection-policy), [The change policy and the data protection policy: No error message suggests changing a policy](migrations/policies.md#no-error-message-suggests-changing-a-policy)
[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Scope:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8` (POS-42899), may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it (POS-56954). *Explained in:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-29105]: **POS-29105.** If a policy that a database records can't be read because it isn't valid, the error or warning must say to ask the owner to correct it. *Scope:* Every command that reads the policies, and `migrate` and `dbUpdate` of the control client. `migration status` only warns and goes on, and the others fail. The advice only asks for a valid record, suggests no other policy, and says not to delete the record, because the defaults would then apply.

For example, the policy of the production database allows only migrations, and somebody tries to add the missing column there with `prisma db update`, which works without one. The command refuses, and advises to plan a migration and to run it with `db migrate`.[^POS-79018]

[^POS-79018]: **POS-79018.** If the change policy permits only migrations, the error of `db update`, `db init` or `db sign` must advise to change the database with `db migrate`, after writing a migration if none leads to the target yet. *Scope:* A database whose change policy permits `migrate` and not `reconcile`. The migration is planned with `migration plan`, or written by hand if the database is at the target and lacks only data changes. If migrations in the repository already lead to the target, the error advises only `db migrate`. If they start at the empty contract and the database has no signature, it advises `db migrate` only for an empty database, and says to report any other to its owner. If the database is already at the target and lacks nothing, it advises no command. *Explained in:* [The change policy and the data protection policy](migrations/policies.md#the-change-policy-allows-migrations-db-update-or-both)

An error offers no command if none can help.[^POS-75084] If the database lacks a *[capability](../glossary.md#capability)*, a special feature that the contract lists, the error names it, and advises to upgrade the database or to remove the capability from the contract ([Capabilities](databases/capabilities.md)).[^POS-80263]

[^POS-75084]: **POS-75084.** An error of a migration command must lead its reader to a concrete remedy. *Scope:* Every command of the subject Migrations. The reader is often an agent, which does what the error offers. If no command can help, for example because the version of the server lacks a capability, the error says what is missing, and what the user can do without a command, such as to upgrade the database or to remove the capability from the contract. Resetting or dropping the database is never a remedy. *Explained in:* [Migrations](migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next)
[^POS-80263]: **POS-80263.** The refusal of a database that lacks a capability must suggest no command, and advise to upgrade the database or to remove the capability from the contract. *Scope:* Every command that checks the capabilities, because no command can upgrade a server. For a key that no known version provides, it advises only to remove it. For a database that is older than the oldest supported version, it advises only to upgrade, and if the version can't be read, to check the connection. *Explained in:* [Glossary](../glossary.md#capability), [Capabilities](databases/capabilities.md#the-commands-refuse-a-missing-capability-and-the-client-only-warns)

## Prisma ORM reports a mistake as early as it can

A mistake does more damage the later it is found[^ASM-218617], so Prisma ORM looks for it at each of these stages:[^PRI-245748]

[^ASM-218617]: **ASM-218617.** A mistake does more damage the later it is found.
[^PRI-245748]: **PRI-245748.** **Feedback before execution** Prisma ORM reports a mistake as early as it can: when code is written, when a change is planned, or when it is about to be carried out. *Explained in:* [Principles](../principles.md#feedback-before-execution-a-mistake-is-reported-as-early-as-possible), [Purpose](../purpose.md#who-it-is-for)

1. **While you write a query,** TypeScript compares it with the contract, except for the names in raw SQL.[^POS-95194]
2. **When the contract is emitted,** Prisma ORM checks that the models make sense in themselves,[^POS-54679] and can report several mistakes in one run.[^POS-39808]
3. **Before a migration runs,** `migration check` finds damaged migrations from the files alone.[^POS-87424] `db migrate --dry-run`, which also reads the database, shows whether a migration is missing.[^POS-79473]
4. **Before a query is sent,** the ORM client refuses a missing filter value, as for the web page.[^POS-86182] It does so even if TypeScript has let it pass, because a type can be wrong, and JavaScript has none.[^POS-77818] Prisma ORM also refuses some numbers and other values that a column can't store exactly[^POS-94379] ([Types and values](types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)).
5. **When the statement runs,** the database finds what only it can know, for example that an email address is taken.

[^POS-95194]: **POS-95194.** TypeScript must check every name in a query against the contract. *Scope:* Queries in the ORM client and the query builder on SQL databases. In raw SQL, a wrong name shows only when the statement runs. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract: Data contract](data-contract.md#data-contract), [Data contract: The contract lists what the database must have and your queries may use](data-contract.md#the-contract-lists-what-the-database-must-have-and-your-queries-may-use), [Queries: The query builder writes one SQL statement from tables and columns](queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns), [Queries: For a single query, you can use the builder or SQL instead](queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead)
[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Scope:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Explained in:* [Command line](command-line.md#the-config-names-your-models-your-database-and-your-extensions), [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](data-contract.md#contract-emit-makes-the-contract-from-your-models), [Emitting the contract](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database)
[^POS-39808]: **POS-39808.** `contract emit` may report several mistakes in one run. *Scope:* Every contract source. Whether it finds all of them in one run depends on the mistakes.
[^POS-87424]: **POS-87424.** `migration check` must need no database. *Scope:* Every project. Everything that it checks is in the repository. *Explained in:* [Glossary](../glossary.md#migration-check), [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database)
[^POS-79473]: **POS-79473.** `db migrate --dry-run` must refuse, with the same error code, whatever `db migrate` would refuse before it runs its first operation. *Scope:* Every target, with two exceptions. It doesn't check whether the server has the capabilities that the contract requires. And on a database whose Prisma tables are still where a release candidate kept them, it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, which doesn't stop the run itself. *Explained in:* [What a script can rely on: Exit code `2` means failure, and `4` to `99` a found problem](command-line/what-a-script-can-rely-on.md#exit-code-2-means-failure-and-4-to-99-a-found-problem), [What a script can rely on: In a typical pipeline, only `db migrate` changes a database](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database)
[^POS-77818]: **POS-77818.** Before a statement is sent, Prisma ORM must check the values in it that TypeScript couldn't check, such as a filter value that is `undefined`. *Scope:* The ORM client on every database, for a filter value that is `undefined`. A parameter of a prepared statement that is `undefined` is refused everywhere, also in the query builders. The query builder for MongoDB doesn't refuse any other comparison with `undefined` yet, but must do so before MongoDB is Generally Available. For the query builder for SQL databases, this isn't decided. A value that its type can't represent exactly is refused on every database if its codec checks this. What only the database can know, such as whether an email address is taken, shows when the statement runs, and so does a wrong name in raw SQL.
[^POS-94379]: **POS-94379.** Prisma ORM must refuse a value before it is sent if its type can't represent it exactly. *Scope:* Values whose codec checks this, on every database.

## `SqlQueryError` and `SqlConnectionError` have the same form for every SQL database

Prisma ORM brings the errors of all SQL databases into the same form,[^POS-99698] so that your application can handle them without knowing which database it has. A query that fails there throws one of two kinds:

- **A `SqlQueryError` means that the database has answered, and has refused something.**[^POS-36120] Mostly this is a statement, because of a constraint, a missing permission or a mistake in the SQL. It can also be the connection, if the server answers but refuses it: on PostgreSQL and MySQL, because the password is wrong, the database doesn't exist, or too many connections are open. `sqlState` says in five characters what kind of refusal it is, if this is known.[^POS-80194] `constraint` names the violated constraint, if the database gives its name.
- **A `SqlConnectionError` means that there was no working connection.**[^POS-79865] The server couldn't be reached, or the connection broke. On SQLite, it also means that the database is locked. If `transient` is `true`, another attempt might succeed.[^POS-17865]

[^POS-36120]: **POS-36120.** A `SqlQueryError` must mean that the database has answered and has refused something. *Scope:* Every SQL database. Mostly this is a statement. On PostgreSQL, MySQL and MariaDB, it can also be the connection, for example because the password is wrong, the database doesn't exist or too many connections are open. If the serverless client for PostgreSQL can't open its connection, the error is `DRIVER.CONNECTION_FAILED` instead.
[^POS-80194]: **POS-80194.** The field `sqlState` of a `SqlQueryError` must say in five characters what kind of refusal it is, and `constraint` name the violated constraint. *Scope:* Every SQL database, if the kind is known, and if the database gives the name of the constraint.
[^POS-79865]: **POS-79865.** A `SqlConnectionError` must mean that there was no working connection. *Scope:* Every SQL database: the server couldn't be reached, or the connection broke. On SQLite, it also means that the database is locked. If the server answers and refuses the connection, this is a `SqlQueryError`. If the serverless client for PostgreSQL can't open its connection, the error is `DRIVER.CONNECTION_FAILED` instead.
[^POS-17865]: **POS-17865.** The field `transient` of a `SqlConnectionError` must be `true` only if another attempt might succeed. *Scope:* Every SQL database. Whether a second attempt is safe is for the application to decide.

On every SQL database, the `sqlState` `23505` says that a value that has to be unique exists already.[^POS-69407] Suppose that somebody signs up with an email address that is taken. PostgreSQL refuses the row, with this `sqlState`. In the example, this can only be the email address, because the database generates the `id`:

[^POS-69407]: **POS-69407.** If a database reports a violated unique constraint with a number of its own, Prisma ORM must turn it into the `sqlState` `23505`. *Scope:* Every SQL database, so that an application compares the same value on each. SQLite, for example, has such numbers.

```ts
import { SqlQueryError } from '@prisma/orm-family-sql/errors';

try {
  await db.orm.public.User.create({ email, country });
} catch (error) {
  if (SqlQueryError.is(error) && error.sqlState === '23505') return emailTaken();
  throw error;
}
```

The two classes come from the package of the SQL family, because the package for the database doesn't offer them.[^POS-441814] SQLite, for example, reports a violated unique constraint with a number of its own, and Prisma ORM turns it into `23505`.[^POS-69407] The original error is in `cause`, if you need a detail that only this database supplies.[^POS-69380]

[^POS-441814]: **POS-441814.** An application has to import `SqlQueryError` and `SqlConnectionError` from the package of the SQL family, because the facade lacks them. *Scope:* Every application on a SQL database, although the facade is meant to offer everything that the code of an application needs (POS-85051). *Explained in:* [Prisma ORM's npm packages](packages-and-layering/npm-packages.md#an-application-imports-from-one-package-for-its-database-such-as-prismaorm-postgres)
[^POS-69380]: **POS-69380.** An error from a SQL database must have the original error of the database or its library in `cause`. *Scope:* `SqlQueryError` and `SqlConnectionError`.

A few failures give an error with a code instead:

- **`RUNTIME.TRANSACTION_COMMIT_FAILED`:** the commit at the end of `db.transaction` has failed. The original error is in `cause`.[^POS-62641]
- **`DRIVER.QUERY_TIMEOUT`:** a query on PostgreSQL has taken longer than the limit set for the library `pg`. This is the error of `pg` itself, with the code added.[^POS-25978]
- **`DRIVER.CONNECTION_FAILED`:** a request couldn't open its connection with the [serverless client](runtime-and-middleware/client.md).[^POS-43274]

[^POS-62641]: **POS-62641.** If the commit of a transaction fails, the caller must get an error with a code of its own, because the changes may be stored all the same. *Scope:* The outermost transaction, if it is started with a function, such as with `db.transaction`, on SQL databases. The code is `RUNTIME.TRANSACTION_COMMIT_FAILED`, and the error with which the commit failed is its cause, usually that of the driver. The runtime then tries to roll back, and destroys the connection if this fails, too. The code is the same in cases where nothing is stored, for example if PostgreSQL has answered the commit with a rollback, or if the runtime has refused the commit because a savepoint was still open. A `commit()` that is called by hand fails with the error itself, which is `DRIVER.TRANSACTION_ROLLED_BACK` if PostgreSQL has answered with a rollback. *Explained in:* [Runtime and middleware](runtime-and-middleware.md#if-a-connection-breaks-you-decide-whether-to-try-again), [Transactions](runtime-and-middleware/transactions.md#prisma-orm-destroys-a-connection-whose-state-is-unknown)
[^POS-25978]: **POS-25978.** If a query takes longer than the limit set for the library `pg`, its error must have the code `DRIVER.QUERY_TIMEOUT`. *Scope:* PostgreSQL, for the option `query_timeout` of `pg`. The statement may still be stored. If it is the commit of `db.transaction` that takes too long, the code is `RUNTIME.TRANSACTION_COMMIT_FAILED`, with this error in `cause`. If the connection is lost before the time has passed, the error is a `SqlConnectionError`.
[^POS-43274]: **POS-43274.** If the serverless client can't open its connection, the error must have the code `DRIVER.CONNECTION_FAILED`. *Scope:* PostgreSQL, when a request opens its own connection with `connect`.

A driver for a SQL database never sends a statement again after its connection has failed or its time limit has passed, because the database may have run it already.[^POS-15191] Your application decides whether a second attempt is safe ([Runtime and middleware](runtime-and-middleware.md#if-a-connection-breaks-you-decide-whether-to-try-again)).

[^POS-15191]: **POS-15191.** A driver for a SQL database must not send a statement again after its connection has failed or the answer has taken too long: the application gets the error and decides itself whether to retry. *Scope:* Every statement, read or write, inside or outside of a transaction. A driver repeats only a prepared statement that has failed because the database no longer has it or because its plan is out of date, and only if the first attempt can't have stored anything. *Explained in:* [Adding a database](databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection), [Runtime and middleware](runtime-and-middleware.md#if-a-connection-breaks-you-decide-whether-to-try-again), [Prepared statements](runtime-and-middleware/prepared-statements.md#the-driver-prepares-a-statement-again-if-the-database-has-lost-it)

## An `InvariantError` reports a bug in Prisma ORM

An `InvariantError` means that Prisma ORM has come into a state that should be impossible. It can't go on reliably from there, so it stops at once.[^POS-77645] The error has no code,[^POS-69425] because it isn't meant to be handled. It keeps its *stack trace*, the list of the calls that led to it, and a command asks you to report it.[^POS-53256] If a bug looked like an ordinary error, it would stay hidden.

[^POS-77645]: **POS-77645.** If Prisma ORM finds itself in a state that should be impossible, it must stop at once. *Scope:* Every part of Prisma ORM. It throws an `InvariantError`. *Explained in:* [Writing an error or a warning](errors/writing-errors.md), [Writing an error or a warning: A check returns the problems that it finds, and doesn't throw them](errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-53256]: **POS-53256.** An `InvariantError` must keep its stack trace, and a command must ask the user to report it. *Scope:* Every bug in Prisma ORM. A command then exits with `1`.

## `db verify` reports a finding if the database doesn't satisfy the contract

A finding is part of the result of a command that has done its work. If `db verify` finds that production lacks the column `city`, `ok` is `true`, and the command exits with `4`.[^POS-85044] `ok` is `false` only if the command couldn't do its work, for example because it can't reach the database.[^POS-33773] A script sees by the [exit code](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem) that there are findings.[^POS-17716]

[^POS-85044]: **POS-85044.** An exit code from `4` to `99` must mean that the command has done its work and has found a problem that it was to look for. *Scope:* Every command whose job is a check, such as `db verify` and `migration check`. `db sign`, which changes a database and checks it on the way, has no such code. *Explained in:* [Command line](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-failure-and-4-to-99-a-found-problem), [Writing a command](command-line/writing-a-command.md#a-command-has-its-own-exit-code-only-if-scripts-need-it)
[^POS-33773]: **POS-33773.** `ok` must say whether a command or a call could do its work, and not whether it has found what one would like. *Scope:* The JSON document of every command, and the results of the control client. If a command whose job is a check has found a problem, `ok` is `true`. If `db sign` leaves a contract space unsigned, `ok` is `false`, because signing was its job. *Explained in:* [Glossary](../glossary.md#db-verify), [Command line: With `--json`, a command prints one document with a published schema](command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Command line: A TypeScript program can call the functions behind the commands](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands), [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)

In JSON, the findings are in the list `diagnostics`. Each has [the same fields as an error with a code](errors/fields.md).[^POS-38347][^POS-36863]

[^POS-38347]: **POS-38347.** In JSON, findings and warnings must stand in the list `diagnostics`, each with a code. *Scope:* Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned. *Explained in:* [Glossary](../glossary.md#finding), [Command line](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Writing a command](command-line/writing-a-command.md#writing-a-command), [Writing an error or a warning](errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Scope:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Explained in:* [Glossary](../glossary.md#finding), [Command line](command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [The fields of an error](errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out), [Writing an error or a warning](errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)

## A warning gives only advice that you can carry out

If you couldn't do what a warning advises, it would come back whatever you do, and teach you to ignore warnings, also those that matter[^ASM-112262] ([Principles](../principles.md#no-warning-may-give-advice-that-the-user-cant-follow))[^PRI-814297]. So Prisma ORM gives no such advice. A warning is for something that you should know although the work can be done.[^POS-250413] A client for a SQL database warns, for example, if the database was signed with another contract than your application's. This is so if your deploy starts the new version of your application a minute before the migration has added `city`, which is the wrong order. The client compares its contract with the *[contract signature](../glossary.md#contract-signature)* in the database, finds the old one, and writes a warning to its log.[^POS-35519] It runs the queries all the same, because your application must not stop over a record that Prisma ORM keeps for itself.[^POS-20659] The web page fails during this minute, because its query asks for all fields, also for `city`. A query for the email addresses alone works ([ADR 333](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)).

[^ASM-112262]: **ASM-112262.** A warning that comes back whatever somebody does teaches them to ignore warnings, also those that matter. *Explained in:* [Principles](../principles.md#no-warning-may-give-advice-that-the-user-cant-follow), [Writing an error or a warning](errors/writing-errors.md#a-warning-gives-only-advice-that-the-user-can-follow)
[^PRI-814297]: **PRI-814297.** **No warning may give advice that the user can't follow** Prisma ORM gives no warning whose advice the user can't follow. *Explained in:* [Principles](../principles.md#no-warning-may-give-advice-that-the-user-cant-follow), [Writing an error or a warning](errors/writing-errors.md#a-warning-gives-only-advice-that-the-user-can-follow)
[^POS-35519]: **POS-35519.** When an application first uses a SQL database, the runtime must compare the contract signature with its own contract, and only warn if they differ. *Scope:* Every client on a SQL database, unless the application turns it off with `verifyContractSignature: false`. This also turns off the warning about a capability that the connection lacks (POS-61587). *Explained in:* [Glossary](../glossary.md#contract-signature), [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Runtime and middleware](runtime-and-middleware.md#runtime-and-middleware), [Creating and closing a client](runtime-and-middleware/client.md#the-client-logs-to-the-console-by-default)
[^POS-20659]: **POS-20659.** An application must never stop serving queries because of the contract signature. *Scope:* Every client. The commands are another matter: `db verify`, `db sign` and `db migrate` stop if they can't read the signature. *Explained in:* [Principles](../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract](data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Runtime and middleware](runtime-and-middleware.md#the-client-only-warns-if-the-database-has-a-different-contract)

The warning also appears if your deploy does things in the right order, and an instance of the old version starts between the migration and the new version. Then nothing is wrong.[^POS-117267]

[^POS-117267]: **POS-117267.** The warning that the contract signature names another contract isn't proof of a fault, because it also appears if an instance of the old version starts after the migration. *Scope:* Every client on a SQL database, in a deploy that runs the migration before it starts the new version of the application.

If you give the client no logger, its warnings go to the console. Otherwise you wouldn't learn of these problems[^POS-55053] ([ADR 340](../../architecture%20docs/adrs/ADR%20340%20-%20The%20client%20logs%20to%20the%20console%20when%20given%20no%20log.md)).

[^POS-55053]: **POS-55053.** If the application passes no logger, the client must write errors, warnings and information to the console. *Scope:* Every client on every database. Debug events are dropped, because they come with every statement. An application that wants silence passes a logger whose methods do nothing. *Explained in:* [Creating and closing a client](runtime-and-middleware/client.md#the-client-logs-to-the-console-by-default)

If a command has left something out or couldn't check it, it has to say so, because you would otherwise take the result for complete.[^POS-26187]

[^POS-26187]: **POS-26187.** Prisma ORM must say what it has left out or couldn't check. *Scope:* Every command. For example, `migration plan` names in a warning each table that it leaves out because it is marked as `external`. *Explained in:* [Principles](../principles.md#no-warning-may-give-advice-that-the-user-cant-follow), [Writing an error or a warning](errors/writing-errors.md#a-warning-gives-only-advice-that-the-user-can-follow)

## `meta` can contain a stored value, but no secrets

If a command can't reach the database, for example, `meta` has the parts of its address, but not the password, because `meta` must contain no secrets ([ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).[^POS-31760] The commands also remove passwords from what they print.[^POS-97948]

[^POS-31760]: **POS-31760.** `meta` must contain no secrets. *Scope:* Every error and finding with a code of Prisma ORM. If a command can't reach the database, for example, `meta` has the parts of its address, but not the password. It can contain a short piece of a stored value (POS-19532), so it isn't safe for everybody to read.
[^POS-97948]: **POS-97948.** A command must never show a password or another secret. *Scope:* Every output of a command. The address of a database is shown without its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed. *Explained in:* [Command line](command-line.md#reports-go-to-standard-error-and-data-to-standard-output), [Writing a command](command-line/writing-a-command.md#a-report-is-short-and-looks-the-same-in-all-commands)

Several parts of an error can contain values that your application stores. If a value from the database can't be converted, `meta` can have a preview of it, at most a short piece.[^POS-19532] `message` and `why` may quote a value that was refused. `cause` contains the original error of the database or a library, unchanged. A `SqlQueryError` also has the field `detail`, with what the database says in addition. If an email address is taken, PostgreSQL quotes it there. If your application writes errors to a log, only one thing is promised: `meta` has no secrets. Nothing is promised for the other parts, and what is in `cause` and `detail` is up to the library and the database.[^POS-24493] So decide who may read the log.[^POS-57988]

[^POS-19532]: **POS-19532.** If a value from the database can't be converted, the preview of the value in the error must be at most a short piece of it. *Scope:* Every value that is read from the database. This isn't a promise that the error contains nothing else of the value: its text and the original error in `cause` can quote it.
[^POS-24493]: **POS-24493.** Of the parts of an error, only `meta` is promised to contain no secrets. *Scope:* Every error. `message` and `why` may quote a value that was refused. `cause` is the original error of the database or a library, unchanged, and the field `detail` of a `SqlQueryError` is what the database says in addition.
[^POS-57988]: **POS-57988.** An application that writes whole errors to a log has to decide who may read them. *Scope:* Every application. It isn't enough to remove `cause`, because stored values can also be in `message`, `why` and `detail`, and a short piece of one in `meta`.

If a value can't be converted, the error also names the *[codec](../glossary.md#codec)*, the part that converts it, and usually the table and the column.[^POS-76687][^POS-19532]

[^POS-76687]: **POS-76687.** If a value from the database can't be converted, the error must name the codec, and usually also the table and the column. *Scope:* Every value that is read from the database. On MongoDB, the collection and the path of the field take the place of the table and the column. They are left out if they aren't known.

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [The fields of an error](errors/fields.md): Which fields an error of Prisma ORM has and when, the kinds of next steps, how errors and findings look in JSON, what the severity means, and how a program recognizes an error without its class. For example: in JSON, the list of next steps is there even if it is empty. What the fields are for is explained on "Errors".
- [Writing an error or a warning](errors/writing-errors.md): How code of Prisma ORM or of an extension reports a problem: whether it is a finding, a bug, a warning or an error, whether to throw or to return it, which code it gets, and when a warning is due. For example: a state that should be impossible is a bug, even if the code could go on. What a program receives, and what an error may advise, is explained on "Errors".

**ADR**

- [ADR 239: Errors are structural envelopes with dotted namespace codes](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)
- [ADR 245: Errors are structured at origin; results carry one ok discriminator](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)
- [ADR 305: Prisma 8 has no `P2002`-style error codes](../../architecture%20docs/adrs/ADR%20305%20-%20Prisma%208%20has%20no%20P2002-style%20error%20codes.md)

**Undivided Page**

- [Error Handling: Failures, Operational Errors, and Bugs](../../Error%20Handling.md): Decides how code tells expected failures, faults of external systems and bugs apart, and what it does with each: a structured error, a `Result` at the edge of the system, or an `InvariantError`. A plain `throw new Error` is banned. Also explains the `Result` type, and where commands, planning and execution build their errors.

**Pages of other subjects that concern this one**

- [ADR 307: No recovery resets or drops a database](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md) (Migrations): No error, document or skill advises resetting or dropping a database to repair it, not even if its data is disposable, and Prisma 8 has no command for this. A database can be changed instead: by `db update` if its change policy permits that, and otherwise by migrations that somebody writes.
- [ADR 320: Databases record a change policy and a data protection policy](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md) (Changing a database): Each database records whether migrations, or `db update`, `db init` and `db sign`, may change it, and whether it may lose data or remove row-level security. Commands obey, except `db sign --force`. A ref declares the policies that its database should have. If they differ, the command refuses, and only `--permit-policy-change` writes the ref's policies. No error offers this flag unless the user gave it.
- [ADR 341: A set of values that may grow is open, and its type says so](../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md) (Versions and support): If users receive one of several values from us, such as an error code, the type says from its first release whether we may add more. If we may, it has a catch-all member (`NonExhaustive`), so users need a default branch, and a new value breaks no build. Other sets grow only in a major version. Values that users only pass in stay a plain union. CI refuses a set that isn't declared.

**Other pages**

- [Error reference](../../reference/error-reference.md): Every published error code of Prisma ORM, grouped by namespace such as `CONTRACT`, `RUNTIME` and `MIGRATION`: when it is raised, which data the error carries, and what the exit code of a command says. prisma.io publishes this page.

<!-- recall:end -->
