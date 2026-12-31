---
type: Subject Page
title: "Writing an error or a warning"
description: "How code of Prisma ORM or of an extension reports a problem: whether it is a finding, a bug, a warning or an error, whether to throw or to return it, which code it gets, and when a warning is due. For example: a state that should be impossible is a bug, even if the code could go on. What a program receives, and what an error may advise, is explained on \"Errors\"."
x-belongs-to: /design/subjects/errors.md
---

# Writing an error or a warning

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Errors](../errors.md). <!-- recall -->

Code of Prisma ORM and of its extensions reports a problem in one of four forms: as a finding, a bug, a warning or an error with a code. If you write such code, this page tells you which form to choose, and how your report gets to the user.

As a rule, your code reports a problem in the place where it finds it, because it knows best there what exactly is wrong. This is how a command reports that the file of a migration is missing:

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

`{bin}` stands for the program that the user has started. This code doesn't know the name of that program, so the command line puts it in before anybody sees the error.

The command adds the next steps if a migration fails while it runs, because only the command knows what the user has typed. In this one case, the error isn't complete where it is found.

[Errors](../errors.md) explains what the fields mean, what an error may advise, and what it can contain.

## A check returns the problems that it was asked to find, and reports an error only if it can't do its work

A check that has found a problem has done its work, so it returns a finding. An error is for code that couldn't do its work. Four questions, asked in this order, also tell a bug and a warning apart from these:

1. **Was the code asked to look for this problem, and does the check fail because of it?** Then it is a *finding*. The code has done its work, so it returns the finding as data, beside its result, and never throws it. If the code has only noticed something that needn't be corrected, this is at most a warning. `db verify`, for example, looks for missing indexes. If one is missing in the user's own table, this is a finding, because the database then doesn't have what the user's contract lists. If Supabase, a service that manages the users of an application, has dropped one from a table of its own, it isn't a finding, because Supabase may change its tables.
2. **Should this state be impossible?** Then the code has a *bug*, and it throws an `InvariantError`. It does so even if it could go on somehow, because nothing after an impossible state can be relied on. For Prisma ORM's own code, this reports a bug to the developers of Prisma ORM ([Errors](../errors.md#an-invarianterror-reports-a-bug-in-prisma-orm)). For an extension from somebody else, it isn't decided who is to be told.
3. **Can the work be done all the same, as the user has asked for it?** Then it is at most a *warning*. [When one is due](#a-warning-is-for-work-that-can-be-done-all-the-same-and-advises-only-what-the-user-can-do) is explained below.
4. **None of these?** Then the work can't be done, and it is an *error with a code*. The user may have made a mistake, a file may be missing, or a server may be out of reach.

A command of Prisma ORM returns its findings and warnings in the list `diagnostics`, beside its result. [Writing a command](../command-line/writing-a-command.md) shows where, and [The fields of an error](fields.md) which fields each entry has. For a check that belongs to an extension, no way is documented by which such a command could call it and receive its findings.

The same fact can be a finding for one command and an error for another. A *ref*, for example, is a file in the repository that names the contract with which an environment, such as production, is to be signed. It may name a contract that doesn't exist. `migration check` is asked to look for damage of this kind, so it returns a finding. A command that needs this very contract in order to go on reports an error.

The function `assertNever` reports a bug in code that has a branch for each value of a set, for example for each kind of next step. You call it after the last branch. If you have forgotten a value, TypeScript reports it, and if the code still gets there, an `InvariantError` is thrown. Use it only for a set to which no release adds a value. For all others, write a last branch for unknown values, which throws an error with a code.

Code of Prisma ORM never throws a plain `new Error('…')`. A program couldn't recognize it, and it doesn't say either that it is a bug. A `TypeError` or a `RangeError` is allowed for what it means in JavaScript ([ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

If a query fails in a SQL database, the driver has to bring what the database or its library reports into the form that is common to all SQL databases, `SqlQueryError` or `SqlConnectionError`. [Errors](../errors.md#sqlqueryerror-and-sqlconnectionerror-have-the-same-form-for-every-sql-database) says what the application receives.

## Code inside a package usually throws, and commands return an error in a result

Inside a package, an error is thrown, because this ends the work at once and keeps the context. If each function returned its failures instead, each would have to pass on those of all functions that it calls. A function may still do so if its caller has to handle the failure.

These return an expected error in a result: the commands, the *runner*, which executes migrations, and [four functions of the control client](../errors.md#queries-throw-their-errors-and-migrate-and-dbupdate-return-theirs-in-a-result), `migrate`, `dbInit`, `dbUpdate` and `dbSign`. Not everything that is called from outside does so. A query throws, because its rows are read one after the other. `connect()` and `bringPrismaContractSpaceUpToDate` of the control client throw, too, and so do the functions that build a contract in TypeScript. The same error object can be thrown and returned, so nothing has to be converted.

Three rules keep an error whole on its way from the place where it is thrown to the outside:

- **Code catches only what it can handle.** It lets an error that it doesn't know pass, and doesn't wrap it so that it looks expected. Only the outermost function catches what is left. Nobody adds a code that only says "something has failed", because its reader could do nothing with it.
- **An error of a driver or a database passes through the lower layers.** It is wrapped only where Prisma ORM can say more to the user, and then stays there as the `cause`.
- **Only `ok` says whether an operation has succeeded.** There is no second word for it, such as a status `failed`, because each caller would have to learn that one, too. The field `outcome` of a check says something else: what the check has found ([ADR 245](../../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

## A code's namespace says what kind of work went wrong

The *namespace* is the part of a code before the dot. Prisma ORM itself has these:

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
| `MIGRATION` | Writing, planning and running migrations |

The kind of work decides, and neither the place in the code nor the database. If `db verify` finds that a database was signed with another contract, the code begins with `CONTRACT` and not with `CLI`, although a command has found it. If only PostgreSQL can have a certain problem while a query runs, the code begins with `RUNTIME`, and `meta` names the database. So a code can stay as it is when a check moves from the code for one database to the code that all share.

Prisma ORM's own list is closed: another namespace needs a change to [ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md). The codes of a namespace are declared by the code that is responsible for it, and TypeScript doesn't check whether a code is unique among all of them.

## An extension may use its own name as a namespace

An *[extension](../../glossary.md#extension)* may use its own name in capital letters as a namespace. The one for Supabase reports a token that isn't valid as `SUPABASE.JWT_INVALID`. If you write an extension of your own, this is a convention: Prisma ORM doesn't check whether the name is really yours, and whether your codes stay the same is up to you.

An extension may also use a code of Prisma ORM that exists, if its failure is of this kind. The one for pgvector reports a wrong argument as `ORM.ARGUMENT_INVALID`, like the ORM client itself. A new code in a namespace of the table may come only from Prisma ORM or from an extension that Prisma publishes. In any other extension, a new code gets the extension's own namespace.

`isStructuredError`, by which a program recognizes an error with a code, accepts only a certain form. The namespace consists of capital letters and digits, and begins with a letter. The same applies to the name after the dot, which can also have underscores. So a name with a hyphen can't be a namespace as it is.

## A new kind of failure usually gets a code of its own

A program recognizes a failure by its code, so a new kind that it should be able to tell from others needs one. The name begins with the thing concerned, such as `HASH_MISMATCH`, so that codes about the same thing are listed together.

Some codes cover several cases, which differ in a field of `meta`. Wrong arguments of a query, for example, can share `ORM.ARGUMENT_INVALID`, and the field `problem` says what is wrong. There is no general rule for when such a field is enough.

If your code is in Prisma ORM's own repository, change the [error reference](../../../reference/error-reference.md) together with it: add an entry for a new code, or the new case to the entry that exists.

A code that is Generally Available can be removed or renamed [only in a new major version](../errors.md#programs-compare-an-errors-code-and-never-its-text), because programs that compare it would stop working without any error from TypeScript. Each removal is recorded in `packages/9-public/removed-error-codes.json`, with its reason and the code that replaces it, if there is one. CI fails without this record, and the release notes name the change.

## A warning is for work that can be done all the same, and advises only what the user can do

A warning says that the work can be done, but that there is something the user should know. It gives advice only to somebody who can follow it. If it asks for something that its reader can't do, it comes back on every run, and teaches them to ignore warnings, also those that matter. A fact may be stated even if nobody can do anything about it:

- **A fact without advice.** For the index that Supabase has dropped from its own table, `db verify` gives such a warning. It states what is missing and advises nothing, because the user can't restore it ([Principles](../../principles.md#no-warning-may-give-advice-that-the-user-cant-follow)).
- **What was left out or couldn't be checked.** The user has to know this, or they take the result for complete. If a table is marked as `external`, because somebody else changes it, `migration plan` leaves changes to it out of the migration, and names the table in a warning.

A warning that tells its reader nothing new isn't needed:

- **The user has chosen it.** With `onDelete: Cascade`, the user has said in the code that the database also deletes the rows that depend on a deleted one. If a choice can surprise, it is better to make the user write it out like this than to warn of it on every run. A warning is right, though, if what somebody has written is almost certainly a mistake.
- **The feature tells it already,** by a type error, or by a refusal that names the remedy.

## Many warnings of the same kind are shown as one

While Prisma ORM builds a contract, it collects the warnings, and shows a large group of the same kind only once, with the names of all objects concerned. Otherwise, the user would get the same long text many times. Suppose that they take fifty partial indexes from an existing database over into their contract under their existing names, and have written the conditions by hand. Prisma ORM can compare such a condition only by its text, which PostgreSQL may give back in another form, so it warns. The code that notices this sees one index at a time.

If your code warns while a contract is built, it therefore doesn't print the warning. It hands it to Prisma ORM as an `AuthoringWarning`, with four things: a code, the full text for a single object (`message`), a short name for this object (`item`), and a sentence that is true of every object with this problem (`summary`). `warnings` is the collection that Prisma ORM passes to your code, if there is one:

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

- **Only warnings with the same code and the same common sentence are combined,** even if many small groups then make a long list. So the sentence decides about the grouping, and must not name the object.
- **Your code must also work if nobody collects its warnings.** It then shows the warning at once, as in the last line of the example, so that none is lost.
- **Everything special about your warning is in these four fields.** Don't change the code that collects the warnings for a new kind of them. It treats all kinds alike, because code written for one kind would lose the others.

A warning that belongs to a certain line of the source isn't collected. It is reported there, with the file and the line.
