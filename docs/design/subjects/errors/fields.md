---
type: Subject Page
title: "The fields of an error"
description: "Which fields an error of Prisma ORM has and when, the kinds of next steps, how errors and findings look in JSON, what the severity means, and how a program recognizes an error without its class. For example: in JSON, the list of next steps is there even if it is empty. What the fields are for is explained on \"Errors\"."
x-presents: [POS-55750]
x-belongs-to: /design/subjects/errors.md
---

# The fields of an error

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Errors](../errors.md). <!-- recall -->

This page is for whoever writes a program that handles errors of Prisma ORM. It describes the errors with a code. The two [other kinds](../errors.md#prisma-orm-has-errors-with-a-code-errors-from-a-sql-database-and-errors-that-report-a-bug), errors from a SQL database and errors that report a bug, have other fields.

## Only `code` and `message` are always there

| Field | Contents |
| --- | --- |
| `code` | The namespace and the name, such as `MIGRATION.PATH_UNREACHABLE` |
| `message` | What happened |
| `why` | The cause |
| `nextActions` | What the reader can do next, as a list |
| `where` | The file, as `path`, and the `line` |
| `meta` | The facts that belong to the code. The [error reference](../../../reference/error-reference.md) lists them for each code |
| `severity` | `error`, `warn` or `info` |
| `cause` | The original error, if Prisma ORM has wrapped one |
| `docsUrl` | The address of the documentation on this code |

[^POS-28258]

A program tells errors apart by the code.[^POS-96068] For some codes, `meta` then says more exactly what happened. `ORM.ARGUMENT_INVALID`, for example, mostly has the field `problem`, with a value such as `undefined-filter-value`.[^POS-77094] The error reference lists the values with the code ([ADR 351](../../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)).

Inside a program, an error also has a stack trace, which helps to debug it. A command puts the cause and the next steps first, and shows details such as the trace only if the user asks for them.[^POS-65649]

## The `kind` of a next step says what the reader has to do

`label` is there in each step, and says for a person what the step does.[^POS-40189] `kind` tells a program which other field to read:[^POS-75205]

| `kind` | What the reader does | Field |
| --- | --- | --- |
| `run-command` | Run a command, or several in the given order | `command` for one, `commands` for several[^POS-22592] |
| `edit-file` | Edit a file | |
| `open-url` | Open an address | `url` |
| `user-choice` | Decide, for example between two ways to go on | |
| `done` | Nothing more | |

An address has a field of its own because a program would run whatever stands in `command`.[^POS-28887] A step can also give a `reason`.

A command can be run as it is written, except for what stands in angle brackets.[^POS-13414] This is what only the user can supply:

```json
{ "kind": "run-command", "label": "Create the ref", "command": "prisma migration ref set production <hash>" }
```

## In JSON, `summary` replaces `message`, and `cause` is left out

A command prints its error as data if it is called with `--json` ([Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema)). This differs from the error inside a program in these points:

- **`cause` is missing.**[^POS-58640] The original error is meant for the program in which it came up, and for its log. `why` is there, if the error has one.
- **`summary` takes the place of `message`.**[^POS-31691]
- **`nextActions` is always there.** If there is nothing to suggest, the list is empty.[^POS-55750] So a program doesn't have to tell a missing field from an empty one.
- **`severity` is always there,** because data has no default.[^POS-33970]
- **`docsUrl` can be there although the error had none.** The command line then works it out from the code.[^POS-85289]

A *finding*, something that a command was asked to look for, has the same form.[^POS-36863] This is one of `migration check`, for a ref that names an unknown contract, without some of its fields and steps:

```json
{
  "code": "MIGRATION.CHECK_DANGLING_REF",
  "severity": "error",
  "summary": "Ref \"staging\" points at a hash no migration produces",
  "where": { "path": "migrations/app/refs/staging.json" },
  "nextActions": [
    { "kind": "run-command", "label": "Repoint the ref", "command": "prisma migration ref set staging <valid-hash>" }
  ]
}
```

A finding is only data and was never thrown, so it has no stack trace. With a second form, a program would have to learn both, although the information is the same: a missing file is the same fact, whether a command had to stop for it or was asked to check for it ([ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

## `severity` is `error`, `warn` or `info`

An error inside a program that names no severity has the severity `error`.[^POS-40027] In the JSON of a command, `severity` rates what was found, and `ok` says whether the command could do its work.[^POS-27581] So a column that `db verify` misses has the severity `error`, while `ok` is `true`. `warn` is for something that the user should know, but that doesn't make the exit code differ from `0` by itself.[^POS-31744] `info` is for something that is no problem.[^POS-69269] If a user cancels `orm init` at a question, for example, nothing went wrong. They changed their mind, and a report in red would be wrong.

The three severities and the five kinds of next steps are closed sets: a new value can come only with a new major version.[^POS-37257] So a program needs no branch for others ([ADR 341](../../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

## `isStructuredError` recognizes an error without its class

An error of Prisma ORM with a code must be recognized in three places where its class doesn't help:[^POS-42660]

- between the *control plane* and the *execution plane*, the code of Prisma ORM for commands and the code for queries, because the two don't share a runtime,
- after it was sent over a network, because JSON has no classes,
- in a project that contains two copies of a package. An error from one copy isn't an instance of the class in the other.

So `isStructuredError` checks only whether there is a message, and a code of the right form. It doesn't check the other fields, because its task is to recognize an error, and not to validate it.[^POS-17601] The price is that it also accepts an object that somebody else has built, if this has a message and such a code ([ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

The function is exported by the package for the database, for example by `@prisma/orm-postgres/runtime`.[^POS-65033] It isn't made for the JSON of a command, which has a `summary` and no `message`. There, a program reads `code` directly.[^POS-46054]
