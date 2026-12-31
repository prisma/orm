---
type: Subject Page
title: "Writing an error or a warning"
description: "How code of Prisma ORM or of an extension reports a problem: whether it is a finding, a bug, a warning or an error, whether to throw or to return it, which code it gets, and when a warning is due. For example: a state that should be impossible is a bug, even if the code could go on. What a program receives, and what an error may advise, is explained on \"Errors\"."
x-belongs-to: /design/subjects/errors.md
x-presents: [POS-77645]
---

# Writing an error or a warning

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Errors](../errors.md). <!-- recall -->

Code of Prisma ORM and of its extensions reports a problem in one of four forms: as a finding, a bug, a warning or an error with a code. If you write such code, this page tells you which form to choose, and how your report gets to the user.

As a rule, your code reports a problem in the place where it finds it, because it knows best there what exactly is wrong.[^POS-70472] This is how a command reports that the file of a migration is missing:

[^POS-70472]: **POS-70472.** An error must be written in the place where the mistake is found, with its code, its cause and usually the next steps. *Scope:* Every error with a code of Prisma ORM. If a migration fails while it runs, the command adds the next steps, because only it knows what the user has typed. *Explained in:* [Errors](../errors.md#the-code-that-finds-a-mistake-writes-the-error)

```ts
import { structuredError } from '@prisma/orm-framework/utils/structured-error';

throw structuredError('MIGRATION.FILE_MISSING', 'Migration file not found', {
  why: `No migration.ts under "${dir}".`,
  nextActions: [
    { kind: 'run-command', label: 'Create the migration', command: '{bin} migration new' },
  ],
  meta: { dir },
});
```

`{bin}` stands for the program that the user has started. This code doesn't know the name of that program, so the command line puts it in before anybody sees the error.[^POS-45951]

[^POS-45951]: **POS-45951.** The code that writes an error must not name the program in a command that it suggests: the name must be filled in when the error is shown. *Scope:* Every error and finding of the commands. The code writes `{bin}` in this place, and no reader ever sees it. *Explained in:* [Writing a command](../command-line/writing-a-command.md#the-commands-dont-depend-on-the-name-of-the-prisma-tool)

The command adds the next steps if a migration fails while it runs, because only the command knows what the user has typed. In this one case, the error isn't complete where it is found.[^POS-70472]

[Errors](../errors.md) explains what the fields mean, what an error may advise, and what it can contain.

## A check returns the problems that it finds, and doesn't throw them

A check that has found a problem has done its work, so it returns a finding.[^POS-434993] An error is for code that couldn't do its work. Four questions, asked in this order, also tell a bug and a warning apart from these:

[^POS-434993]: **POS-434993.** Code that was asked to look for a problem must return what it finds as data, beside its result, and never throw it. *Scope:* Every check, also inside a package or in an extension, because it has done its work once it has found the problem. If the code has only noticed something that needn't be corrected, this is at most a warning. For the commands, POS-17716 says the same.

1. **Was the code asked to look for this problem, and does the check fail because of it?** Then it is a *finding*. The code has done its work, so it returns the finding as data, beside its result, and never throws it.[^POS-434993] If the code has only noticed something that needn't be corrected, this is at most a warning. `db verify`, for example, looks for missing indexes. If one is missing in the user's own table, this is a finding, because the database then doesn't have what the user's contract lists. If Supabase, a service that manages the users of an application, has dropped one from a table of its own, it isn't a finding, because Supabase may change its tables.
2. **Should this state be impossible?** Then the code has a *bug*, and it throws an `InvariantError`.[^POS-69425] It does so even if it could go on somehow, because nothing after an impossible state can be relied on.[^POS-77645] For Prisma ORM's own code, this reports a bug to the developers of Prisma ORM ([Errors](../errors.md#an-invarianterror-reports-a-bug-in-prisma-orm)). For an extension from somebody else, it isn't decided who is to be told.
3. **Can the work be done all the same, as the user has asked for it?** Then it is at most a *warning*. [When one is due](#a-warning-gives-only-advice-that-the-user-can-follow) is explained below.
4. **None of these?** Then the work can't be done, and it is an *error with a code*.[^POS-250413] The user may have made a mistake, a file may be missing, or a server may be out of reach.

[^POS-69425]: **POS-69425.** A bug in Prisma ORM must be reported as an `InvariantError`, which has no code. *Scope:* Every state that should be impossible. Nobody is meant to handle this error. *Explained in:* [Glossary](../../glossary.md#invariant), [Errors: Errors](../errors.md#errors), [Errors: An error that Prisma ORM finds itself has a code](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: An `InvariantError` reports a bug in Prisma ORM](../errors.md#an-invarianterror-reports-a-bug-in-prisma-orm)
[^POS-77645]: **POS-77645.** If Prisma ORM finds itself in a state that should be impossible, it must stop at once. *Scope:* Every part of Prisma ORM. It throws an `InvariantError`. *Explained in:* [Errors](../errors.md#an-invarianterror-reports-a-bug-in-prisma-orm)
[^POS-250413]: **POS-250413.** If the work can't be done as the user has asked for it, code must report an error with a code, and otherwise at most a warning. *Scope:* All code of Prisma ORM that has a problem to report which is neither a finding (POS-434993) nor a bug (POS-69425). The cause may be a mistake of the user, a missing file or a server out of reach. *Explained in:* [Errors: An error that Prisma ORM finds itself has a code](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: A warning gives only advice that you can carry out](../errors.md#a-warning-gives-only-advice-that-you-can-carry-out)

A command of Prisma ORM returns its findings and warnings in the list `diagnostics`, beside its result.[^POS-38347] [Writing a command](../command-line/writing-a-command.md) shows where, and [The fields of an error](fields.md) which fields each entry has.[^POS-36863] For a check that belongs to an extension, no way is documented by which such a command could call it and receive its findings.

[^POS-38347]: **POS-38347.** In JSON, findings and warnings must stand in the list `diagnostics`, each with a code. *Scope:* Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned. *Explained in:* [Glossary](../../glossary.md#finding), [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Writing a command](../command-line/writing-a-command.md#writing-a-command), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract)
[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Scope:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Explained in:* [Glossary](../../glossary.md#finding), [Command line](../command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [The fields of an error](fields.md#in-json-summary-replaces-message-and-cause-is-left-out)

The same fact can be a finding for one command and an error for another. A *ref*, for example, is a file in the repository that names the contract with which an environment, such as production, is to be signed. It may name a contract that doesn't exist. `migration check` is asked to look for damage of this kind, so it returns a finding. A command that needs this very contract in order to go on reports an error[^POS-17716].

[^POS-17716]: **POS-17716.** What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error. *Scope:* Every command whose job is a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. `db sign` is no such command, although it checks the database first: if it leaves a contract space unsigned, it fails with an error. *Explained in:* [Glossary: Finding](../../glossary.md#finding), [Glossary: `db verify`](../../glossary.md#db-verify), [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](../command-line/what-a-script-can-rely-on.md), [Writing a command](../command-line/writing-a-command.md#a-command-has-its-own-exit-code-only-if-scripts-need-it), [Errors: An error that Prisma ORM finds itself has a code](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: `db verify` reports a finding if the database doesn't satisfy the contract](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract)

The function `assertNever` reports a bug in code that has a branch for each value of a set, for example for each kind of next step. You call it after the last branch. If you have forgotten a value, TypeScript reports it, and if the code still gets there, an `InvariantError` is thrown. Use it only for a set to which no release adds a value. For all others, write a last branch for unknown values, which throws an error with a code.[^POS-24761]

[^POS-24761]: **POS-24761.** Code that treats each value of a closed set in its own way should end with `assertNever`. *Scope:* All code of Prisma ORM. TypeScript then reports a value that was forgotten, and at run time, an `InvariantError` is thrown. For an open set, to which a release may add values, the code needs a real default branch instead, which reports an ordinary error if a user can reach it.

Code of Prisma ORM never throws a plain `new Error('…')`. A program couldn't recognize it, and it doesn't say either that it is a bug. A `TypeError` or a `RangeError` is allowed for what it means in JavaScript ([ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).[^POS-48369]

[^POS-48369]: **POS-48369.** Code of Prisma ORM must not throw a plain `new Error('…')`. *Scope:* All code except tests. `TypeError` and `RangeError` are allowed for what they mean in JavaScript.

If a query fails in a SQL database, the driver has to bring what the database or its library reports into the form that is common to all SQL databases, `SqlQueryError` or `SqlConnectionError`.[^POS-99698] [Errors](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database) says what the application receives.

[^POS-99698]: **POS-99698.** The errors of a SQL database must reach the application in a form that is common to all SQL databases. *Scope:* Every SQL database: a query that fails there throws a `SqlQueryError` or a `SqlConnectionError`. An application on MongoDB doesn't get these two. Some failures have an error with a code instead, such as a commit that fails (POS-62641), a query that takes longer than the limit set for `pg` (POS-25978), and a serverless client that can't open its connection (POS-43274). POS-88397 names them all. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Adding a database](../databases/adding-a-database.md#the-driver-connects-and-applies-the-session-settings-to-every-connection), [Errors: Errors](../errors.md#errors), [Errors: An error that Prisma ORM finds itself has a code](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: `SqlQueryError` and `SqlConnectionError` have the same form for every SQL database](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database)

## Code inside a package usually throws, and commands return their errors

Inside a package, an error is thrown, because this ends the work at once and keeps the context. If each function returned its failures instead, each would have to pass on those of all functions that it calls. A function may still do so if its caller has to handle the failure.[^POS-89666]

[^POS-89666]: **POS-89666.** Inside a package, code may throw an error with a code, or return it in a result if its caller has to handle the failure. *Scope:* All code that isn't called from outside.

These return an expected error in a result: the commands, the *runner*, which executes migrations, and [four functions of the control client](../errors.md#queries-throw-their-errors-while-migrate-and-dbupdate-return-them), `migrate`, `dbInit`, `dbUpdate` and `dbSign`. Not everything that is called from outside does so. A query throws, because its rows are read one after the other. `connect()` and `bringPrismaContractSpaceUpToDate` of the control client throw, too, and so do the functions that build a contract in TypeScript.[^POS-50855] The same error object can be thrown and returned, so nothing has to be converted[^POS-44026].

[^POS-50855]: **POS-50855.** The commands, the runner that executes migrations, and four functions of the control client must return their expected errors in a result. *Scope:* The four functions are `migrate`, `dbInit`, `dbUpdate` and `dbSign`. Some others return a result too, such as `emit` of the control client. These throw: a query, because its rows are read one after the other, `connect()` and `bringPrismaContractSpaceUpToDate` of the control client, and the functions that build a contract in TypeScript.
[^POS-44026]: **POS-44026.** The same error object must be usable both to be thrown and as the failure of a result. *Scope:* Every error with a code of Prisma ORM, so that nothing has to be converted.

Three rules keep an error whole on its way from the place where it is thrown to the outside:

- **Code catches only what it can handle.** It lets an error that it doesn't know pass, and doesn't wrap it so that it looks expected.[^POS-39947] Only the outermost function catches what is left, and reports an error without a code as a bug. Nobody adds a code that only says "something has failed", because its reader could do nothing with it.[^POS-73947]
- **An error of a driver or a database passes through the lower layers.** It is wrapped only where Prisma ORM can say more to the user, and then stays there as the `cause`.[^POS-25183]
- **Only `ok` says whether an operation has succeeded.** There is no second word for it, such as a status `failed`, because each caller would have to learn that one, too.[^POS-19898] The field `outcome` of a check says something else: what the check has found ([ADR 245](../../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

[^POS-39947]: **POS-39947.** Code must catch only errors that it can handle, and let one that it doesn't know pass without wrapping it. *Scope:* Every part of Prisma ORM, with these exceptions. The outermost function catches what is left, to report it. What a logger throws is discarded, and so is whatever goes wrong with a telemetry report. What a middleware throws in `activityFinalized`, or in `activityEnded` after the activity has failed or its transaction was rolled back because its function has thrown, is only logged. An error without a code that a codec throws is wrapped with a code and kept in `cause`, unless it is an `InvariantError`. One that has a code already may pass as it is.
[^POS-73947]: **POS-73947.** There must be no catch-all code: an error that reaches the outermost function without a code must be reported as a bug. *Scope:* Every command and every operation of the control client. A command then exits with `1`. Every code stands for a failure that somebody has named.
[^POS-25183]: **POS-25183.** An error of a driver or a database must pass through the lower layers, and be wrapped only where Prisma ORM can say more to the user. *Scope:* Every such error. The original is kept as the cause. Bringing the error of a SQL database into the common form, `SqlQueryError` or `SqlConnectionError`, is no such wrapping, and is required.
[^POS-19898]: **POS-19898.** Only `ok` may say whether an operation has succeeded, and no second word, such as `outcome: 'failed'`. *Scope:* Every operation that returns a result, and every command. The field `outcome` of a command whose job is a check says what the check has found, also if this is `failed`, as for `migration check`, while `ok` is `true`. In `db sign`, it says how each contract space has ended.

## A code's namespace says what kind of work went wrong

The *namespace* is the part of a code before the dot. Prisma ORM itself has these[^POS-18001]:

[^POS-18001]: **POS-18001.** Prisma ORM's own codes may use only the namespaces `CONFIG`, `CLI`, `CONTRACT`, `PSL`, `PLAN`, `RUNTIME`, `ORM`, `DRIVER` and `MIGRATION`. *Scope:* Every code of Prisma ORM itself. `CONFIG` is for loading and checking the config and for something required that it lacks, `CLI` for how a command was called and for setting up a project, `CONTRACT` for writing, emitting and validating a contract and for whether a database satisfies it, `PSL` for the text of a Prisma schema, `PLAN` for planning a query, `RUNTIME` for running one, `ORM` for writing one with the ORM client or the query builder, `DRIVER` for the exchange with the database, and `MIGRATION` for writing, planning and running migrations. An extension can also have a namespace with its own name. *Explained in:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)

| Namespace | What the error is about |
| --- | --- |
| `CONFIG` | Loading and checking the config, or something required that it lacks |
| `CLI` | How a command was called, and setting up a project |
| `CONTRACT` | Writing, emitting and validating a contract, and whether a database satisfies it |
| `PSL` | The text of a Prisma schema |
| `ORM` | Writing a query with the ORM client or the query builder, for example a wrong argument |
| `PLAN` | Planning a query, for example a query that was planned for another contract than the client's |
| `RUNTIME` | Running a query: codecs, transactions, prepared statements, reading rows, middleware |
| `DRIVER` | The exchange with the database, for example a connection or a time limit |
| `MIGRATION` | Writing, planning and running migrations[^POS-18001] |

The kind of work decides, and neither the place in the code nor the database. If `db verify` finds that a database was signed with another contract, the code begins with `CONTRACT` and not with `CLI`, although a command has found it.[^POS-47757] If only PostgreSQL can have a certain problem while a query runs, the code begins with `RUNTIME`, and `meta` names the database.[^POS-33007] So a code can stay as it is when a check moves from the code for one database to the code that all share[^POS-21295].

[^POS-47757]: **POS-47757.** The namespace of a code must say in which kind of work something went wrong, and not which database is in use or which package found the mistake. *Scope:* Every error and finding. Only an extension can have a namespace with its own name. If only one database can have a problem while a query runs, a field in `meta` names it. *Explained in:* [Glossary](../../glossary.md#error-code), [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)
[^POS-33007]: **POS-33007.** No database may have a namespace of its own: a problem that only one can have gets the namespace of the work that went wrong. *Scope:* Every code for one database, its adapter or its driver, for example `RUNTIME` for a query, with the database named in `meta`, `DRIVER` for the exchange with the database, `CONTRACT` for a mistake in the contract, and `MIGRATION` for writing, planning or running a migration.
[^POS-21295]: **POS-21295.** A code must stay the same if the check for it moves from one package to another. *Scope:* Every code of Prisma ORM, for example if a check moves from the code for one database to the code that all share. *Explained in:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)

Prisma ORM's own list is closed:[^POS-17336] another namespace needs a change to [ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md). The codes of a namespace are declared by the code that is responsible for it,[^POS-72358] and TypeScript doesn't check whether a code is unique among all of them.

[^POS-17336]: **POS-17336.** A new namespace of Prisma ORM itself needs a change to ADR 239. *Scope:* The namespaces that POS-18001 names, and not those of extensions.
[^POS-72358]: **POS-72358.** The codes of a namespace must be declared by the code that is responsible for it, and not in a central list. *Scope:* Every namespace of Prisma ORM. The error reference, which is documentation, lists all codes. TypeScript doesn't check whether a code is unique among all namespaces, so whoever adds one has to look.

## An extension may use its own name as a namespace

An *[extension](../../glossary.md#extension)* may use its own name in capital letters as a namespace. The one for Supabase reports a token that isn't valid as `SUPABASE.JWT_INVALID`. If you write an extension of your own, this is a convention: Prisma ORM doesn't check whether the name is really yours,[^POS-66437] and whether your codes stay the same is up to you[^POS-39496].

[^POS-66437]: **POS-66437.** An extension may use its own name in capital letters as a namespace. *Scope:* Every extension. For one from somebody else, this is a convention, and Prisma ORM doesn't check whether the name is really the extension's. *Explained in:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)
[^POS-39496]: **POS-39496.** Prisma ORM promises nothing about the codes of other people's extensions. *Scope:* Every extension that somebody else publishes. Whether its codes stay the same is up to its author.

An extension may also use a code of Prisma ORM that exists, if its failure is of this kind. The one for pgvector reports a wrong argument as `ORM.ARGUMENT_INVALID`, like the ORM client itself.[^POS-80682] A new code in a namespace of the table may come only from Prisma ORM or from an extension that Prisma publishes. In any other extension, a new code gets the extension's own namespace[^POS-29169].

[^POS-80682]: **POS-80682.** An extension may use a code of Prisma ORM that exists, if its failure is of that kind. *Scope:* Every extension. The one for pgvector, for example, reports a wrong argument as `ORM.ARGUMENT_INVALID`. Only Prisma's own extensions may define new codes there.
[^POS-29169]: **POS-29169.** An extension from somebody else must not define codes of its own in the namespaces of Prisma ORM. *Scope:* The namespaces that POS-18001 names. Prisma's own extensions may define codes there.

`isStructuredError`, by which a program recognizes an error with a code, accepts only a certain form. The namespace consists of capital letters and digits, and begins with a letter. The same applies to the name after the dot, which can also have underscores. So a name with a hyphen can't be a namespace as it is.[^POS-68338]

[^POS-68338]: **POS-68338.** A code must consist of a namespace, a dot and a name: the namespace of capital letters and digits, the name of capital letters, digits and underscores, and each must begin with a letter. *Scope:* Every code, also of an extension from somebody else, because `isStructuredError` recognizes no other. *Explained in:* [Glossary](../../glossary.md#error-code)

## A new kind of failure usually gets a code of its own

A program recognizes a failure by its code, so a new kind that it should be able to tell from others needs one.[^POS-14072] The name begins with the thing concerned, such as `HASH_MISMATCH`, so that codes about the same thing are listed together[^POS-22048].

[^POS-14072]: **POS-14072.** A new kind of failure that a program should be able to tell from others must get a code of its own. *Scope:* Every such failure of Prisma ORM. Wrong arguments of a query can share `ORM.ARGUMENT_INVALID` and differ in the field `problem`.
[^POS-22048]: **POS-22048.** The name of a code should begin with the thing concerned, such as `HASH_MISMATCH`. *Scope:* The part of a code after its namespace.

Some codes cover several cases, which differ in a field of `meta`. Wrong arguments of a query, for example, can share `ORM.ARGUMENT_INVALID`, and the field `problem` says what is wrong.[^POS-14072] There is no general rule for when such a field is enough.

If your code is in Prisma ORM's own repository, change the [error reference](../../../reference/error-reference.md) together with it: add an entry for a new code,[^POS-38272] or the new case to the entry that exists[^POS-74360].

[^POS-38272]: **POS-38272.** A new code must get an entry in the error reference in the same change. *Scope:* Every code of Prisma ORM and of its own extensions.
[^POS-74360]: **POS-74360.** If a second place in the code uses an existing code, the entry of the code in the error reference must be extended with that place and its data. *Scope:* Every code of Prisma ORM and of its own extensions.

A code that is Generally Available can be removed or renamed [only in a new major version](../errors.md#programs-compare-an-errors-code-and-never-its-text), because programs that compare it would stop working without any error from TypeScript.[^POS-36023] Each removal is recorded in `packages/9-public/removed-error-codes.json`, with its reason and the code that replaces it, if there is one. CI fails without this record,[^POS-90404] and the release notes name the change[^POS-68520].

[^POS-36023]: **POS-36023.** Within a major version, a release must not remove or rename an error code, a field of an error, or data in `meta` that the error reference lists for a code, or change the type of a field. *Scope:* What is Generally Available, except for the codes of other people's extensions. *Explained in:* [Glossary](../../glossary.md#error-code), [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)
[^POS-90404]: **POS-90404.** If a code that the last release used is removed or renamed, there must be a record with the reason and the code that replaces it, and CI must fail without it. *Scope:* Every published code of Prisma ORM. The record is in `packages/9-public/removed-error-codes.json`. If no code replaces it, the record says so. The record doesn't make the change allowed: what is Generally Available may lose or rename a code only in a new major version.
[^POS-68520]: **POS-68520.** The release notes must name every code that was removed or renamed. *Scope:* Every published code of Prisma ORM.

## A warning gives only advice that the user can follow

A warning says that the work can be done, but that there is something the user should know. It gives advice only to somebody who can follow it.[^PRI-814297] If it asks for something that its reader can't do, it comes back on every run, and teaches them to ignore warnings, also those that matter.[^ASM-112262] A fact may be stated even if nobody can do anything about it[^POS-384542]:

[^PRI-814297]: **PRI-814297.** **No warning may give advice that the user can't follow** Prisma ORM gives no warning whose advice the user can't follow. *Explained in:* [Principles](../../principles.md#no-warning-may-give-advice-that-the-user-cant-follow), [Errors](../errors.md#a-warning-gives-only-advice-that-you-can-carry-out)
[^ASM-112262]: **ASM-112262.** A warning that comes back whatever somebody does teaches them to ignore warnings, also those that matter. *Explained in:* [Principles](../../principles.md#no-warning-may-give-advice-that-the-user-cant-follow), [Errors](../errors.md#a-warning-gives-only-advice-that-you-can-carry-out)
[^POS-384542]: **POS-384542.** A warning may state a fact about which its reader can do nothing, as long as it gives no advice. *Scope:* Every warning. For example, `db verify` warns that Supabase has dropped an index of its own table, and doesn't advise to restore it.

- **A fact without advice.** For the index that Supabase has dropped from its own table, `db verify` gives such a warning. It states what is missing and advises nothing, because the user can't restore it[^POS-384542] ([Principles](../../principles.md#no-warning-may-give-advice-that-the-user-cant-follow)).
- **What was left out or couldn't be checked.** The user has to know this, or they take the result for complete.[^POS-26187] If a table is marked as `external`, because somebody else changes it, `migration plan` leaves changes to it out of the migration, and names the table in a warning.

[^POS-26187]: **POS-26187.** Prisma ORM must say what it has left out or couldn't check. *Scope:* Every command. For example, `migration plan` names in a warning each table that it leaves out because it is marked as `external`. *Explained in:* [Principles](../../principles.md#no-warning-may-give-advice-that-the-user-cant-follow), [Errors](../errors.md#a-warning-gives-only-advice-that-you-can-carry-out)

A warning that tells its reader nothing new isn't needed:

- **The user has chosen it.** With `onDelete: Cascade`, the user has said in the code that the database also deletes the rows that depend on a deleted one. If a choice can surprise, it is better to make the user write it out like this than to warn of it on every run.[^POS-970054] A warning is right, though, if what somebody has written is almost certainly a mistake.[^POS-74182]
- **The feature tells it already,** by a type error, or by a refusal that names the remedy[^POS-574395].

[^POS-970054]: **POS-970054.** If a choice can surprise, the user should have to write it out, instead of being warned of it on every run. *Scope:* Every choice that is valid for some users, such as `onDelete: Cascade`. What the user has written out is then no reason for a warning (POS-74182).
[^POS-74182]: **POS-74182.** What the author has written on purpose should not be a reason for a warning. *Scope:* Every warning about a choice that is valid for some users, for example not about `onDelete: Cascade`. If what somebody has written is almost certainly a mistake, a warning is right.
[^POS-574395]: **POS-574395.** A warning isn't needed where a type error, or a refusal that names the remedy, tells the user already. *Scope:* Every feature of Prisma ORM.

## Many warnings of the same kind are shown as one

While Prisma ORM builds a contract, it collects the warnings,[^POS-86497] and shows a large group of the same kind only once, with the names of all objects concerned.[^POS-48949] Otherwise, the user would get the same long text many times. Suppose that they take fifty partial indexes from an existing database over into their contract under their existing names, and have written the conditions by hand. Prisma ORM can compare such a condition only by its text, which PostgreSQL may give back in another form, so it warns. The code that notices this sees one index at a time.

[^POS-86497]: **POS-86497.** The layer that builds a contract must collect the warnings and show them once, at the end. *Scope:* Every contract that is built. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line. *Explained in:* [Structures that recur in the code](../packages-and-layering/recurring-structures.md#structures-that-recur-in-the-code)
[^POS-48949]: **POS-48949.** If many objects of one contract have the same warning, it must be given once, with a list of their names. *Scope:* Warnings while a contract is built. A few of the same kind are shown in full. A warning that comes from reading the source, such as one about an outdated name of a type, is reported for each place, with the file and the line.

If your code warns while a contract is built, it therefore doesn't print the warning. It hands it to Prisma ORM as an `AuthoringWarning`, with four things: a code, the full text for a single object (`message`), a short name for this object (`item`), and a sentence that is true of every object with this problem (`summary`).[^POS-47623] `warnings` is the collection that Prisma ORM passes to your code, if there is one:

[^POS-47623]: **POS-47623.** Code that notices something during the building of a contract must hand over a finished warning, and not print it. *Scope:* Every warning while a contract is built: an `AuthoringWarning` with a code (`code`), the full text for a single object (`message`), a short name for this object (`item`), and a sentence that is true of every object with this problem (`summary`). If nobody collects the warnings, the code gives its warning at once. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line.

```ts
import {
  type AuthoringWarning,
  flushAuthoringWarnings,
} from '@prisma/orm-framework/components/authoring';

const warning: AuthoringWarning = { code, message, item, summary };

if (warnings !== undefined) warnings.push(warning);
else flushAuthoringWarnings([warning]); // nobody collects, so it is shown at once
```

Three rules apply:

- **Only warnings with the same code and the same common sentence are combined,** even if many small groups then make a long list. So the sentence decides about the grouping, and must not name the object.[^POS-57886]
- **Your code must also work if nobody collects its warnings.** It then shows the warning at once, as in the last line of the example, so that none is lost.[^POS-98873]
- **Everything special about your warning is in these four fields.** Don't change the code that collects the warnings for a new kind of them. It treats all kinds alike, because code written for one kind would lose the others[^POS-64655].

[^POS-57886]: **POS-57886.** Warnings may be combined only if they have the same code and the same common sentence, which must be true of each object in the group. *Scope:* Warnings while a contract is built, even if many small groups then make a long list. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line. So the common sentence must not name the object.
[^POS-98873]: **POS-98873.** Code that warns must also work if nobody collects its warnings, and then give its warning at once. *Scope:* Warnings while a contract is built.
[^POS-64655]: **POS-64655.** What carries the warnings must know nothing about their kinds. *Scope:* Warnings while a contract is built, because it would lose the others if it had been written for one kind.

A warning that belongs to a certain line of the source isn't collected. It is reported there, with the file and the line.[^POS-47623]
