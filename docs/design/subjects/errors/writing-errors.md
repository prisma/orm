---
type: Subject Page
title: "Writing an error or a warning"
description: "The rules for code that reports something, for contributors and authors of extensions: which namespace and code an error gets, how it is thrown and returned, when it is an InvariantError, and how warnings of a build are collected. For example: no database has a namespace of its own. What an error tells its reader is explained on \"Errors\"."
x-presents: [POS-47757]
x-belongs-to: /design/subjects/errors.md
---

# Writing an error or a warning

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Errors](../errors.md). <!-- recall -->

This page is for whoever writes code of Prisma ORM or of an extension that has to report something. Such code writes the whole error in the place where it finds the mistake:[^POS-70472]

[^POS-70472]: **POS-70472.** An error must be written in the place where the mistake is found, with its code, its cause and usually the next steps. *Applies to:* Every error with a code of Prisma ORM. If a migration fails while it runs, the command adds the next steps, because only it knows what the user has typed. *Why:* [Errors](../errors.md#an-error-is-created-where-the-mistake-is-found-and-isnt-replaced-on-the-way)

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

`{bin}` stands for the program that the user has started. The code that writes an error doesn't know its name, so the command line puts it in before anybody sees the error.[^POS-45951]

[^POS-45951]: **POS-45951.** The code that writes an error must not name the program in a command that it suggests: the name must be filled in when the error is shown. *Applies to:* Every error and finding of the commands. The code writes `{bin}` in this place, and no reader ever sees it. *Why:* [Writing a command](../command-line/writing-a-command.md#a-program-such-as-prisma-includes-all-commands-of-prisma-orm)

What an error may advise is explained on [Errors](../errors.md#no-error-advises-resetting-a-database-or-changing-its-policies), and also [what `meta` must not contain](../errors.md#meta-is-safe-to-log-but-cause-and-detail-arent-always).

## A code's namespace says what kind of work went wrong

The part of a code before the dot is its namespace. Prisma ORM itself has these:[^POS-18001]

[^POS-18001]: **POS-18001.** Prisma ORM's own codes may use only the namespaces `CONFIG`, `CLI`, `CONTRACT`, `PSL`, `PLAN`, `RUNTIME`, `ORM`, `DRIVER` and `MIGRATION`. *Applies to:* Every code of Prisma ORM itself. `CONFIG` is for loading and checking the config and for something required that it lacks, `CLI` for how a command was called and for setting up a project, `CONTRACT` for writing, emitting and validating a contract and for whether a database satisfies it, `PSL` for the text of a Prisma schema, `PLAN` for planning a query, `RUNTIME` for running one, `ORM` for writing one with the ORM client or the query builder, `DRIVER` for the exchange with the database, and `MIGRATION` for writing, planning and running migrations. An extension can also have a namespace with its own name.

| Namespace | What the error is about |
| --- | --- |
| `CONFIG` | Loading and checking the config, or something required that it lacks |
| `CLI` | How a command was called, and setting up a project |
| `CONTRACT` | Writing, emitting and validating a contract, and whether a database satisfies it |
| `PSL` | The text of a Prisma schema |
| `PLAN` | Planning a query |
| `RUNTIME` | Running a query: codecs, transactions, prepared statements, reading rows, middleware |
| `ORM` | Writing a query with the ORM client or the query builder |
| `DRIVER` | The exchange with the database: connections, and what the database or its library reports |
| `MIGRATION` | Writing, planning and running migrations |

If `db verify` finds that a database was signed for another contract, the code begins with `CONTRACT` and not with `CLI`, although a command has found it.[^POS-47757] If only PostgreSQL can have a certain problem while a query runs, the code begins with `RUNTIME`, and `meta` names the database.[^POS-33007] So a code can stay as it is when a check moves from the code for one database to the code that all share.[^POS-21295]

[^POS-47757]: **POS-47757.** The namespace of a code must say in which kind of work something went wrong, and not which database is in use or which package found the mistake. *Applies to:* Every error and finding. Only an extension can have a namespace with its own name. If only one database can have a problem while a query runs, a field in `meta` names it. *Why:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)
[^POS-33007]: **POS-33007.** No database may have a namespace of its own: a problem that only one can have gets the namespace of the work that went wrong. *Applies to:* Every code for one database, its adapter or its driver, for example `RUNTIME` for a query, with the database named in `meta`, `DRIVER` for the exchange with the database, `CONTRACT` for a mistake in the contract, and `MIGRATION` for writing, planning or running a migration.
[^POS-21295]: **POS-21295.** A code must stay the same if the check for it moves from one package to another. *Applies to:* Every code of Prisma ORM, for example if a check moves from the code for one database to the code that all share. *Why:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)

The list is closed: a new namespace needs a change to[^POS-17336] [ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md). The codes of a namespace are declared by the code that is responsible for it.[^POS-72358] There is no central list in the code, because a package at the bottom would have to name the codes of all packages above it. The price is that TypeScript doesn't check whether a code is unique among all of them.

[^POS-17336]: **POS-17336.** A new namespace of Prisma ORM itself needs a change to ADR 239. *Applies to:* The namespaces of the table on this page, and not those of extensions.
[^POS-72358]: **POS-72358.** The codes of a namespace must be declared by the code that is responsible for it, and not in a central list. *Applies to:* Every namespace of Prisma ORM. The error reference, which is documentation, lists all codes.

## An extension can use its own name as a namespace

An *[extension](../../glossary.md#extension)* is a package that adds something to Prisma ORM. The extension for Supabase reports a token that isn't valid as `SUPABASE.JWT_INVALID`.[^POS-66437] An extension can also report a failure under a namespace from the table, if it is of that kind.[^POS-80682] The one for pgvector, for example, reports a wrong argument in a query as `ORM.ARGUMENT_INVALID`, like the ORM client itself.

[^POS-66437]: **POS-66437.** An extension may use its own name in capital letters as a namespace. *Applies to:* Every extension. For one from somebody else, this is a convention, and Prisma ORM doesn't check whether the name is really the extension's.
[^POS-80682]: **POS-80682.** An extension may report a failure under a namespace of Prisma ORM if it is of that kind. *Applies to:* Every extension. The one for pgvector, for example, reports a wrong argument as `ORM.ARGUMENT_INVALID`. Only Prisma's own extensions may define new codes there.

An extension from somebody else takes its own name in capital letters, too.[^POS-66437] This is a convention, and Prisma ORM doesn't check whether the name is really the extension's. The form does matter: `isStructuredError` recognizes a code only if the namespace consists of capital letters and digits, and begins with a letter. The same applies to the name after the dot, which can also have underscores.[^POS-68338] The namespaces in the table are reserved for Prisma ORM, so other extensions define no codes of their own there.[^POS-29169] We can promise nothing about the codes of other people's extensions, so whether they stay the same is up to their authors.[^POS-39496]

[^POS-68338]: **POS-68338.** A code must consist of a namespace, a dot and a name: the namespace of capital letters and digits, the name of capital letters, digits and underscores, and each must begin with a letter. *Applies to:* Every code, also of an extension from somebody else, because `isStructuredError` recognizes no other.
[^POS-29169]: **POS-29169.** An extension from somebody else must not define codes of its own in the namespaces of Prisma ORM. *Applies to:* The namespaces `CONFIG`, `CLI`, `CONTRACT`, `PSL`, `PLAN`, `RUNTIME`, `ORM`, `DRIVER` and `MIGRATION`.
[^POS-39496]: **POS-39496.** Prisma ORM promises nothing about the codes of other people's extensions. *Applies to:* Every extension that somebody else publishes. Whether its codes stay the same is up to its author.

An application handles all these errors in the same way, because `isStructuredError` recognizes them.

## Each new kind of failure gets a code of its own

Whoever adds a kind of failure that a program should be able to tell from others also adds a code.[^POS-14072] Its name begins with the thing concerned, such as `HASH_MISMATCH`, so that codes about the same thing stand together.[^POS-22048] The [error reference](../../../reference/error-reference.md) gets an entry in the same change.[^POS-38272] If a second place in the code uses an existing code, its entry is extended with that place and its data, such as a new value of `problem`.[^POS-74360]

[^POS-14072]: **POS-14072.** A new kind of failure that a program should be able to tell from others must get a code of its own. *Applies to:* Every such failure of Prisma ORM. Wrong arguments of a query can share `ORM.ARGUMENT_INVALID` and differ in the field `problem`.
[^POS-22048]: **POS-22048.** The name of a code should begin with the thing concerned, such as `HASH_MISMATCH`. *Applies to:* The part of a code after its namespace.
[^POS-38272]: **POS-38272.** A new code must get an entry in the error reference in the same change. *Applies to:* Every code of Prisma ORM and of its own extensions.
[^POS-74360]: **POS-74360.** If a second place in the code uses an existing code, the entry of the code in the error reference must be extended with that place and its data. *Applies to:* Every code of Prisma ORM and of its own extensions.

A type that lists codes for users is *open*: it has a member for codes that a later release adds, so a new one breaks nobody's build.[^POS-18459] So the author of a program has to write a branch for unknown codes[^POS-61229] ([ADR 341](../../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

[^POS-18459]: **POS-18459.** A type that lists error codes for users must be open: it must have a member for codes that a later release adds. *Applies to:* Every published type of this kind, so that a new code breaks nobody's build.
[^POS-61229]: **POS-61229.** A program that handles errors has to accept fields that it doesn't know, and needs a branch for unknown codes. *Applies to:* Every program, because any release can add both. *Why:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)

If a code is removed or renamed, programs that compare it stop working without any error from TypeScript. So this needs a record with the reason and the code that replaces it, if there is one, and CI fails without it.[^POS-90404] The release notes name the change.[^POS-68520] For what is Generally Available, this is possible [only in a new major version](../errors.md#programs-compare-an-errors-code-and-never-its-text).[^POS-36023]

[^POS-90404]: **POS-90404.** If a code that the last release used is removed or renamed, there must be a record with the reason and the code that replaces it, and CI must fail without it. *Applies to:* Every published code of Prisma ORM. If no code replaces it, the record says so. The record doesn't make the change allowed: what is Generally Available may lose or rename a code only in a new major version.
[^POS-68520]: **POS-68520.** The release notes must name every code that was removed or renamed. *Applies to:* Every published code of Prisma ORM.
[^POS-36023]: **POS-36023.** Within a major version, a release must not remove or rename an error code, a field of an error, or data in `meta` that the error reference lists for a code, or change the type of a field. *Applies to:* What is Generally Available, except for the codes of other people's extensions. *Why:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)

## Functions inside a package usually throw their errors, and commands return them in a result

If every function returned a result, each would have to pass on the failures of all functions that it calls. So returning one is a rule for the functions that are called from outside:[^POS-50855] the commands, the runner that executes migrations, and the functions `migrate`, `dbInit`, `dbUpdate` and `dbSign` of the control client. Inside a package, code may throw an error, which ends the work at once and keeps its context.[^POS-89666] It can also return a result if its caller has to handle the failure, as the code that reads the source of a contract does. The same error object can be thrown and returned, so nothing has to be converted.[^POS-44026] A query is called from outside, too, but throws, because its rows are read one after the other, and an error has to be able to end this.

[^POS-50855]: **POS-50855.** The commands, the runner that executes migrations, and four functions of the control client must return their expected errors in a result. *Applies to:* The four functions are `migrate`, `dbInit`, `dbUpdate` and `dbSign`. Some others return a result too, such as `emit` of the control client. These throw: a query, because its rows are read one after the other, `connect()` and `bringPrismaContractSpaceUpToDate` of the control client, and the functions that build a contract in TypeScript.
[^POS-89666]: **POS-89666.** Inside a package, code may throw an error with a code, or return it in a result if its caller has to handle the failure. *Applies to:* All code that isn't called from outside.
[^POS-44026]: **POS-44026.** The same error object must be usable both to be thrown and as the failure of a result. *Applies to:* Every error with a code of Prisma ORM, so that nothing has to be converted.

- **Code catches only errors that it can handle.**[^POS-39947] It lets one that it doesn't know pass, and doesn't wrap it so that it looks expected. Only the outermost function catches what is left, to report it. It reports this as a bug: there is no code that stands for "something has failed", because nobody could act on it.[^POS-73947]
- **Errors of a driver or a database pass through the lower layers.**[^POS-25183] They are wrapped where Prisma ORM can say more to the user, and the original is kept as the cause.
- **Only `ok` says whether an operation has succeeded.**[^POS-19898] Otherwise each caller would have to learn a second word for the same thing, such as `outcome: 'failed'` for a deploy. A command whose job is a check has a field `outcome`, but it means something else: what the check has found, for example `schema-drift`, while `ok` is `true` ([ADR 245](../../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

[^POS-39947]: **POS-39947.** Code must catch only errors that it can handle, and let one that it doesn't know pass without wrapping it. *Applies to:* Every part of Prisma ORM, with these exceptions. The outermost function catches what is left, to report it. What a logger throws is discarded, and so is whatever goes wrong with a telemetry report. What a middleware throws in `activityFinalized`, or in `activityEnded` after the activity has failed or its transaction was rolled back because its function has thrown, is only logged. An error without a code that a codec throws is wrapped with a code and kept in `cause`, unless it is an `InvariantError`. One that has a code already may pass as it is.
[^POS-73947]: **POS-73947.** There must be no catch-all code: an error that reaches the outermost function without a code must be reported as a bug. *Applies to:* Every command and every operation of the control client. A command then exits with `1`. Every code stands for a failure that somebody has named.
[^POS-25183]: **POS-25183.** An error of a driver or a database must pass through the lower layers, and be wrapped only where Prisma ORM can say more to the user. *Applies to:* Every such error. The original is kept as the cause. Bringing the error of a SQL database into the common form, `SqlQueryError` or `SqlConnectionError`, is no such wrapping, and is required.
[^POS-19898]: **POS-19898.** Only `ok` may say whether an operation has succeeded, and no second word, such as `outcome: 'failed'`. *Applies to:* Every operation that returns a result, and every command. The field `outcome` of a command whose job is a check says what the check has found, also if this is `failed`, as for `migration check`, while `ok` is `true`. In `db sign`, it says how each contract space has ended.

## Code that reaches an impossible state throws an `InvariantError`

What decides is whether the caller can go on, or can correct something. If so, it is an error with a code. If the state should be impossible, it is a bug,[^POS-15686] for example a value of a kind that no branch handles, although the types allow no other. `assertNever` is made for this case: it throws an `InvariantError` when the code runs, and before that, TypeScript reports a kind that was forgotten.[^POS-24761]

[^POS-15686]: **POS-15686.** If the caller can go on or can correct something, code must report an error with a code, and if the state should be impossible, an `InvariantError`. *Applies to:* All code of Prisma ORM. A failure that a SQL database reports for a query reaches the application as a `SqlQueryError` or a `SqlConnectionError`.
[^POS-24761]: **POS-24761.** Code that treats each value of a closed set in its own way should end with `assertNever`. *Applies to:* All code of Prisma ORM. TypeScript then reports a value that was forgotten, and at run time, an `InvariantError` is thrown. For an open set, to which a release may add values, the code needs a real default branch instead, which reports an ordinary error if a user can reach it.

A plain `throw new Error('…')` is not allowed.[^POS-48369] It has no code, so a program can't recognize it, and it doesn't say either that it is a bug. JavaScript's own `TypeError` and `RangeError` are allowed for what they mean in the language.

[^POS-48369]: **POS-48369.** Code of Prisma ORM must not throw a plain `new Error('…')`. *Applies to:* All code except tests. `TypeError` and `RangeError` are allowed for what they mean in JavaScript.

## Warnings of the same kind are collected and shown together

Suppose that a database already has fifty indexes with a condition in SQL, and that the team takes them over into its contract under their existing names. Prisma ORM can then compare a condition only by its text. This isn't reliable if somebody has written the text by hand, so it warns. The code that notices this handles one index at a time. If it printed the warning itself, the team would get fifty long texts.

So it hands over a finished warning, with a code, the full text, a short name for the object, and a sentence that can stand for many objects.[^POS-47623] The layer that builds the contract collects the warnings, and shows them at the end:[^POS-86497]

[^POS-47623]: **POS-47623.** Code that notices something during the building of a contract must hand over a finished warning, and not print it. *Applies to:* Every warning while a contract is built: with a code, the full text, a short name for the object, and a sentence that can stand for many objects. If nobody collects the warnings, the code gives its warning at once. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line.
[^POS-86497]: **POS-86497.** The layer that builds a contract must collect the warnings and show them once, at the end. *Applies to:* Every contract that is built. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line.

- **A few warnings of the same kind are shown in full.** More of them become one, with their number, the common sentence and the names.[^POS-48949]
- **The common sentence has to be true of each object in the group.** So warnings with the same code but different sentences aren't combined.[^POS-57886] The price is that many small groups can still make a long list. This is better than a sentence that is wrong about one of its objects.
- **What carries the warnings knows nothing about their kinds.**[^POS-64655] If it had been written for one kind, it would lose the others, and nobody would notice. And code that is shared by all databases must not know the terms of a single one.
- **Code that warns must also work if nobody collects.** It then gives its warning at once.[^POS-98873]

[^POS-48949]: **POS-48949.** If many objects of one contract have the same warning, it must be given once, with a list of their names. *Applies to:* Warnings while a contract is built. A few of the same kind are shown in full. A warning that comes from reading the source, such as one about an outdated name of a type, is reported for each place, with the file and the line. *Why:* [Errors](../errors.md#prisma-orm-warns-about-a-problem-that-neednt-stop-the-work)
[^POS-57886]: **POS-57886.** Warnings may be combined only if they have the same code and the same common sentence, which must be true of each object in the group. *Applies to:* Warnings while a contract is built, even if many small groups then make a long list. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line.
[^POS-64655]: **POS-64655.** What carries the warnings must know nothing about their kinds. *Applies to:* Warnings while a contract is built, because it would lose the others if it had been written for one kind.
[^POS-98873]: **POS-98873.** Code that warns must also work if nobody collects its warnings, and then give its warning at once. *Applies to:* Warnings while a contract is built.

This is for advice, if the contract can be built all the same. If it can't, the code reports an error, which stops the build.[^POS-47506] An error in the source of the contract also names the place.[^POS-35112] Some warnings do this, too, such as the one about an outdated name of a type: they come from reading the source, and `contract emit` reports them with the file and the line.

[^POS-47506]: **POS-47506.** If a contract can't be built, the code must report an error, and not a warning. *Applies to:* Every contract that is built. A warning is for advice, if the contract can be built all the same.
[^POS-35112]: **POS-35112.** An error of `contract emit` or of the editor must name the place in the source. *Applies to:* Every mistake whose place is known: the line in the Prisma schema, or the call in TypeScript. *Why:* [Data contract](../data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [From a source to the files](../data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Prisma Schema Language](../data-contract/prisma-schema-language.md#the-editor-reports-the-same-mistakes-as-contract-emit), [Errors](../errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)
