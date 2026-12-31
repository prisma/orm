---
type: Subject Page
title: "What a script can rely on"
description: "The commands of Prisma ORM as an interface for scripts, pipelines and agents: which data each output receives, the form of the JSON and what a result never contains, exit codes, what stays the same between releases, and the commands in a pipeline. For example: a finding isn't an error, so `ok` is `true` when `db verify` finds a difference. The codes of errors belong to \"Errors\"."
x-presents: [POS-17716]
x-belongs-to: /design/subjects/command-line.md
---

# What a script can rely on

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

Your script can rely on what a command writes for programs and on its exit code. What it writes for programs are its data lines, or with `--json` one JSON document. For what is Generally Available, these stay compatible within a major version, apart from the few exceptions that the [versioning policy](../../../oss/versioning.md#what-stays-compatible) names, such as a fix for a bug. They are interfaces, like a function that Prisma ORM exports.[^POS-45913] A release may add codes and fields to the JSON document, but doesn't remove or rename one, or change its type, and the exit codes stay the same.[^POS-67473][^POS-73503]

[^POS-45913]: **POS-45913.** The data lines, the JSON document and the exit codes of the commands are interfaces, and must stay compatible within a major version. *Scope:* Commands that are Generally Available, apart from the few exceptions that the versioning policy names, such as a fix for a bug.
[^POS-67473]: **POS-67473.** A release may add codes and fields to the JSON document, but must not remove or rename one, or change the type of a field. *Scope:* Every command that is Generally Available, within a major version, apart from the exceptions that the versioning policy names, such as a fix for a bug.
[^POS-73503]: **POS-73503.** A release must not change the exit codes of a command. *Scope:* Every command that is Generally Available, within a major version, apart from the exceptions that the versioning policy names, such as a fix for a bug.

The report for people is different: its words can change in any release. So your script never has to read the report, and shouldn't.[^POS-90431][^POS-72695]

[^POS-90431]: **POS-90431.** The words of the report for people may change in any release. *Scope:* Every command. The report is what a command writes to standard error.
[^POS-72695]: **POS-72695.** A script must never have to read the report for people, and should not do so. *Scope:* Every command. What a script needs is in the data lines or the JSON document, and in the exit code. *Explained in:* [Writing a command](writing-a-command.md#each-command-defines-its-output-for-a-pipe-and-for---json)

## Without `--json`, most commands print tab-separated lines for programs

*Data lines* are the plain text that a command writes to standard output for programs, with a tab between two fields. A list has a line for each result. `migration list`, for example, writes one for each migration, with the contract space, the name, the two contracts and the number of operations. Other commands write lines with a name and its value, as `migration show` does, or a single value. The [README of the commands](../../../../packages/1-framework/3-tooling/cli/README.md#piped-output) lists the fields of each command.[^POS-27591] These rules apply to all data lines:

[^POS-27591]: **POS-27591.** Without `--json`, a command must write its result as lines of plain text, with a tab between two fields. *Scope:* Every command that has data lines. A few print a whole document instead, such as `contract print`, and others have no data lines, such as `db verify`. If both outputs go to the same terminal, the lines are left out. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output)

- The fields of a line keep their order and meaning. A new one is added at the end.[^POS-95411]
- A value that doesn't exist gives an empty field, so the following ones don't move.[^POS-39652]
- Inside a value, a tab is written as `\t`, a line break as `\n` or `\r`, and a backslash as `\\`. So a value never breaks a line, and your script turns these back when it needs the value itself.[^POS-88855]
- Paths start from the folder in which the command was run.[^POS-55797]

[^POS-95411]: **POS-95411.** The fields of a data line must keep their order and meaning, and a new one must be added at the end. *Scope:* Every command with data lines that is Generally Available, within a major version, apart from the exceptions that the versioning policy names, such as a fix for a bug. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output)
[^POS-39652]: **POS-39652.** In a data line, a value that doesn't exist must give an empty field. *Scope:* Every command with data lines, so that the following fields don't move.
[^POS-88855]: **POS-88855.** In a data line, a tab inside a value must be written as `\t`, a line break as `\n` or `\r`, and a backslash as `\\`. *Scope:* Every command with data lines, so that a line is always one result. A command that prints a whole document writes it as it is.
[^POS-55797]: **POS-55797.** Paths in the output of a command must start from the folder in which it was run. *Scope:* The data lines, and normally the report. In the report, the steps of `contract print`, the notice on telemetry and the file that `prisma telemetry status` names are exceptions. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output), [Writing a command](writing-a-command.md#a-report-is-short-and-looks-the-same-in-all-commands)

Some commands print a whole document instead, such as `contract print`, which gives the contract as a Prisma schema. This is written as it is.[^POS-31083]

[^POS-31083]: **POS-31083.** A command that prints a whole document in place of data lines must write it as it is. *Scope:* Without `--json`, such as `contract print`, which gives the contract as a Prisma schema, and `migration graph --dot`.

Other commands have no data lines, because their result has no useful form as lines, or is only the exit code.[^POS-69746] `db verify` is one of them. If you need the details of what it found, use `--json`.

[^POS-69746]: **POS-69746.** A command may have no data lines only if its result has no useful form as lines, or is only the exit code. *Scope:* Every command. `db verify` is one of those without data lines. Whoever needs the details uses `--json`.

A command prints JSON only with `--json`, and not because its output goes into a pipe.[^POS-49680] Only if both outputs go to the same terminal are the data lines left out, because the report already shows the result there.[^POS-61117]

[^POS-49680]: **POS-49680.** Only flags may decide in which form a command writes its result, and a pipe must not switch it to another one, such as JSON. *Scope:* Every command. The one exception is that the data lines are left out if both outputs go to the same terminal. Colors and progress indicators do depend on the terminal. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output)
[^POS-61117]: **POS-61117.** If both outputs go to the same terminal, a command must leave out its data lines, because the report already shows the result. *Scope:* Every command with data lines, without `--json`. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output)

## With `--json`, every command prints one document of the same form

The document has an outer part, the *envelope*, with the same fields for every command. The command's own result is in it under `result`, what it has found under `diagnostics`, and what kept it from its work under `error`. This is what `db verify` prints when an index is missing, shortened:

[^POS-93741]

[^POS-93741]: **POS-93741.** The fields around the result in the JSON document must be the same for all commands. *Scope:* Every command with `--json`: `formatVersion`, `ok`, `commandId`, `exitCode`, `result` or `error`, `diagnostics` and `nextActions`. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [The fields of an error](../errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out)

```json
{
  "formatVersion": 1,
  "ok": true,
  "commandId": "db.verify",
  "exitCode": 4,
  "result": {
    "outcome": "schema-drift",
    "target": { "familyId": "sql", "id": "postgres" }
  },
  "diagnostics": [
    { "code": "CONTRACT.SCHEMA_VERIFICATION_FAILED", "severity": "error" }
  ]
}
```

| Field | What it says |
| --- | --- |
| `formatVersion` | The version of the form of this document |
| `ok` | Whether the command could do its work. This isn't whether it found what one would like[^POS-33773] |
| `result` | What the command did or found. Only if `ok` is `true`[^POS-29934] |
| `error` | What kept the command from doing its work. Only if `ok` is `false` |
| `diagnostics` | Findings and warnings, each with a code. They have [the same fields as an error](../errors.md), so a program reads both with the same code[^POS-38347][^POS-36863] |
| `nextActions` | What you can do next. The list is always there, and empty if there is nothing to suggest[^POS-55750] |
| `exitCode`, `commandId` | The exit code, and which command it was[^POS-93741] |

[^POS-33773]: **POS-33773.** `ok` must say whether a command or a call could do its work, and not whether it has found what one would like. *Scope:* The JSON document of every command, and the results of the control client. If a command whose job is a check has found a problem, `ok` is `true`. If `db sign` leaves a contract space unsigned, `ok` is `false`, because signing was its job. *Explained in:* [Glossary](../../glossary.md#db-verify), [Command line: With `--json`, a command prints one document with a published schema](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Command line: A TypeScript program can call the functions behind the commands](../command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract)
[^POS-29934]: **POS-29934.** The JSON document must have a `result` if `ok` is `true`, and an `error` if it is `false`. *Scope:* Every command with `--json`. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema)
[^POS-38347]: **POS-38347.** In JSON, findings and warnings must stand in the list `diagnostics`, each with a code. *Scope:* Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned. *Explained in:* [Glossary](../../glossary.md#finding), [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [Writing a command](writing-a-command.md#writing-a-command), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [Writing an error or a warning](../errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Scope:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Explained in:* [Glossary](../../glossary.md#finding), [Command line](../command-line.md#an-error-says-why-it-happened-and-what-to-do-next), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [The fields of an error](../errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out), [Writing an error or a warning](../errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-55750]: **POS-55750.** In JSON, `nextActions` must always be there, and be an empty list if there is nothing to suggest. *Scope:* The document of every command, and every error and finding in it. Inside a program, an error may have no `nextActions`. *Explained in:* [The fields of an error](../errors/fields.md), [The fields of an error: In JSON, `summary` replaces `message`, and `cause` is left out](../errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out)

In the example, `ok` is `true`, because `db verify` could do its work, the comparison.[^POS-33773] The missing index is a problem all the same, so the `severity` of the finding is `error`.[^POS-27581]

[^POS-27581]: **POS-27581.** In the JSON of a command, `severity` must rate what was found, and `ok` say whether the command could do its work. *Scope:* Every finding and error. So a finding can have the severity `error` while `ok` is `true`. *Explained in:* [The fields of an error](../errors/fields.md#severity-is-error-warn-or-info)

`diagnostics` can have several entries if a command finds several problems, while `outcome` is still one name, and there is still one exit code. Don't count the entries to count the problems, because one entry can stand for several.[^POS-22729] [^POS-153896] `migration check` has one for each problem, with the code for this kind of problem.[^POS-35781] `db verify` has one for each *[contract space](../migrations/contract-spaces.md)* whose schema doesn't satisfy its contract.[^POS-14500] A contract space is what belongs to the application, or to one extension. The single differences, such as two missing indexes, are in the `meta` of this entry, in `schemaIssues`.[^POS-25201] A command may also stop at the first kind of problem. If the contract signature in the database names another contract, for example, `db verify` doesn't go on to compare the schema.[^POS-87281] Its `outcome` is `signature-mismatch`, and `schemaVerification` is `skipped`.

[^POS-22729]: **POS-22729.** If a command finds several problems, `outcome` must still be one name, and there must still be one exit code. *Scope:* Every command that checks something. `diagnostics` can have several entries.
[^POS-153896]: **POS-153896.** A program must not count the entries of `diagnostics` to count the problems, because one entry can stand for several. *Scope:* Every command with `--json`. `db verify`, for example, has one entry for each contract space whose schema doesn't satisfy its contract.
[^POS-35781]: **POS-35781.** In `diagnostics`, `migration check` must have an entry for each problem, with the code for this kind of problem. *Scope:* `migration check` with `--json`. *Explained in:* [Glossary](../../glossary.md#migration-check)
[^POS-14500]: **POS-14500.** In `diagnostics`, `db verify` must have an entry for each contract space whose schema doesn't satisfy its contract. *Scope:* `db verify` with `--json`. With `--strict`, there is also one entry if the database has something that no contract declares.
[^POS-25201]: **POS-25201.** The single differences that `db verify` finds in a contract space must stand in the `meta` of its entry, in `schemaIssues`. *Scope:* `db verify` with `--json`.
[^POS-87281]: **POS-87281.** If the application's contract signature in the database is missing, or names another contract or another target, `db verify` must not go on to compare the schema. *Scope:* `db verify` without `--schema-only`. Its `outcome` is `signature-mismatch`, and `schemaVerification` is `skipped`.

`--json` prints this document whether the output is a terminal or not.[^POS-85162] Progress isn't shown then. `--quiet` and `--verbose` concern only the report, and don't change the document.

[^POS-85162]: **POS-85162.** With `--json`, a command must print a single JSON document, and nothing else, on standard output. *Scope:* Every command, whether the output is a terminal or not. `--quiet` and `--verbose` don't change the document, and no progress is shown. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema)

**A result has only data.** It has no sentences and no times that the command took. It doesn't repeat what you have typed, and has no `ok` of its own.[^POS-86652] A command that checks something says in `outcome` what it found, with one of a few fixed names.[^POS-87178]

[^POS-86652]: **POS-86652.** A command's result in JSON must have only data: no sentences, no times that the command took, no mere repetition of what the user has typed, and no `ok` of its own. *Scope:* The `result` of every command. What the command did with an input is data, such as the statements that `db update` has applied, with their operations, or the place of the contract source that `orm init` has used. The text for people stands in the entries of `diagnostics`, in `error` and in `nextActions`. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema)
[^POS-87178]: **POS-87178.** A command that checks something must say in `outcome` what it has found, with one of a few fixed names. *Scope:* The `result` of every such command. `db verify`, for example, has `match`, `signature-mismatch` and `schema-drift`. *Explained in:* [Glossary](../../glossary.md#db-verify)

**In a result, a value that doesn't exist is left out,** and is never `null`.[^POS-69637] If it matters why the value is missing, another field says so, such as `origin` in the result of `migration status`. The `meta` of an error or a finding can contain `null`.[^POS-36400]

[^POS-69637]: **POS-69637.** In a result, a value that doesn't exist must be left out, and never be `null`. *Scope:* The `result` of every command with `--json`. In the `meta` of an error or a finding, `null` may stand.
[^POS-36400]: **POS-36400.** If it matters why a value is missing from a result, another field must say so. *Scope:* The `result` of every command with `--json`, such as `origin` of `migration status`.

**In the results, one thing has one name in all commands.**[^POS-19539] A contract space is `spaceId`, and a path is named as a path, as in `path`. So a program that has understood a migration in one result understands it in all.

[^POS-19539]: **POS-19539.** The same thing must have the same name in the results of all commands. *Scope:* Every `result` in JSON. A contract space is `spaceId`, a migration has `dirName`, `from` and `to`, and a path is named as a path. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Writing a command](writing-a-command.md#each-command-defines-its-output-for-a-pipe-and-for---json)

**If a field takes one of several fixed values, the schema says whether the list can grow.**[^POS-43886] If it can, your program has to expect a value that it doesn't know.

[^POS-43886]: **POS-43886.** If a field of a result takes one of several fixed values, its schema must say whether the list can grow. *Scope:* The published schema of every command's result. If the list can grow, a program has to expect a value that it doesn't know.

A command has one form of result. A flag may add fields to it, but never replaces it by another form.[^POS-62956] Each form is published as a JSON Schema in `@prisma/orm-toolchain`, as `cli/<command>-output.schema.json`.[^POS-92937] The tests of a command compare what it really prints with this schema.[^POS-77370]

[^POS-62956]: **POS-62956.** A command must have a single form of result, to which a flag may add fields. *Scope:* The `result` of every command with `--json`. A flag can also leave out fields for what the command then doesn't do, such as `signature` with `db verify --schema-only`. No flag replaces the form by another one.
[^POS-92937]: **POS-92937.** The form of each command's result must be published as a JSON Schema in the package `@prisma/orm-toolchain`. *Scope:* The `result` of every command with `--json`, as `cli/<command>-output.schema.json`. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema)
[^POS-77370]: **POS-77370.** The tests of a command must compare its real JSON with the published schema. *Scope:* Every command. *Explained in:* [Writing a command](writing-a-command.md#each-command-defines-its-output-for-a-pipe-and-for---json)

## Exit code `2` means failure, and `4` to `99` a found problem

A command exits with a number from `4` to `99` if it was its job to find the problem, and with `2` if the problem kept it from doing its job. `3` means that a person has declined or cancelled a question.[^POS-22212] The [table on the main page](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem) has all classes. These cases show where the line is:[^POS-83095][^POS-85044]

[^POS-22212]: **POS-22212.** Exit code `3` must mean that the user has declined or cancelled a question. *Scope:* Every command that asks, also if the user presses Ctrl+C at the question. If "no" is an answer with which the command goes on, as when `orm init` asks whether to keep a Prisma 7 schema, the question isn't declined. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [Setting up a project](setting-up-a-project.md#if-a-step-fails-orm-init-stops-and-says-what-it-changed)
[^POS-83095]: **POS-83095.** Exit code `2` must mean that the command couldn't do its work, because something about the call or its conditions has to change. *Scope:* Every command, for example if a flag is wrong, consent is missing, a name that the user has to type is mistyped, or the database can't be reached. It never stands for what a command was asked to look for. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [Setting up a project](setting-up-a-project.md#if-a-step-fails-orm-init-stops-and-says-what-it-changed)
[^POS-85044]: **POS-85044.** An exit code from `4` to `99` must mean that the command has done its work and has found a problem that it was to look for. *Scope:* Every command whose job is a check, such as `db verify` and `migration check`. `db sign`, which changes a database and checks it on the way, has no such code. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [Writing a command](writing-a-command.md#a-command-has-its-own-exit-code-only-if-scripts-need-it), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract)

- `migration check` finds a migration that is damaged. This was its job, and it exits with `4`.[^POS-85044]
- `migration check` is asked about a migration that doesn't exist. It can't do its job, and exits with `2`.[^POS-83095]
- `db migrate --dry-run` is to show which migrations a deploy would run. If it sees that the deploy would be refused before the first one, there are none to show. It exits with `2`, and gives the same error as the deploy.[^POS-79473]
- `db sign` can't [sign](../../glossary.md#contract-signature) a database, which means to record in it which contract it was checked against, because its schema doesn't satisfy the contract. Its job is to sign, and not to check, so it exits with `2`, although it compares the schema on the way.[^POS-64834]

[^POS-79473]: **POS-79473.** `db migrate --dry-run` must refuse, with the same error code, whatever `db migrate` would refuse before it runs its first operation. *Scope:* Every target, with two exceptions. It doesn't check whether the server has the capabilities that the contract requires. And on a database whose Prisma tables are still where a release candidate kept them, it refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, which doesn't stop the run itself. *Explained in:* [Errors](../errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can)
[^POS-64834]: **POS-64834.** `db sign` must exit with `2` if the schema of a database doesn't satisfy the contract, because its job is to sign and not to check. *Scope:* `db sign`, also if other contract spaces of the database were signed.

The exit code is never `0` if a finding has the severity `error`.[^POS-31879] Otherwise a script would take the run for a success. If there are only warnings, it can be `0`. `migration status` exits with `0` even if it warns, so read `diagnostics` if you want to know about the warnings.

[^POS-31879]: **POS-31879.** If a finding has the severity `error`, the exit code must not be `0`. *Scope:* Every command. If there are only warnings, it may be `0`, as with `migration status`.

A command that is interrupted exits with `130` if you have pressed Ctrl+C while it was working, and with `3` if you did so at a question.[^POS-41413][^POS-22212] If the system or another program terminates it, the number is `143`. `130` and `143` follow the convention of Unix.

[^POS-41413]: **POS-41413.** If a signal ends a command, its exit code must follow the convention of Unix: `130` after Ctrl+C, and `143` if the system or another program terminates it. *Scope:* Every command while it is working. Ctrl+C at a question gives `3`. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem)

If your script only has to stop when something is wrong, check for any number except `0`.[^POS-49472] If it has to react to one certain cause, read the code of the error or the finding.[^POS-96068] The exit code can't tell it: a wrong flag and a missing file both give `2`.

[^POS-49472]: **POS-49472.** Exit code `0` must mean that the command has done its work and has found no problem. *Scope:* Every command. There may be warnings. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem)
[^POS-96068]: **POS-96068.** A program that has to tell two errors or two findings apart must compare their codes, and not the text or the exit code. *Scope:* Every script, pipeline, agent and application that handles errors of Prisma ORM. If several failures share a code, a field in `meta`, such as `problem`, may tell them apart. For an error that a SQL database reports for a query, the application compares `sqlState` and the name of the constraint. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [Errors: Errors](../errors.md#errors), [Errors: Programs compare an error's code, and never its text](../errors.md#programs-compare-an-errors-code-and-never-its-text), [The fields of an error](../errors/fields.md#only-code-and-message-are-always-there)

## If nobody can answer, a command stops and lists the missing flags

Unless you pass `--interactive`, a command doesn't ask if its input is closed or comes from a file, as is usual for agents, or if it runs in CI.[^POS-36311] If an answer is missing, it exits with `2`.[^POS-70180] What is missing is in the `meta` of the error: ordinary flags in `missingFlags`, questions about a loss of data or the removal of row-level security in `unanswered`, and in `consentToken` the name that `--confirm` needs.[^POS-34231] The next steps say how to run the command again.

[^POS-36311]: **POS-36311.** A command may ask a question only if its input comes from a terminal and it isn't running in CI. *Scope:* Every command. `--interactive` and `--no-interactive` override this. Whether the output goes to a terminal plays no part. *Explained in:* [Command line](../command-line.md#every-question-that-a-command-asks-has-a-flag)
[^POS-70180]: **POS-70180.** If a command needs an answer and nobody can give it, it must stop with an error, and never wait. *Scope:* Every command, for example in CI, or if an agent has closed its input. It exits with `2`. *Explained in:* [Command line](../command-line.md#every-question-that-a-command-asks-has-a-flag)
[^POS-34231]: **POS-34231.** If an input is missing and nobody can answer, `meta` of the error must name it: flags in `missingFlags`, questions about a loss or a change of access in `unanswered`, and the name for `--confirm` in `consentToken`. *Scope:* Every command that stops because it can't ask. *Explained in:* [Command line: `--yes` never consents to a loss of data](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Command line: With `--json`, a command prints one document with a published schema](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [Writing a command](writing-a-command.md#all-commands-ask-their-questions-through-one-shared-prompt)

`--yes` accepts defaults, and never [consent to a loss of data](../command-line.md#--yes-never-consents-to-a-loss-of-data).[^POS-89215][^POS-23148] If a command would have to ask for it, it fails with `--yes` even in a terminal.[^POS-39605] This stop doesn't protect every database, because the data protection policy counts first: under the level `permitted`, `db update` loses the data without stopping[^POS-18522], and under `forbidden`, it refuses even with `--delete`[^POS-79931] ([The change policy and the data protection policy](../migrations/policies.md)).

[^POS-89215]: **POS-89215.** `--yes` must accept the default of each question that has one, and answer no other question. *Scope:* Every command. If a question without a default is still open, the command fails with `--yes`, even in a terminal. A question about consent has no default. When `orm init` asks whether to keep a Prisma 7 schema, `--yes` counts as "no". *Explained in:* [Command line](../command-line.md#every-question-that-a-command-asks-has-a-flag), [Writing a command](writing-a-command.md#all-commands-ask-their-questions-through-one-shared-prompt)
[^POS-23148]: **POS-23148.** `--yes` must never consent to a loss of data, a change of access or the replacement of files. *Scope:* Every command. Agents and scripts pass this flag so that nothing holds up a long run, and not to permit a loss. *Explained in:* [Command line](../command-line.md), [Command line: `--yes` never consents to a loss of data](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Setting up a project](setting-up-a-project.md#orm-init-asks-before-it-replaces-your-files)
[^POS-39605]: **POS-39605.** If a command still needs the user's consent, it must fail with `--yes`, even in a terminal. *Scope:* `migration plan` if no flag answers a question about a loss of data, `db update` if none answers one about a loss or a change of access, and commands with a single thing at stake if `--confirm` is missing. A dry run asks nothing, so it doesn't fail for this. *Explained in:* [Command line](../command-line.md#every-question-that-a-command-asks-has-a-flag)
[^POS-18522]: **POS-18522.** `migration plan` and `db update` must ask about each thing that would be lost and for which no flag has answered. *Scope:* Every run of `migration plan`, and of `db update` on a database with the level `with-consent` for `dataLoss`, which is the default. There is a question for each model or variant, each field, also of a value object, each enum value, and each thing in the database that no model describes. The models of a namespace that the contract no longer has can be answered together. Under the level `permitted`, `db update` doesn't ask, and under `forbidden` it refuses. A dry run asks nothing, and only lists the questions. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security)
[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The error is `MIGRATION.DATA_PROTECTION_FORBIDS`. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

Your script gives each answer as a flag:

- `--delete` accepts a loss, in `migration plan` and `db update`.[^POS-56725]
- `--rename` keeps the data under a new name, in the same two commands. On MySQL and MariaDB, both refuse it.[^POS-709113]
- `--convert` keeps data whose form changes. If the type of a field changes, only `migration plan` takes it, and you then write the conversion in the migration.[^POS-70363] Both commands take it for a [variant](../../glossary.md#variant), a special kind of a model, for example an admin among the users. If the value changes by which the database tells the variant's records from others, the flag keeps these records.[^POS-57339] On MySQL and MariaDB, you write this change by hand.
- `--allow` accepts the removal of *row-level security*, by which PostgreSQL decides who may read or change each row. This is so if it is switched off for a table, and also if one of its policies is dropped without being replaced. Only `db update` takes this flag. If several of these changes concern one model, the flag is needed for each.[^POS-21214][^POS-77925]
- `--confirm` answers a command that asks about only one thing. `orm init` takes the name of the project's folder, and `contract infer` the path of the file that it would replace.[^POS-11215][^POS-26728] `migration plan` and `db update` don't accept it as an answer.[^POS-88172]

[^POS-56725]: **POS-56725.** Consent to a loss of data must be consent to exactly this loss, which the question or the flag names. *Scope:* `db update` and `migration plan`. With the name of a namespace that the contract no longer has, `--delete` covers all its models, but not a table there that no contract describes. A program that calls the control client can accept every loss in advance. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security)
[^POS-709113]: **POS-709113.** A team can keep the data of a field or a model whose name it has changed by answering `rename` or passing `--rename` with the old and the new name. *Scope:* `db update` and `migration plan`, as in `--rename User.nickname:User.handle`. If the contract no longer has a namespace, `--rename` with its name covers its models. On MySQL and MariaDB, both commands refuse it. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security)
[^POS-70363]: **POS-70363.** `--backfill`, and `--convert` for a field, may be accepted only by `migration plan`. *Scope:* Every target that plans them. `db update` refuses both, because the user has to write the conversion or the value in a migration file. It accepts `--convert` for a variant. *Explained in:* [Glossary](../../glossary.md#statement-migration), [Choosing a type](../types-and-values/choosing-a-type.md#if-you-change-a-type-later-check-whether-the-column-changes-too)
[^POS-57339]: **POS-57339.** `--convert` with the name of a variant must keep its records if the stored value by which the variant is recognized changes. *Scope:* `migration plan` and `db update`, on PostgreSQL, SQLite and MongoDB. On MySQL and MariaDB, both commands refuse `--convert`, and the change can be written by hand in a migration from `migration new`.
[^POS-21214]: **POS-21214.** Each `--allow` must consent to a single operation that the setting `accessWidening` covers, on the model that it names. *Scope:* `db update`, the only command that takes this flag. If two such operations concern one model, the flag is needed twice. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security), [The change policy and the data protection policy](../migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)
[^POS-77925]: **POS-77925.** `migration plan` must not take `--allow`, because the migration that it writes can be reviewed before it runs. *Scope:* `migration plan`. `db update` takes the flag. *Explained in:* [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security), [The change policy and the data protection policy](../migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)
[^POS-11215]: **POS-11215.** Before `contract infer` replaces a contract source, the user must type the path of the file, or a script must pass it with `--confirm`. *Scope:* Every file at the place to which the command writes, unless it is still unchanged as `orm init` has written it. *Explained in:* [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security)
[^POS-26728]: **POS-26728.** A command with a single thing at stake must have the user type its name, or take the name with `--confirm`. *Scope:* Such as `orm init`, if files of the project would be replaced, and `contract infer`, unless the file is unchanged since `orm init`. Where the plan of a command may lose several things, as in `migration plan` and `db update`, each has a question and a flag of its own. `db sign` replaces a signature without asking, because it checks the schema first (POS-56644). `contract print --output`, and `orm init` for `.env.example`, only warn. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security)
[^POS-88172]: **POS-88172.** `migration plan` and `db update` must not accept `--confirm` as an answer. *Scope:* Every question of these two commands.

`--confirm` counts only if the command can't ask, or together with `--yes`.[^POS-97730] Otherwise the command asks all the same. So a script that you start from a terminal has to pass `--no-interactive` or `--yes` with `--confirm`, or it stops at the question.

[^POS-97730]: **POS-97730.** `--confirm` must count only if the command can't ask, or together with `--yes`. *Scope:* Every command with a single thing at stake. Otherwise it asks all the same, so a script that is started from a terminal passes `--no-interactive` or `--yes` with it. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Writing a command](writing-a-command.md#a-command-normally-asks-before-it-loses-data-or-removes-row-level-security)

A `--delete` or `--allow` that matches nothing is an error.[^POS-47219] In a script, `--delete User.nickname` therefore fails the second time, when the field is gone, because the consent was meant for one run.[^POS-32735]

[^POS-47219]: **POS-47219.** A consent that fits nothing in the plan must make the command fail before it writes or changes anything. *Scope:* `--delete` in `migration plan` and `db update`, and `--allow` in `db update`, on every target.
[^POS-32735]: **POS-32735.** A flag that says what a change means, or consents to it, must count for one run only. *Scope:* `--delete`, `--rename`, `--convert`, `--backfill` and `--allow`. So a script that passes the same `--delete` or `--rename` again fails when the old name is gone. *Explained in:* [Glossary](../../glossary.md#statement-migration)

## In a typical pipeline, only `db migrate` changes a database

A pipeline checks the files of a pull request with commands that change no database, and changes the database after the merge with `db migrate`. The commands are the ones that you use at your desk, too. In CI, they don't ask, report no usage to Prisma, and normally leave the [ref](../../glossary.md#ref-contract-ref) of the development database as it is.[^POS-32656][^POS-50413] In the pull request:

[^POS-32656]: **POS-32656.** In CI, the commands must report nothing to Prisma and print no notice about it. *Scope:* Every command, in the CI services that the commands recognize by their environment variables, unless `CI` is `false`. Such a variable doesn't count if it stands only in a `.env` file. If a service isn't recognized, `PRISMA_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` helps. *Explained in:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-you-can-switch-off), [Telemetry](telemetry.md#prisma-telemetry-disable-or-an-environment-variable-switches-telemetry-off)
[^POS-50413]: **POS-50413.** `db init`, `db update` and `db migrate` must not move a ref in CI, and must say so. *Scope:* Runs whose connection comes from `prisma.config.ts`, without `--advance-ref` and `--no-advance-ref`, also a dry run of `db init` or `db update`. If `db migrate` ends at the empty contract, the warning about this takes the place of the notice about CI, and without a `db` ref nothing is said.

```bash
prisma contract emit            # then fail if a committed file has changed
prisma migration check
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"
```

After the merge, the pipeline changes the database and checks the result:

```bash
prisma db migrate --to production --db "$PRODUCTION_URL"
prisma db verify --db "$PRODUCTION_URL"
```

`--to` names the ref that says which contract the database should satisfy, and `--db` is the address of the database.

The first two lines show whether the files in the branch are sound: does the contract match the models, and are the migrations intact? `contract emit` alone doesn't show the first, because it writes the files anew. Only the comparison with the committed files does. Everything that is needed for this is in the repository, so they need no database.[^POS-87424][^POS-54679] `contract emit` runs here although its files are normally committed. Somebody may have changed the models and forgotten to emit, or edited `contract.json` by hand, so CI doesn't trust the committed copies ([From a source to the files](../data-contract/emitting.md)).[^POS-31151]

[^POS-87424]: **POS-87424.** `migration check` must need no database. *Scope:* Every project. Everything that it checks is in the repository. *Explained in:* [Glossary](../../glossary.md#migration-check), [Errors](../errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can)
[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Scope:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Explained in:* [Command line](../command-line.md#the-config-names-your-models-your-database-and-your-extensions), [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models), [Emitting the contract](../data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Errors](../errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can)
[^POS-31151]: **POS-31151.** CI must run `contract emit` again and fail if a committed file changes. *Scope:* Every project, because somebody may have forgotten to emit or edited the files by hand. Only files that CI has checked in this way can be relied on. *Explained in:* [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [The contents of contract.json](../data-contract/contract-json.md#migration-plan-can-still-read-contracts-that-break-a-newer-rule), [Emitting the contract: Emitting the contract](../data-contract/emitting.md#emitting-the-contract), [Emitting the contract: A build plugin emits during development, and CI runs `contract emit`](../data-contract/emitting.md#a-build-plugin-emits-during-development-and-ci-runs-contract-emit)

`db migrate --dry-run` shows which migrations the deploy will run, and takes exactly the same inputs.[^POS-34633] Only the production database says with which contract it was last signed and which data changes it has had. So there is no preview without a connection to it.[^POS-66222] A role is enough that may only read Prisma's own tables, because the dry run writes nothing.[^POS-35483] But the job holds a credential for production, and the code of the pull request could use it. So this line is only for pull requests whose code you trust, and not for those from forks.[^POS-46123] Without the preview, the deploy itself refuses what the dry run would have refused, but only after the merge[^POS-79473] ([The change policy and the data protection policy](../migrations/policies.md)).

[^POS-34633]: **POS-34633.** `db migrate --dry-run` must take exactly the inputs that `db migrate` takes, and no others. *Scope:* Every option except `--config` and options for the output, such as `--json`.
[^POS-66222]: **POS-66222.** `db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database. *Scope:* Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. *Explained in:* [Declined features](../declined-features.md), [Declined features: Declined features](../declined-features.md#declined-features), [Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next)
[^POS-35483]: **POS-35483.** `db migrate --dry-run` must write nothing, take none of the locks that the run takes, and read only Prisma's own tables, so that a role that may read nothing else can run it. *Scope:* Every target. *Explained in:* [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-46123]: **POS-46123.** A dry run against production in a pull request must run only for code that the team trusts, and never for a pull request from a fork. *Scope:* Every pipeline that previews a deploy, because the job holds a credential for production, and the code of the pull request could use it.

A dry run that exits with `0` doesn't promise that the deploy will succeed.[^POS-81650] The data may not be as an operation expects, the database may return an error, or somebody may change the database in the meantime. The server may also lack a capability that the contract lists, which only the deploy itself checks ([Migrations](../migrations.md#prisma-orm-reports-mistakes-early-and-says-what-to-do-next)).

[^POS-81650]: **POS-81650.** Nothing may present a `db migrate --dry-run` that passes as a promise that the deploy succeeds. *Scope:* Documentation, skills and command output. An operation's check, an error of the database, a change by another command, or a server that lacks a capability that the contract requires can still stop the deploy.

`db verify` comes last, and shows whether the database has ended up where the files say.[^POS-42937]

[^POS-42937]: **POS-42937.** To stop a deploy to a database that doesn't satisfy the contract, a team must run `db verify`, because the runtime only warns. *Scope:* Every team that wants a deploy to stop in this case. The runtime has no strict mode for it. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [Data contract](../data-contract.md#prisma-orm-refuses-queries-and-migrations-planned-for-a-different-contract), [Runtime and middleware](../runtime-and-middleware.md#the-client-only-warns-if-the-database-has-a-different-contract)

No command changes another database than the one for which you run it. None creates a temporary database for a check either, as a *shadow database* would be. You can also run other commands in a pipeline, for example `db update` to set up a database for a preview.[^POS-83009][^POS-46342]

[^POS-83009]: **POS-83009.** No command may change another database than the one for which it is run. *Scope:* Every command, in CI and elsewhere.
[^POS-46342]: **POS-46342.** No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out. *Scope:* Every command, and the planning, checking and running of migrations on every target. A service that tries out migrations before a deploy, which an extension or the support for a database may provide, decides itself in which database it does so. Users may also run `db migrate` against a copy of a database that they have made themselves. *Explained in:* [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md), [ADR 365](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)
