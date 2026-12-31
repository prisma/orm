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

[^POS-97775]: **POS-97775.** Every error is meant to tell its reader why something went wrong, and what to do next. *Applies to:* Every error with a code of Prisma ORM. If the reader can do nothing, it suggests no next step.
[^POS-63001]: **POS-63001.** An error must have a text for people, and its facts as data for programs. *Applies to:* Every error with a code of Prisma ORM.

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

[^POS-88397]: **POS-88397.** A command must report a failure of the database or the network as an error with a code of Prisma ORM. *Applies to:* Every command, with two exceptions: `orm init --probe-db` only warns if the check of the server fails, unless `--strict-probe` is passed, and a failure to send a telemetry report stays invisible. In the application, a query that fails in a SQL database throws a `SqlQueryError` or a `SqlConnectionError`, with these exceptions, which are errors with a code: a commit or rollback that fails, a query that exceeds the time limit of `pg`, a prepared statement on PostgreSQL that fails again after it was prepared anew, and a serverless client that can't connect.
[^POS-42660]: **POS-42660.** A program must be able to recognize an error with a code of Prisma ORM by its code and message, without its class. *Applies to:* `isStructuredError`, for example between the code for commands and the code for queries, in a project with two copies of a package, or after an error was sent over a network with its `message`. It checks only that there is a message and a code of the right form, so it also accepts an object like this that somebody else has built. It doesn't recognize the JSON of a command, which has a `summary` and no `message`: there, a program reads `code` directly. *Why:* [The fields of an error](errors/fields.md#isstructurederror-recognizes-an-error-without-its-class)
[^POS-98697]: **POS-98697.** A program recognizes the errors of a SQL database with `SqlQueryError.is` and `SqlConnectionError.is`, and must not use `instanceof`. *Applies to:* Every application on a SQL database.
[^POS-69425]: **POS-69425.** A bug in Prisma ORM must be reported as an `InvariantError`, which has no code. *Applies to:* Every state that should be impossible. Nobody is meant to handle this error.

What a command was asked to look for is no error, but a *finding*.[^POS-17716] The table shows all four cases:

[^POS-17716]: **POS-17716.** What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error. *Applies to:* Every command whose job is a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. `db sign` is no such command, although it checks the database first: if it leaves a contract space unsigned, it fails with an error. *Why:* [Command line](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](command-line/what-a-script-can-rely-on.md), [Writing a command](command-line/writing-a-command.md#a-command-claims-an-exit-code-of-its-own-only-if-a-script-would-act-differently-on-it)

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

[^POS-28258]: **POS-28258.** An error must always have a code and a message, and other fields only if they have something to say. *Applies to:* Every error with a code of Prisma ORM, inside a program. In the JSON of a command, `nextActions` and `severity` are always there, too. *Why:* [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)

A next step is data, too. In the sentence "Plan the migration with `migration plan`, or restore the deleted one", an agent would first have to find the two actions and the command. So each step says of which kind it is, for example a command to run, a file to edit, or a choice that the user has to make.[^POS-89214] A command can be run as it is written, except where only the user can supply something.[^POS-13414] This place is marked with angle brackets, as in `<name>`. [The fields of an error](errors/fields.md) lists all fields and kinds.

[^POS-89214]: **POS-89214.** Each next step of an error must be data, with its kind, and with a command or an address in a field of its own. *Applies to:* Every error with a code and every finding, so that a program needn't take a sentence apart. *Why:* [Command line](command-line.md#an-error-says-why-it-happened-and-what-the-user-can-do-next)
[^POS-13414]: **POS-13414.** In a command that a next step gives, what only the user can supply must be left open in angle brackets, and the rest must be ready to run. *Applies to:* Every error and finding. The address of a database is left open, too, because it can contain a password. *Why:* [Command line](command-line.md#an-error-says-why-it-happened-and-what-the-user-can-do-next), [The fields of an error](errors/fields.md#the-kind-of-a-next-step-says-what-the-reader-has-to-do)

## Programs compare an error's code, and never its text

A code such as `ORM.ARGUMENT_INVALID` consists of a namespace and a name. The namespace says in which kind of work something went wrong.[^POS-47757] `ORM` stands for writing a query with the ORM client or the query builder, `CONTRACT` for the contract, `MIGRATION` for migrations, and `DRIVER` for the exchange with the database. It doesn't say which database is in use, or which package of Prisma ORM found the mistake. Only an extension can have a namespace with its own name. So the code stays the same if a check moves from one package to another.[^POS-21295] Prisma 8 will never have numbers such as Prisma 7's `P2002`, which nobody understands without a table[^POS-20368] ([ADR 305](../../architecture%20docs/adrs/ADR%20305%20-%20Prisma%208%20has%20no%20P2002-style%20error%20codes.md)).

[^POS-47757]: **POS-47757.** The namespace of a code must say in which kind of work something went wrong, and not which database is in use or which package found the mistake. *Applies to:* Every error and finding. Only an extension can have a namespace with its own name. If only one database can have a problem while a query runs, a field in `meta` names it. *Why:* [Writing an error or a warning](errors/writing-errors.md), [Writing an error or a warning: A code's namespace says what kind of work went wrong](errors/writing-errors.md#a-codes-namespace-says-what-kind-of-work-went-wrong)
[^POS-21295]: **POS-21295.** A code must stay the same if the check for it moves from one package to another. *Applies to:* Every code of Prisma ORM, for example if a check moves from the code for one database to the code that all share. *Why:* [Writing an error or a warning](errors/writing-errors.md#a-codes-namespace-says-what-kind-of-work-went-wrong)
[^POS-20368]: **POS-20368.** Prisma 8 must never have codes that are numbers, such as Prisma 7's `P2002`. *Applies to:* Every error of Prisma 8. The `sqlState` of an error from a SQL database is the database's own.

In everything that is *Generally Available*, the highest level of maturity, codes, fields and the data in `meta` keep their names within a major version, and fields their types. None of them is removed.[^POS-36023] Three things can change in any release: the text, the suggested steps, and how Prisma ORM handles the failure.[^POS-88438] So a program compares the code and never the text[^POS-96068] ([Versioning](../../oss/versioning.md#what-stays-compatible)).

[^POS-36023]: **POS-36023.** Within a major version, a release must not remove or rename an error code, a field of an error, or data in `meta` that the error reference lists for a code, or change the type of a field. *Applies to:* What is Generally Available, except for the codes of other people's extensions. *Why:* [Writing an error or a warning](errors/writing-errors.md#each-new-kind-of-failure-gets-a-code-of-its-own)
[^POS-88438]: **POS-88438.** The text of an error or a warning, the steps that it suggests, and how Prisma ORM handles the failure may change in any release. *Applies to:* Every error, finding and warning. The codes and fields of what is Generally Available stay the same within a major version.
[^POS-96068]: **POS-96068.** A program that has to tell two errors or two findings apart must compare their codes, and not the text or the exit code. *Applies to:* Every script, pipeline, agent and application that handles errors of Prisma ORM. If several failures share a code, a field in `meta`, such as `problem`, may tell them apart. For an error that a SQL database reports for a query, the application compares `sqlState` and the name of the constraint. *Why:* [Command line](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem), [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)

A release can also add codes, fields, and data in `meta`.[^POS-52529] Without new codes, a new kind of failure would have to use an existing one, which would then mean two things. So a program has to accept fields that it doesn't know, and needs a branch for unknown codes[^POS-61229] ([ADR 341](../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

[^POS-52529]: **POS-52529.** A release may add error codes, fields of an error, and data in `meta`. *Applies to:* Every release. The values of `severity` and the kinds of next steps are closed sets, which change only with a new major version.
[^POS-61229]: **POS-61229.** A program that handles errors has to accept fields that it doesn't know, and needs a branch for unknown codes. *Applies to:* Every program, because any release can add both. *Why:* [Writing an error or a warning](errors/writing-errors.md#each-new-kind-of-failure-gets-a-code-of-its-own)

In the application, somebody opens the web page without a country. The code has declared `country` as a `string`, but its value is `undefined`. The ORM client refuses the query, because without this filter it would return the users of all countries.[^POS-86182] The application answers that the request was wrong:

[^POS-86182]: **POS-86182.** The ORM client must refuse a filter with a value that is `undefined`: TypeScript reports it where the types show it, and otherwise the call fails before anything is sent. *Applies to:* Every filter in the ORM client, for a read, an update or a delete. `null` is no such value and means "has no value". A value that is required has to be checked before the query. A condition that is optional is written with `with`, and on SQL databases, `optionalFilters` does this for several equality conditions. *Why:* [Queries](queries.md#the-orm-client-refuses-a-filter-that-could-match-more-rows-than-its-author-meant)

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

[^POS-77094]: **POS-77094.** If an error has the code `ORM.ARGUMENT_INVALID`, the field `problem` in its `meta` says what is wrong with the argument. *Applies to:* Most errors with this code. The error reference lists the values, such as `undefined-filter-value`. *Why:* [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)
[^POS-97530]: **POS-97530.** A program that tells the values of `problem` apart also needs a branch for others, because a release can add values. *Applies to:* Every program that reads this field in the `meta` of an error.

`isStructuredError` recognizes an error by its code and message, and not by its class, so it works even if a project contains two copies of a package.[^POS-42660]

## Queries throw their errors, and `migrate` and `dbUpdate` return theirs in a result

If a query fails, the error is thrown, either by the call that builds the query or when its rows are read.[^POS-64972] So the application uses `try` and `catch`. An error also ends a loop over the rows.

[^POS-64972]: **POS-64972.** If a query fails, its error must be thrown, and not returned in a result. *Applies to:* Every query of an application, either by the call that builds the query or when its rows are read. It also ends a loop over the rows.

`migrate` belongs to the *[control client](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)*, with which a program in TypeScript does the work of the commands. If `migrate` can't do its work, it returns the error in a result, and so do `dbInit`, `dbUpdate` and `dbSign`.[^POS-71379] `ok` says whether the function has succeeded. If so, the result has a `value`, and otherwise the error, as `failure`[^POS-60997] ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

[^POS-71379]: **POS-71379.** If `migrate`, `dbInit`, `dbUpdate` or `dbSign` of the control client can't do its work, it must return its error in a result, and not throw it. *Applies to:* These four functions. Thrown are a failure of `connect()`, a call before `connect()`, a missing driver, and a bug in Prisma ORM. `bringPrismaContractSpaceUpToDate` throws its errors, too. *Why:* [Command line](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)
[^POS-60997]: **POS-60997.** A function that returns its error must give a result with `ok`, and with the `value` if it has succeeded or the error as `failure` if not. *Applies to:* Every function that returns its expected errors, such as the handlers of the commands, the runner that executes migrations, functions inside a package that return a result, and `migrate`, `dbInit`, `dbUpdate` and `dbSign` of the control client. The JSON document of a command has `result` and `error` instead. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#a-typescript-program-updates-a-database-with-the-control-client)

The program still needs `try` and `catch`, because `connect()` of the control client throws if the database can't be reached, and a bug is thrown, too.

## An error is created where the mistake is found, and isn't replaced on the way

Prisma ORM writes an error in the place where it finds the mistake, because the code there knows what exactly has failed.[^POS-70472] It writes the code, the cause and usually the next steps. In the example, `db migrate` had both contracts before it, and could write the right hash behind `--from`. No other part then puts a message such as "the migration failed" in place of this one, or copies the error into another kind, because it would lose whatever it forgets to copy[^POS-46960] ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

[^POS-70472]: **POS-70472.** An error must be written in the place where the mistake is found, with its code, its cause and usually the next steps. *Applies to:* Every error with a code of Prisma ORM. If a migration fails while it runs, the command adds the next steps, because only it knows what the user has typed. *Why:* [Writing an error or a warning](errors/writing-errors.md#writing-an-error-or-a-warning)
[^POS-46960]: **POS-46960.** No other part may replace an error by a more general one, or copy it into another kind of error. *Applies to:* Every error with a code of Prisma ORM on its way from the place where the mistake was found to the user. Code that understands an error may put one of its own around it.

What another part knows in addition can still be added:

- **Code that understands an error can put one of its own around it,** and keeps the first in the field `cause`.[^POS-94182] This is above all for faults from outside, such as a file that can't be read.
- **If a migration fails while it runs, the command adds the next steps.** The part that runs it, the *runner*, reports only the facts.[^POS-70648] Only the command knows what the user has typed, and in which folder.

[^POS-94182]: **POS-94182.** Only code that understands an error may put one of its own around it, and must keep the first in the field `cause`. *Applies to:* Every error, above all a fault from outside, such as a file that can't be read.
[^POS-70648]: **POS-70648.** The runner must report what failed as facts, and the command line must write the advice. *Applies to:* Every failure of a run, on every target. *Why:* [Running a migration](migrations/running.md#who-is-responsible-for-what)

## No error advises resetting a database or changing its policies

No error recommends resetting or dropping a database to solve a problem with a migration, a contract or its signature, and Prisma ORM has no command for a reset.[^POS-37063] The reason is that an agent acts on what an error offers. With this advice, it could delete the data to get rid of the error ([ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)).

[^POS-37063]: **POS-37063.** Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract. *Applies to:* Every database, also one whose data is disposable. Whoever has created an empty scratch database to rehearse a deploy may drop it afterwards, because this repairs nothing. *Why:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

A team can also record rules in a database. The *change policy* says, for example, that only migrations may change it, and the *data protection policy* that no data may be lost ([Migrations](migrations.md#a-team-can-record-in-a-database-which-changes-are-allowed-there)). If one of them forbids something, the error says how to correct the refused work, or, if this can't be done, to tell the owner of the database.[^POS-49880] It doesn't suggest changing the policy, not even to a stricter one, because such a change has to be the team's own decision.[^POS-98072] If the user has asked for the change with a flag, the advice repeats this flag.[^POS-56954] And if a recorded policy can't be read because it isn't valid, the error says to ask the owner to correct it[^POS-29105] ([Changing a database](migrations/changing-a-database.md)).

[^POS-49880]: **POS-49880.** If the policies of a database or a ref forbid something, the error must say how to correct the refused work, or, if this can't be done, to tell the owner of the database. *Applies to:* The change policy and the data protection policy, in every command and in the control client. If the refused operation belongs to an extension, the error says to ask the extension's author for a version without it. If a ref declares other policies than the database records, the error names the difference and says to report it to the owner of the database.
[^POS-98072]: **POS-98072.** No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either. *Applies to:* Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8`, may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it. *Why:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-56954]: **POS-56954.** Advice may print a command with `--permit-policy-change` only if the user gave this flag. *Applies to:* Every error, warning and next action. *Why:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-29105]: **POS-29105.** If a policy that a database records can't be read because it isn't valid, the error or warning must say to ask the owner to correct it. *Applies to:* Every command that reads the policies, and `migrate` and `dbUpdate` of the control client. `migration status` only warns and goes on, and the others fail. The advice only asks for a valid record, suggests no other policy, and says not to delete the record, because the defaults would then apply.

If somebody tries to add the missing column to production with `prisma db update`, which works without a migration, and the change policy allows only migrations, the command refuses. Its next step is to plan a migration and run it with `db migrate`.[^POS-79018]

[^POS-79018]: **POS-79018.** If the change policy permits only migrations, the error of `db update`, `db init` or `db sign` must advise to change the database with `db migrate`, after writing a migration if none leads to the target yet. *Applies to:* A database whose change policy permits `migrate` and not `reconcile`. The migration is planned with `migration plan`, or written by hand if the database is at the target and lacks only data changes. If migrations in the repository already lead to the target, the error advises only `db migrate`. If they start at the empty contract and the database has no signature, it advises `db migrate` only for an empty database, and says to report any other to its owner. If the database is already at the target and lacks nothing, it advises no command.

Sometimes no command helps. If the version of the database lacks a *[capability](../glossary.md#capability)*, a feature that the contract requires, the error names it and offers no command ([Capabilities](databases/capabilities.md)).[^POS-80263]

[^POS-80263]: **POS-80263.** The refusal of a database that lacks a capability must suggest no command, and advise to upgrade the database or to remove the capability from the contract. *Applies to:* Every command that checks the capabilities, because no command can upgrade a server. For a key that no known version provides, it advises only to remove it. For a database that is older than the oldest supported version, it advises only to upgrade, and if the version can't be read, to check the connection. *Why:* [Capabilities](databases/capabilities.md#the-commands-refuse-a-database-that-lacks-a-capability-and-the-client-warns-about-its-connection)

## Prisma ORM catches mistakes in the editor, while emitting, and before a statement is sent

It reports a mistake as early as it can, because a mistake does more damage the later it is found:[^POS-33392]

[^POS-33392]: **POS-33392.** Prisma ORM must report a mistake as early as it can. *Applies to:* Every mistake: while somebody writes a query, when the contract is emitted, before a migration runs, before a statement is sent, and otherwise when the statement runs.

- **While somebody writes a query,** TypeScript compares it with the contract. It marks `where({ contry: 'DE' })`, because `User` has no such field.[^POS-95194] In raw SQL, it can't check the names.
- **When the contract is emitted,** Prisma ORM checks that the models make sense in themselves, and needs no database for this.[^POS-54679] If somebody writes `@@index([contry])` in the Prisma schema, the error names the file and the line.[^POS-35112] It can report several mistakes in one run.[^POS-39808] The place stands only in the error and never in the contract, so the contract doesn't depend on the file in which a model stands.[^POS-97115]
- **Before a migration runs,** `migration check` finds migrations that are damaged, from the files alone.[^POS-87424] `db migrate --dry-run` reads the database as well, and would have reported the missing migration of the example before the deploy.
- **Before a statement is sent,** Prisma ORM checks what TypeScript couldn't see.[^POS-77818] This is how it found the missing country. It also refuses some values, because their type can't represent them exactly ([Types and values](types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)).[^POS-94379]
- **When the statement runs,** the database finds what only it can know, for example that an email address is taken.

[^POS-95194]: **POS-95194.** TypeScript must check every name in a query against the contract. *Applies to:* Queries in the ORM client and the query builder on SQL databases. In raw SQL, a wrong name shows only when the statement runs. *Why:* [Queries: The query builder writes one SQL statement from tables and columns](queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns), [Queries: Every plan passes the same check and the same middleware](queries.md#every-plan-passes-the-same-check-and-the-same-middleware)
[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Applies to:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Why:* [Command line](command-line.md#the-config-names-the-contract-source-the-database-and-the-extensions), [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database)
[^POS-35112]: **POS-35112.** An error of `contract emit` or of the editor must name the place in the source. *Applies to:* Every mistake whose place is known: the line in the Prisma schema, or the call in TypeScript. *Why:* [Data contract](data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Prisma Schema Language](data-contract/prisma-schema-language.md#the-editor-reports-the-same-mistakes-as-contract-emit), [Writing an error or a warning](errors/writing-errors.md#warnings-of-the-same-kind-are-collected-and-shown-together)
[^POS-39808]: **POS-39808.** `contract emit` may report several mistakes in one run. *Applies to:* Every contract source. Whether it finds all of them in one run depends on the mistakes.
[^POS-97115]: **POS-97115.** `contract.json` must not say in which language or where its source was written, so that no other part of Prisma ORM has to know it. *Applies to:* Every contract. Neither a path nor a line number gets into it, and support for a further language can be added without a change to the other parts. *Why:* [Data contract: `contract emit` writes `contract.json`, and its types to `contract.d.ts`](data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [Data contract: Emitting is deterministic, so CI can check the committed files](data-contract.md#emitting-is-deterministic-so-ci-can-check-the-committed-files), [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database)
[^POS-87424]: **POS-87424.** `migration check` must need no database. *Applies to:* Every project. Everything that it checks is in the repository. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database)
[^POS-77818]: **POS-77818.** Before a statement is sent, Prisma ORM must check the values in it that TypeScript couldn't check, such as a filter value that is `undefined`. *Applies to:* The ORM client on every database, for a filter value that is `undefined`. A parameter of a prepared statement that is `undefined` is refused everywhere, also in the query builders. The query builder for MongoDB doesn't refuse any other comparison with `undefined` yet, but must do so before MongoDB is Generally Available. For the query builder for SQL databases, this isn't decided. A value that its type can't represent exactly is refused on every database if its codec checks this. What only the database can know, such as whether an email address is taken, shows when the statement runs, and so does a wrong name in raw SQL.
[^POS-94379]: **POS-94379.** Prisma ORM must refuse a value before it is sent if its type can't represent it exactly. *Applies to:* Values whose codec checks this, on every database.

If the code had declared `country` as `string | undefined`, TypeScript would have refused the query while it was written. The ORM client checks it all the same, because a type can be wrong, and JavaScript has none[^POS-86182] ([ADR 351](../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)).

## `SqlQueryError` and `SqlConnectionError` have the same form for every SQL database

Prisma ORM brings the errors of all SQL databases into the same form,[^POS-99698] so that an application can handle them without knowing which database it has. A query that fails there throws one of two kinds:

[^POS-99698]: **POS-99698.** The errors of a SQL database must reach the application in a form that is common to all SQL databases. *Applies to:* Every SQL database: a query that fails there throws a `SqlQueryError` or a `SqlConnectionError`. An application on MongoDB doesn't get these two. *Why:* [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Databases: A new database needs a new target, and sometimes a new family](databases.md#a-new-database-needs-a-new-target-and-sometimes-a-new-family)

- **A `SqlQueryError` means that the database has answered, and has refused something.**[^POS-36120] Mostly this is a statement, because of a constraint, a missing permission or a mistake in the SQL. It can also be the connection, if the server answers but refuses it: on PostgreSQL and MySQL, because the password is wrong, the database doesn't exist, or too many connections are open. `sqlState` says in five characters what kind of refusal it is, if this is known.[^POS-80194] `constraint` names the violated constraint, if the database gives its name.
- **A `SqlConnectionError` means that there was no working connection.**[^POS-79865] The server couldn't be reached, or the connection broke. On SQLite, it also means that the database is locked. If `transient` is `true`, another attempt might succeed.[^POS-17865]

[^POS-36120]: **POS-36120.** A `SqlQueryError` must mean that the database has answered and has refused something. *Applies to:* Every SQL database. Mostly this is a statement. On PostgreSQL, MySQL and MariaDB, it can also be the connection, for example because the password is wrong, the database doesn't exist or too many connections are open. If the serverless client for PostgreSQL can't open its connection, the error is `DRIVER.CONNECTION_FAILED` instead.
[^POS-80194]: **POS-80194.** The field `sqlState` of a `SqlQueryError` must say in five characters what kind of refusal it is, and `constraint` name the violated constraint. *Applies to:* Every SQL database, if the kind is known, and if the database gives the name of the constraint.
[^POS-79865]: **POS-79865.** A `SqlConnectionError` must mean that there was no working connection. *Applies to:* Every SQL database: the server couldn't be reached, or the connection broke. On SQLite, it also means that the database is locked. If the server answers and refuses the connection, this is a `SqlQueryError`. If the serverless client for PostgreSQL can't open its connection, the error is `DRIVER.CONNECTION_FAILED` instead.
[^POS-17865]: **POS-17865.** The field `transient` of a `SqlConnectionError` must be `true` only if another attempt might succeed. *Applies to:* Every SQL database. Whether a second attempt is safe is for the application to decide.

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

[^POS-69407]: **POS-69407.** If a database reports a violated unique constraint with a number of its own, Prisma ORM must turn it into the `sqlState` `23505`. *Applies to:* Every SQL database, so that an application compares the same value on each. SQLite, for example, has such numbers.
[^POS-69380]: **POS-69380.** An error from a SQL database must have the original error of the database or its library in `cause`. *Applies to:* `SqlQueryError` and `SqlConnectionError`.

In a few situations, the application gets an error with a code instead. If the commit of a transaction that was started with a function, such as with `db.transaction`, fails, this is `RUNTIME.TRANSACTION_COMMIT_FAILED`, with the reason in `cause`. A `commit()` that is called by hand fails with the error itself.[^POS-62641] If a query on PostgreSQL takes longer than the limit set for the library `pg`, the error of `pg` gets the code `DRIVER.QUERY_TIMEOUT`.[^POS-25978] And if a request opens its own connection with the [serverless client](runtime-and-middleware/client.md), a failure there is `DRIVER.CONNECTION_FAILED`.[^POS-43274]

[^POS-62641]: **POS-62641.** If the commit of a transaction fails, the caller must get an error with a code of its own, because the changes may be stored all the same. *Applies to:* The outermost transaction, if it is started with a function, such as with `db.transaction`, on SQL databases. The code is `RUNTIME.TRANSACTION_COMMIT_FAILED`, and the error with which the commit failed is its cause, usually that of the driver. The runtime then tries to roll back, and destroys the connection if this fails, too. The code is the same in cases where nothing is stored, for example if PostgreSQL has answered the commit with a rollback, or if the runtime has refused the commit because a savepoint was still open. A `commit()` that is called by hand fails with the error itself, which is `DRIVER.TRANSACTION_ROLLED_BACK` if PostgreSQL has answered with a rollback. *Why:* [Transactions](runtime-and-middleware/transactions.md#if-the-state-of-a-connection-is-unknown-the-connection-is-destroyed)
[^POS-25978]: **POS-25978.** If a query takes longer than the limit set for the library `pg`, its error must have the code `DRIVER.QUERY_TIMEOUT`. *Applies to:* PostgreSQL, for the option `query_timeout` of `pg`. The statement may still be stored. If it is the commit of `db.transaction` that takes too long, the code is `RUNTIME.TRANSACTION_COMMIT_FAILED`, with this error in `cause`. If the connection is lost before the time has passed, the error is a `SqlConnectionError`.
[^POS-43274]: **POS-43274.** If the serverless client can't open its connection, the error must have the code `DRIVER.CONNECTION_FAILED`. *Applies to:* PostgreSQL, when a request opens its own connection with `connect`.

After a connection has failed, or the time limit of a statement has passed, a driver for a SQL database doesn't send the statement again, because the database may have run it already.[^POS-15191] The application decides whether a second attempt is safe ([Runtime and middleware](runtime-and-middleware.md#if-the-connection-to-a-sql-database-breaks-the-application-gets-an-error-and-decides-itself-whether-to-retry)).

[^POS-15191]: **POS-15191.** A driver for a SQL database must not send a statement again after its connection has failed or the answer has taken too long: the application gets the error and decides itself whether to retry. *Applies to:* Every statement, read or write, inside or outside of a transaction. A driver repeats only a prepared statement that has failed because the database no longer has it or because its plan is out of date, and only if the first attempt can't have stored anything. *Why:* [Runtime and middleware](runtime-and-middleware.md#if-the-connection-to-a-sql-database-breaks-the-application-gets-an-error-and-decides-itself-whether-to-retry), [Prepared statements](runtime-and-middleware/prepared-statements.md#if-the-database-no-longer-has-a-prepared-statement-the-driver-prepares-it-again-and-retries-once)

## An `InvariantError` reports a bug in Prisma ORM

A bug shows in a state that should be impossible. Prisma ORM can't go on reliably from there, so it stops at once.[^POS-77645] An `InvariantError` has no code, because it isn't meant to be handled. It keeps its *stack trace*, the list of the calls that led to it, and a command asks the user to report it.[^POS-53256] If a bug looked like an ordinary error, it would stay hidden.

[^POS-77645]: **POS-77645.** If Prisma ORM finds itself in a state that should be impossible, it must stop at once. *Applies to:* Every part of Prisma ORM. It throws an `InvariantError`.
[^POS-53256]: **POS-53256.** An `InvariantError` must keep its stack trace, and a command must ask the user to report it. *Applies to:* Every bug in Prisma ORM. A command then exits with `1`.

So whoever writes an error for something that was to be expected gives it a code of its own.[^POS-15217] Without one, nobody could tell it from a bug ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

[^POS-15217]: **POS-15217.** An error for something that was to be expected must have a code, so that nobody takes it for a bug. *Applies to:* Every error that Prisma ORM writes for a mistake or a failure that it has found itself. The errors of a SQL database, `SqlQueryError` and `SqlConnectionError`, are recognized by their kind and not by a code. `TypeError` and `RangeError` are allowed for what they mean in JavaScript.

## `db verify` reports a difference as a finding, and not as an error

`db verify` compares a database with the contract. If it finds that production has no column `city`, it has done its work. The missing column is a *finding*, a part of its result, and `ok` is `true`.[^POS-17716][^POS-33773] A script sees by the [exit code](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem) that there are findings. If `db verify` can't reach the database, it knows nothing about the column. Only this is an error, with `ok` as `false`.

[^POS-33773]: **POS-33773.** `ok` must say whether a command or a call could do its work, and not whether it has found what one would like. *Applies to:* The JSON document of every command, and the results of the control client. If a command whose job is a check has found a problem, `ok` is `true`. If `db sign` leaves a contract space unsigned, `ok` is `false`, because signing was its job. *Why:* [Command line](command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result)

In JSON, the findings stand in the list `diagnostics`. Each has [the same fields as an error with a code](errors/fields.md).[^POS-38347][^POS-36863]

[^POS-38347]: **POS-38347.** In JSON, findings and warnings must stand in the list `diagnostics`, each with a code. *Applies to:* Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned. *Why:* [Command line](command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result)
[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Applies to:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Why:* [Command line](command-line.md#an-error-says-why-it-happened-and-what-the-user-can-do-next), [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result), [The fields of an error](errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out)

## Prisma ORM warns about a problem that needn't stop the work

When a migration has run, Prisma ORM records in the database which contract it now satisfies. This is the *[contract signature](../glossary.md#contract-signature)*. Suppose that the new version of the application starts a minute before the migration has added `city`. A client for a SQL database then checks the contract signature, finds the old contract there, and writes a warning to its log.[^POS-35519] It runs the queries all the same, because an application must not stop over a record that Prisma ORM keeps for itself.[^POS-20659] The web page fails during this minute, because its query asks for all fields, also for `city`. A query for the email addresses alone works ([ADR 333](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)).

[^POS-35519]: **POS-35519.** When an application first uses a SQL database, the runtime must compare the contract signature with its own contract, and only warn if they differ. *Applies to:* Every client on a SQL database, unless the application turns it off with `verifyContractSignature: false`. *Why:* [Data contract](data-contract.md#hashes-identify-a-contract-and-db-verify-compares-the-databases-schema-with-it), [Runtime and middleware](runtime-and-middleware.md), [Runtime and middleware: The client warns if a SQL database was last signed for another contract, and runs the query all the same](runtime-and-middleware.md#the-client-warns-if-a-sql-database-was-last-signed-for-another-contract-and-runs-the-query-all-the-same)
[^POS-20659]: **POS-20659.** An application must never stop serving queries because of the contract signature. *Applies to:* Every client. The commands are another matter: `db verify`, `db sign` and `db migrate` stop if they can't read the signature. *Why:* [Runtime and middleware](runtime-and-middleware.md#the-client-warns-if-a-sql-database-was-last-signed-for-another-contract-and-runs-the-query-all-the-same)

Without a logger of the application's own, the client's warnings go to the console.[^POS-55053] Otherwise nobody would learn of these problems ([ADR 340](../../architecture%20docs/adrs/ADR%20340%20-%20The%20client%20logs%20to%20the%20console%20when%20given%20no%20log.md)).

[^POS-55053]: **POS-55053.** If the application passes no logger, the client must write errors, warnings and information to the console. *Applies to:* Every client on every database. Debug events are dropped, because they come with every statement. An application that wants silence passes a logger whose methods do nothing. *Why:* [Creating and closing a client](runtime-and-middleware/client.md#the-client-logs-to-the-console-if-the-application-passes-no-logger)

If a warning gives advice that its reader can't follow, it comes back whatever they do. It teaches them to ignore warnings, also those that matter. So there are limits to what we warn of. Suppose that the team later lets Supabase sign its users in, and that a model of the application refers to Supabase's table of users:

- **A warning advises only what its reader can do.**[^POS-77631] If Supabase drops an index of its own table, `db verify` states this as a warning. It gives no advice to restore the index, because the table belongs to Supabase ([Principles](../principles.md#advice-the-user-can-follow-a-warning-advises-only-what-its-reader-can-do)).
- **What the author has written on purpose is normally no reason for a warning.**[^POS-74182] With `onDelete: Cascade` in the relation, the database also deletes the row of the application when Supabase deletes the user. Prisma ORM doesn't warn, because the author has chosen this in the code.
- **Prisma ORM says what it has left out or couldn't check,** because the user would otherwise take the result for complete.[^POS-26187] If a table is marked as `external`, because somebody else changes it, `migration plan` leaves changes to it out of the migration, and names the table in a warning.

[^POS-77631]: **POS-77631.** A warning must advise only what its reader can do. *Applies to:* Every warning. It may state a fact about which its reader can do nothing. For example, `db verify` warns that Supabase has dropped an index of its own table, and doesn't advise to restore it.
[^POS-74182]: **POS-74182.** What the author has written on purpose should not be a reason for a warning. *Applies to:* Every warning about a choice that is valid for some users, for example not about `onDelete: Cascade`. If what somebody has written is almost certainly a mistake, a warning is right.
[^POS-26187]: **POS-26187.** Prisma ORM must say what it has left out or couldn't check. *Applies to:* Every command. For example, `migration plan` names in a warning each table that it leaves out because it is marked as `external`.

If the same warning applies to many objects of one contract, it is given once, with a list of their names[^POS-48949] ([Writing an error or a warning](errors/writing-errors.md#warnings-of-the-same-kind-are-collected-and-shown-together)).

[^POS-48949]: **POS-48949.** If many objects of one contract have the same warning, it must be given once, with a list of their names. *Applies to:* Warnings while a contract is built. A few of the same kind are shown in full. A warning that comes from reading the source, such as one about an outdated name of a type, is reported for each place, with the file and the line. *Why:* [Writing an error or a warning](errors/writing-errors.md#warnings-of-the-same-kind-are-collected-and-shown-together)

## `meta` is safe to log, but `cause` and `detail` aren't always

`meta` can be written to a log or handed to an agent: it must be safe to pass on, and must contain no secrets[^POS-31760] ([ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)). For example, if a command can't reach the database, `meta` has the parts of its address, but not the password. The commands also remove passwords from what they print.[^POS-97948]

[^POS-31760]: **POS-31760.** `meta` must contain no secrets, and be safe to write to a log or to hand to an agent. *Applies to:* Every error and finding with a code of Prisma ORM. If a command can't reach the database, for example, `meta` has the parts of its address, but not the password.
[^POS-97948]: **POS-97948.** A command must never show a password or another secret. *Applies to:* Every output of a command. The address of a database is shown without its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed. *Why:* [Command line](command-line.md#reports-go-to-standard-error-and-data-to-standard-output), [Writing a command](command-line/writing-a-command.md#the-reports-of-all-commands-have-the-same-tone-symbols-colors-and-levels-of-detail)

This isn't a promise about everything that hangs on an error.[^POS-24493] `cause` contains the original error of the database or a library, unchanged. A `SqlQueryError` also has the field `detail`, with what the database says in addition. If an email address is taken, PostgreSQL quotes it there. So it isn't enough to remove `cause`: an application that writes whole errors to a log has to decide who may read them.[^POS-57988]

[^POS-24493]: **POS-24493.** Only `meta` is promised to be safe to pass on, and neither `cause` nor the field `detail` of a `SqlQueryError`. *Applies to:* Every error. `cause` is the original error of the database or a library, unchanged, and `detail` is what the database says in addition.
[^POS-57988]: **POS-57988.** An application that writes whole errors to a log has to decide who may read them. *Applies to:* Every application, because it isn't enough to remove `cause`.

If a value in the database can't be converted for the application, the error names the *[codec](../glossary.md#codec)*, the part that converts it, and usually the table and the column.[^POS-76687] The preview of the value in it shows at most a short piece.[^POS-19532]

[^POS-76687]: **POS-76687.** If a value from the database can't be converted, the error must name the codec, and usually also the table and the column. *Applies to:* Every value that is read from the database. On MongoDB, the collection and the path of the field take the place of the table and the column. They are left out if they aren't known.
[^POS-19532]: **POS-19532.** If a value from the database can't be converted, the preview of the value in the error must be at most a short piece of it. *Applies to:* Every value that is read from the database. This isn't a promise that the error contains nothing else of the value: its text and the original error in `cause` can quote it.

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [The fields of an error](errors/fields.md): Which fields an error of Prisma ORM has and when, the kinds of next steps, how errors and findings look in JSON, what the severity means, and how a program recognizes an error without its class. For example: in JSON, the list of next steps is there even if it is empty. What the fields are for is explained on "Errors".
- [Writing an error or a warning](errors/writing-errors.md): The rules for code that reports something, for contributors and authors of extensions: which namespace and code an error gets, how it is thrown and returned, when it is an InvariantError, and how warnings of a build are collected. For example: no database has a namespace of its own. What an error tells its reader is explained on "Errors".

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

**Pages that aren't binding**

- [Error reference](../../reference/error-reference.md): Every published error code of Prisma ORM, grouped by namespace such as `CONTRACT`, `RUNTIME` and `MIGRATION`: when it is raised, which data the error carries, and what the exit code of a command says. prisma.io publishes this page.

<!-- recall:end -->
