---
type: Subject Page
title: "The fields of an error"
description: "Which fields an error of Prisma ORM has and when, the kinds of next steps, how errors and findings look in JSON, what the severity means, and how a program recognizes an error without its class. For example: in JSON, the list of next steps is there even if it is empty. What the fields are for is explained on \"Errors\"."
x-presents: [POS-55750]
x-belongs-to: /design/subjects/errors.md
---

# The fields of an error

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Errors](../errors.md). <!-- recall -->

An error of Prisma ORM with a code has up to nine fields, which say what happened and why, what you can do next, and which facts belong to it. They are the same whether a program has caught the error or reads it as JSON, apart from a few differences.[^POS-691736]

[^POS-691736]: **POS-691736.** An error must have the same fields whether a program has caught it or reads it in the JSON of a command. *Scope:* Every error with a code of Prisma ORM, with these differences in JSON: `summary` takes the place of `message` (POS-31691), `cause` is missing (POS-58640), `nextActions` and `severity` are always there (POS-55750, POS-33970), and `docsUrl` may be added (POS-85289). *Explained in:* [Errors](../errors.md#an-error-can-give-its-cause-and-the-next-steps)

Errors from a SQL database and errors that report a bug have [other fields](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code) and, as a rule, no code of Prisma ORM.[^POS-15217]

[^POS-15217]: **POS-15217.** An error for something that was to be expected must have a code, so that nobody takes it for a bug. *Scope:* Every error that Prisma ORM writes for a mistake or a failure that it has found itself. The errors of a SQL database, `SqlQueryError` and `SqlConnectionError`, are recognized by their kind and not by a code, and on MongoDB, a query can fail with an error of MongoDB's own library (POS-897967). `TypeError` and `RangeError` are allowed for what they mean in JavaScript. *Explained in:* [Errors](../errors.md#errors)

## Only `code` and `message` are always there

Inside a program, the other fields are there only if they have something to say.[^POS-28258] In JSON, there are [a few more that are always there](#in-json-summary-replaces-message-and-cause-is-left-out):

[^POS-28258]: **POS-28258.** An error must always have a code and a message, and other fields only if they have something to say. *Scope:* Every error with a code of Prisma ORM, inside a program. The other fields are `why`, `nextActions`, `where`, `meta`, `severity`, `cause` and `docsUrl`. In the JSON of a command, `nextActions` and `severity` are always there, too. *Explained in:* [Errors](../errors.md#an-error-can-give-its-cause-and-the-next-steps)

| Field | Contents |
| --- | --- |
| `code` | The namespace and the name, such as `MIGRATION.PATH_UNREACHABLE` |
| `message` | What happened[^POS-31691] |
| `why` | The cause |
| `nextActions` | What you can do next, as a list[^POS-89214] |
| `where` | The file, as `path`, and the `line`[^POS-516907] |
| `meta` | The facts that belong to the code.[^POS-63001] The [error reference](../../../reference/error-reference.md) lists them for each code |
| `severity` | `error`, `warn` or `info`[^POS-37257] |
| `cause` | The original error, if Prisma ORM has wrapped one[^POS-94182] |
| `docsUrl` | The address of the documentation on this code |

[^POS-28258]

[^POS-31691]: **POS-31691.** In JSON, the field `summary` must take the place of `message`. *Scope:* Every error and finding that a command prints with `--json`. *Explained in:* [Errors](../errors.md#an-error-can-give-its-cause-and-the-next-steps)
[^POS-89214]: **POS-89214.** Each next step of an error must be data, with its kind, and with a command or an address in a field of its own. *Scope:* Every error with a code and every finding, so that a program needn't take a sentence apart. *Explained in:* [Command line: With `--json`, a command prints one document with a published schema](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Command line: An error says why it happened and what to do next](../command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [Errors](../errors.md#an-error-can-give-its-cause-and-the-next-steps)
[^POS-516907]: **POS-516907.** The field `where` of an error must name a file that is concerned, as `path`, and the `line` if there is one. *Scope:* Every error and finding with a code of Prisma ORM that has this field, for example with the file of a ref. For a mistake in the contract source, it is the place of the mistake (POS-35112). *Explained in:* [Errors](../errors.md#an-error-can-give-its-cause-and-the-next-steps)
[^POS-63001]: **POS-63001.** An error must have a text for people, and its facts as data for programs. *Scope:* Every error with a code of Prisma ORM. *Explained in:* [Errors: Errors](../errors.md#errors), [Errors: An error can give its cause and the next steps](../errors.md#an-error-can-give-its-cause-and-the-next-steps)
[^POS-37257]: **POS-37257.** The severities and the kinds of next steps are closed sets, to which only a new major version may add a value. *Scope:* The severities `error`, `warn` and `info`, and the kinds `run-command`, `edit-file`, `open-url`, `user-choice` and `done`. So a program needs no branch for others.
[^POS-94182]: **POS-94182.** Only code that understands an error may put one of its own around it, and must keep the first in the field `cause`. *Scope:* Every error, above all a fault from outside, such as a file that can't be read. *Explained in:* [Errors](../errors.md#the-code-that-finds-a-mistake-writes-the-error)

A program tells errors apart by the code.[^POS-96068] For some codes, `meta` then says more exactly what happened. `ORM.ARGUMENT_INVALID`, for example, mostly has the field `problem`, with a value such as `undefined-filter-value`.[^POS-77094] The error reference lists the values with the code ([ADR 351](../../../architecture%20docs/adrs/ADR%20351%20-%20A%20filter%20value%20that%20is%20undefined%20is%20refused.md)).

[^POS-96068]: **POS-96068.** A program that has to tell two errors or two findings apart must compare their codes, and not the text or the exit code. *Scope:* Every script, pipeline, agent and application that handles errors of Prisma ORM. If several failures share a code, a field in `meta`, such as `problem`, may tell them apart. For an error that a SQL database reports for a query, the application compares `sqlState` and the name of the constraint. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#exit-code-2-means-failure-and-4-to-99-a-found-problem), [Errors: Errors](../errors.md#errors), [Errors: Programs compare an error's code, and never its text](../errors.md#programs-compare-an-errors-code-and-never-its-text)
[^POS-77094]: **POS-77094.** If an error has the code `ORM.ARGUMENT_INVALID`, the field `problem` in its `meta` says what is wrong with the argument. *Scope:* Most errors with this code. The error reference lists the values, such as `undefined-filter-value`. *Explained in:* [Errors](../errors.md#programs-compare-an-errors-code-and-never-its-text)

`where` names a file that is concerned, and the line if there is one.[^POS-516907] For a mistake in the *contract source*, the file with your models, this is the place of the mistake. If a Prisma schema has `@@index([contry])` for a field `country`, for example, `contract emit` names the file and the line.[^POS-35112] The place is only in the error and never in the contract, so the contract doesn't depend on the file in which a model is.[^POS-97115]

[^POS-35112]: **POS-35112.** An error of `contract emit` or of the editor must name the place in the source. *Scope:* Every mistake whose place is known: the line in the Prisma schema, or the call in TypeScript. *Explained in:* [Emitting the contract](../data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Prisma Schema Language](../data-contract/prisma-schema-language.md#the-editor-reports-the-same-mistakes-as-contract-emit)
[^POS-97115]: **POS-97115.** `contract.json` must not say in which language or where its source was written, so that no other part of Prisma ORM has to know it. *Scope:* Every contract. Neither a path nor a line number gets into it, and support for a further language can be added without a change to the other parts. *Explained in:* [Glossary](../../glossary.md#contract-ir), [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [Emitting the contract](../data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database)

If your program has caught the error, it also has a stack trace, which helps you to debug it. A command puts the cause and the next steps first, and shows details such as the trace only if you ask for them.[^POS-65649]

[^POS-65649]: **POS-65649.** A command must put the cause and the next steps of an error first, and show details such as the stack trace only if the user asks for them. *Scope:* Every command, for example with `--trace`. An `InvariantError`, which reports a bug, is shown with its stack trace.

## The `kind` of a next step says what you have to do

Each next step has a `kind`, which tells a program what has to be done and which other field to read, and a `label`, which says for a person what the step does:[^POS-40189][^POS-75205]

[^POS-40189]: **POS-40189.** Each next step must have a `label` that says for a person what the step does. *Scope:* Every error and finding.
[^POS-75205]: **POS-75205.** The `kind` of a next step must tell a program what the reader has to do, and which other field to read. *Scope:* Every next step: `run-command`, `edit-file`, `open-url`, `user-choice` or `done`. *Explained in:* [Command line: With `--json`, a command prints one document with a published schema](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Command line: An error says why it happened and what to do next](../command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [Errors](../errors.md#an-error-can-give-its-cause-and-the-next-steps)

| `kind` | What you do | Field |
| --- | --- | --- |
| `run-command` | Run a command, or several in the given order | `command` for one, `commands` for several[^POS-22592] |
| `edit-file` | Edit a file | none. The `label` says what to change[^POS-40189] |
| `open-url` | Open an address | `url`[^POS-28887] |
| `user-choice` | Decide, for example between two ways to go on | |
| `done` | Nothing more[^POS-75205] | |

[^POS-22592]: **POS-22592.** A next step of the kind `run-command` must have either `command`, or `commands` for several that are run in the given order. *Scope:* Every error and finding. A step never has both.
[^POS-28887]: **POS-28887.** The address that a next step asks to open must stand in `url`, and never in `command`. *Scope:* Every next step of the kind `open-url`, because a program would run whatever stands in `command`.

The address that a step asks you to open is in the field `url`, and never in `command`, because a program would run whatever is there.[^POS-28887] A step can also give a `reason`.[^POS-915167]

[^POS-915167]: **POS-915167.** A next step may also have a `reason`. *Scope:* Every next step of an error or a finding.

A command can be run as it is written, except for what is in angle brackets.[^POS-13414] This is what only you can supply:

[^POS-13414]: **POS-13414.** In a command that a next step gives, what only the user can supply must be left open in angle brackets, and the rest must be ready to run. *Scope:* Every error and finding. The address of a database is left open, too, because it can contain a password. *Explained in:* [Command line](../command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [Errors](../errors.md#an-error-can-give-its-cause-and-the-next-steps)

```json
{ "kind": "run-command", "label": "Create the ref", "command": "prisma migration ref set production <hash>" }
```

## In JSON, `summary` replaces `message`, and `cause` is left out

The JSON of an error is a part of the document that a command prints with `--json`[^POS-93741] ([Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema)). This differs from the error inside a program in these points:[^POS-691736]

[^POS-93741]: **POS-93741.** The fields around the result in the JSON document must be the same for all commands. *Scope:* Every command with `--json`: `formatVersion`, `ok`, `commandId`, `exitCode`, `result` or `error`, `diagnostics` and `nextActions`. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)

- **`cause` is missing.**[^POS-58640] The original error is meant for the program in which it came up, and for its log. `why` is there, if the error has one.
- **`summary` takes the place of `message`.**[^POS-31691]
- **`nextActions` is always there.** If there is nothing to suggest, the list is empty.[^POS-55750] So a program doesn't have to tell a missing field from an empty one.
- **`severity` is always there.** Inside a program, an error without one counts as `error`. A reader of JSON needn't know this rule.[^POS-33970]
- **`docsUrl` can be there although the error had none.** The command line then works it out from the code.[^POS-85289]

[^POS-58640]: **POS-58640.** In JSON, an error or a finding must not have the field `cause` with the original error. *Scope:* Every error, finding and warning that a command prints with `--json`. The original error is meant for the program in which it came up, and for its log. The `meta` of a code may have an entry named `cause` if the error reference lists it.
[^POS-55750]: **POS-55750.** In JSON, `nextActions` must always be there, and be an empty list if there is nothing to suggest. *Scope:* The document of every command, and every error and finding in it. Inside a program, an error may have no `nextActions`. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)
[^POS-33970]: **POS-33970.** In JSON, `severity` must always be there. *Scope:* Every error and finding that a command prints with `--json`.
[^POS-85289]: **POS-85289.** In JSON, `docsUrl` may be there although the error had none, because the command line works it out from the code. *Scope:* Every error and finding that a command prints with `--json`.

A *finding*, something that a command was asked to look for, has the same form.[^POS-36863] This is one of `migration check`, for a ref that names an unknown contract, without some of its fields and steps:

[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Scope:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Explained in:* [Glossary](../../glossary.md#finding), [Command line](../command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [Writing an error or a warning](writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)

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

Findings and errors have one form because the information is the same, so a program needn't learn two forms:[^POS-36863] a missing file is the same fact, whether a command had to stop for it or was asked to check for it. A finding has no stack trace, because it was never thrown ([ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

## `severity` is `error`, `warn` or `info`

`severity` rates what was found, and doesn't say whether the command could do its work, which `ok` does. A column that `db verify` misses has the severity `error`, while `ok` is `true`.[^POS-27581] `warn` is for something that you should know, but that doesn't make the exit code differ from `0` by itself.[^POS-31744] `info` is for something that is no problem.[^POS-69269] If you cancel `orm init` at a question, for example, nothing went wrong, and a report in red would be out of place. An error inside a program that names no severity has the severity `error`.[^POS-40027]

[^POS-27581]: **POS-27581.** In the JSON of a command, `severity` must rate what was found, and `ok` say whether the command could do its work. *Scope:* Every finding and error. So a finding can have the severity `error` while `ok` is `true`. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)
[^POS-31744]: **POS-31744.** The severity `warn` must stand for something that the user should know, but that doesn't by itself make the exit code differ from `0`. *Scope:* Every finding and warning of a command.
[^POS-69269]: **POS-69269.** The severity `info` must stand for something that is no problem. *Scope:* Every error, finding and note, for example if a user cancels `orm init` at a question.
[^POS-40027]: **POS-40027.** An error that names no severity must count as one with the severity `error`. *Scope:* Every error with a code of Prisma ORM inside a program. In JSON, the severity is always stated.

The three severities and the five kinds of next steps are closed sets: a new value can come only with a new major version.[^POS-37257] So a program needs no branch for others ([ADR 341](../../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

## `isStructuredError` recognizes an error by its fields, not its class

`isStructuredError` checks only whether there is a message, and a code of the right form. This is enough in three places where the class of an error doesn't help:[^POS-42660]

[^POS-42660]: **POS-42660.** A program must be able to recognize an error with a code of Prisma ORM by its code and message, without its class. *Scope:* `isStructuredError`, for example between the code for commands and the code for queries, in a project with two copies of a package, or after an error was sent over a network with its `message`. It checks only that there is a message and a code of the right form, so it also accepts an object like this that somebody else has built. It doesn't recognize the JSON of a command, which has a `summary` and no `message`: there, a program reads `code` directly. *Explained in:* [Errors: An error that Prisma ORM finds itself has a code](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: Programs compare an error's code, and never its text](../errors.md#programs-compare-an-errors-code-and-never-its-text)

- between the *control plane* and the *execution plane*, the commands and the client, because the two run separately,
- after it was sent over a network, because JSON has no classes,
- in a project that contains two copies of a package. An error from one copy isn't an instance of the class in the other.

The function doesn't check the other fields, because its task is to recognize an error, and not to validate it.[^POS-17601] The price is that it also accepts an object that somebody else has built, if this has a message and such a code ([ADR 239](../../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)).

[^POS-17601]: **POS-17601.** `isStructuredError` must check only the message and the form of the code, and not the other fields. *Scope:* Every value that is passed to it. Its task is to recognize an error, and not to validate it.

Your program imports it from the package for its database, for example from `@prisma/orm-postgres/runtime`.[^POS-65033] It isn't made for the JSON of a command, which has a `summary` and no `message`. There, a program reads `code` directly.[^POS-46054]

[^POS-65033]: **POS-65033.** The package for each database must export `isStructuredError`. *Scope:* Every facade, for example `@prisma/orm-postgres/runtime`.
[^POS-46054]: **POS-46054.** A program that reads the JSON of a command has to read `code` directly, and not use `isStructuredError`. *Scope:* Every error and finding in this JSON, because it has a `summary` and no `message`.
