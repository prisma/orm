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

What an error may advise is explained on [Errors](../errors.md#no-error-advises-resetting-a-database-or-changing-its-policies), and also [what `meta` must not contain](../errors.md#meta-is-safe-to-log-but-cause-and-detail-arent-always).

## A code's namespace says what kind of work went wrong

The part of a code before the dot is its namespace. Prisma ORM itself has these:[^POS-18001]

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

The list is closed: a new namespace needs a change to[^POS-17336] [ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md). The codes of a namespace are declared by the code that is responsible for it.[^POS-72358] There is no central list in the code, because a package at the bottom would have to name the codes of all packages above it. The price is that TypeScript doesn't check whether a code is unique among all of them.

## An extension can use its own name as a namespace

An *[extension](../../glossary.md#extension)* is a package that adds something to Prisma ORM. The extension for Supabase reports a token that isn't valid as `SUPABASE.JWT_INVALID`.[^POS-66437] An extension can also report a failure under a namespace from the table, if it is of that kind.[^POS-80682] The one for pgvector, for example, reports a wrong argument in a query as `ORM.ARGUMENT_INVALID`, like the ORM client itself.

An extension from somebody else takes its own name in capital letters, too.[^POS-66437] This is a convention, and Prisma ORM doesn't check whether the name is really the extension's. The form does matter: `isStructuredError` recognizes a code only if the namespace consists of capital letters and digits, and begins with a letter. The same applies to the name after the dot, which can also have underscores.[^POS-68338] The namespaces in the table are reserved for Prisma ORM, so other extensions define no codes of their own there.[^POS-29169] We can promise nothing about the codes of other people's extensions, so whether they stay the same is up to their authors.[^POS-39496]

An application handles all these errors in the same way, because `isStructuredError` recognizes them.

## Each new kind of failure gets a code of its own

Whoever adds a kind of failure that a program should be able to tell from others also adds a code.[^POS-14072] Its name begins with the thing concerned, such as `HASH_MISMATCH`, so that codes about the same thing stand together.[^POS-22048] The [error reference](../../../reference/error-reference.md) gets an entry in the same change.[^POS-38272] If a second place in the code uses an existing code, its entry is extended with that place and its data, such as a new value of `problem`.[^POS-74360]

A type that lists codes for users is *open*: it has a member for codes that a later release adds, so a new one breaks nobody's build.[^POS-18459] So the author of a program has to write a branch for unknown codes[^POS-61229] ([ADR 341](../../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

If a code is removed or renamed, programs that compare it stop working without any error from TypeScript. So this needs a record with the reason and the code that replaces it, if there is one, and CI fails without it.[^POS-90404] The release notes name the change.[^POS-68520] For what is Generally Available, this is possible [only in a new major version](../errors.md#programs-compare-an-errors-code-and-never-its-text).[^POS-36023]

## Functions inside a package usually throw their errors, and commands return them in a result

If every function returned a result, each would have to pass on the failures of all functions that it calls. So returning one is a rule for the functions that are called from outside:[^POS-50855] the commands, the runner that executes migrations, and functions of the control client such as `migrate`, `dbInit`, `dbUpdate` and `dbSign`. Inside a package, code may throw an error, which ends the work at once and keeps its context.[^POS-89666] It can also return a result if its caller has to handle the failure, as the code that reads the source of a contract does. The same error object can be thrown and returned, so nothing has to be converted.[^POS-44026] A query is called from outside, too, but throws, because its rows are read one after the other, and an error has to be able to end this.

- **Code catches only errors that it can handle.**[^POS-39947] It lets one that it doesn't know pass, and doesn't wrap it so that it looks expected. Only the outermost function catches what is left, to report it.
- **Errors of a driver or a database pass through the lower layers.**[^POS-25183] They are wrapped where Prisma ORM can say more to the user, and the original is kept as the cause.
- **Only `ok` says whether an operation has succeeded.**[^POS-19898] Otherwise each caller would have to learn a second word for the same thing, such as `outcome: 'failed'` for a deploy. A command whose job is a check has a field `outcome`, but it means something else: what the check has found, for example `schema-drift`, while `ok` is `true` ([ADR 245](../../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

## Code that reaches an impossible state throws an `InvariantError`

What decides is whether the caller can go on, or can correct something. If so, it is an error with a code. If the state should be impossible, it is a bug,[^POS-15686] for example a value of a kind that no branch handles, although the types allow no other. `assertNever` is made for this case: it throws an `InvariantError` when the code runs, and before that, TypeScript reports a kind that was forgotten.[^POS-24761]

A plain `throw new Error('…')` is not allowed.[^POS-48369] It has no code, so a program can't recognize it, and it doesn't say either that it is a bug. JavaScript's own `TypeError` and `RangeError` are allowed for what they mean in the language.

## Warnings of the same kind are collected and shown together

Suppose that a database already has fifty indexes with a condition in SQL, and that the team takes them over into its contract under their existing names. Prisma ORM can then compare a condition only by its text. This isn't reliable if somebody has written the text by hand, so it warns. The code that notices this handles one index at a time. If it printed the warning itself, the team would get fifty long texts.

So it hands over a finished warning, with a code, the full text, a short name for the object, and a sentence that can stand for many objects.[^POS-47623] The layer that builds the contract collects the warnings, and shows them at the end:[^POS-86497]

- **A few warnings of the same kind are shown in full.** More of them become one, with their number, the common sentence and the names.[^POS-48949]
- **The common sentence has to be true of each object in the group.** So warnings with the same code but different sentences aren't combined.[^POS-57886] The price is that many small groups can still make a long list. This is better than a sentence that is wrong about one of its objects.
- **What carries the warnings knows nothing about their kinds.**[^POS-64655] If it had been written for one kind, it would lose the others, and nobody would notice. And code that is shared by all databases must not know the terms of a single one.
- **Code that warns must also work if nobody collects.** It then gives its warning at once.[^POS-98873]

This is for advice, if the contract can be built all the same. If it can't, the code reports an error, which stops the build.[^POS-47506] An error in the source of the contract also names the place.[^POS-35112] Some warnings do this, too, such as the one about an outdated name of a type: they come from reading the source, and `contract emit` reports them with the file and the line.
