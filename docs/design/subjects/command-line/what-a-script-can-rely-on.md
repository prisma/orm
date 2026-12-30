---
type: Subject Page
title: "What a script can rely on"
description: "The commands of Prisma ORM as an interface for scripts, pipelines and agents: which data each output receives, the form of the JSON and what a result never contains, exit codes, what stays the same between releases, and the commands in a pipeline. For example: a finding isn't an error, so `ok` is `true` when `db verify` finds a difference. The codes of errors belong to \"Errors\"."
x-presents: [POS-17716]
x-belongs-to: /design/subjects/command-line.md
---

# What a script can rely on

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

A script gets three things from a command: data lines, or with `--json` one JSON document, and the exit code. These are interfaces, like a function that Prisma ORM exports. Prisma ORM's [versioning policy](../../../oss/versioning.md#what-stays-compatible) applies to them.[^POS-45913] So for what is Generally Available, they stay compatible within a major version, apart from the few exceptions that the policy names, such as a fix for a bug. A release may add codes and fields to the JSON document, but doesn't remove or rename one, or change its type, and the exit codes stay the same.[^POS-67473][^POS-73503] The report for people is no such interface, and its words can change in any release.[^POS-90431] So a script never has to read the report, and shouldn't.[^POS-72695]

## Without `--json`, a command prints one tab-separated line for each result

The [README of the commands](../../../../packages/1-framework/3-tooling/cli/README.md#piped-output) lists the fields of each command. `migration list`, for example, writes a line for each migration, with the contract space, the name, the two contracts and the number of operations.[^POS-27591] These rules apply to all data lines:

- The fields of a line keep their order and meaning. A new one is added at the end.[^POS-95411]
- A value that doesn't exist gives an empty field, so the following ones don't move.[^POS-39652]
- Inside a value, a tab is written as `\t`, a line break as `\n` or `\r`, and a backslash as `\\`.[^POS-88855] So a line is always one result, and a script turns these back when it needs the value itself.
- Paths start from the folder in which the command was run.[^POS-55797]

Some commands print a whole document instead, such as `contract print`, which gives the contract as a Prisma schema. This is written as it is.[^POS-31083]

Other commands have no data lines, because their result has no useful form as lines, or is only the exit code.[^POS-69746] `db verify` is one of them. Whoever needs the details of what it found uses `--json`.

The form doesn't depend on where the output goes. In particular, a pipe doesn't switch to JSON.[^POS-49680] Only if both outputs go to the same terminal are the data lines left out, because the report already shows the result there.[^POS-61117]

## With `--json`, every command prints the same envelope around its result

This is what `db verify` prints when an index is missing, shortened:

[^POS-93741]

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
| `ok` | Whether the command could do its work. This isn't whether it found what one would like[^POS-33773] |
| `result` | What the command did or found. Only if `ok` is `true`[^POS-29934] |
| `error` | What kept the command from doing its work. Only if `ok` is `false` |
| `diagnostics` | Findings and warnings, each with a code. They have [the same fields as an error](../errors.md), so a program reads both with the same code[^POS-38347][^POS-36863] |
| `nextActions` | What the user can do next. The list is always there, and empty if there is nothing to suggest[^POS-55750] |
| `exitCode`, `commandId` | The exit code, and which command it was |

`ok` and `severity` are about different things.[^POS-27581] In the example, `ok` is `true` because the check could be made. `severity` is `error` because of what it found.

If a command finds several problems, `outcome` is still one name, and there is still one exit code.[^POS-22729] `diagnostics` can have several entries. `migration check` has one for each problem, with a code of its own.[^POS-35781] `db verify` has one for each *[contract space](../migrations/contract-spaces.md)* whose schema doesn't satisfy its contract.[^POS-14500] A contract space is what belongs to the application, or to one extension. The single differences, such as two missing indexes, stand in the `meta` of this entry, in `schemaIssues`.[^POS-25201] A command may also stop at the first kind of problem. If the contract signature in the database names another contract, for example, `db verify` doesn't go on to compare the schema.[^POS-87281] Its `outcome` is `signature-mismatch`, and `schemaVerification` is `skipped`.

`--json` prints this document whether the output is a terminal or not.[^POS-85162] Progress isn't shown then. `--quiet` and `--verbose` concern only the report, and don't change the document.

**A result has only data.** It has no sentences and no times that the command took. It doesn't repeat what the user has typed, and has no `ok` of its own.[^POS-86652] A command that checks something says in `outcome` what it found, with one of a few fixed names.[^POS-87178]

**In a result, a value that doesn't exist is left out,** and is never `null`.[^POS-69637] In the `meta` of an error or a finding, `null` can stand. If it matters why it is missing, another field says so.[^POS-36400] `migration status`, for example, has the field `origin` for this.

**In the results, one thing has one name in all commands.**[^POS-19539] A contract space is `spaceId`, and a path is named as a path, as in `path`. So a program that has understood a migration in one result understands it in all.

**If a field takes one of several fixed values, the schema says whether the list can grow.**[^POS-43886] If it can, a program has to expect a value that it doesn't know.

A command has one form of result. A flag may add fields to it, but never replaces it by another form.[^POS-62956] Each form is published as a JSON Schema in `@prisma/orm-toolchain`, as `cli/<command>-output.schema.json`.[^POS-92937] The tests of a command compare what it really prints with this schema.[^POS-77370]

## Exit code `2` means that the command failed, and `4` to `99` that it found a problem

The [table on the main page](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem) has all classes. The line between `2` and the numbers from `4` on follows one question: was it the job of the command to find this?[^POS-83095][^POS-85044]

- `migration check` finds a migration that is damaged. This was its job, and it exits with `4`.
- `migration check` is asked about a migration that doesn't exist. It can't do its job, and exits with `2`.
- `db migrate --dry-run` is to show which migrations a deploy would run. If it sees that the deploy would be refused before the first one, there are none to show. It exits with `2`, and gives the same error as the deploy.[^POS-79473]
- `db sign` can't [sign](../../glossary.md#contract-signature) a database, which means to record that it satisfies the contract, because its schema doesn't. Its job is to sign, and not to check, so it exits with `2`, although it compares the schema on the way.[^POS-64834]

If a finding is reported as an error in `severity`, the exit code isn't `0`.[^POS-31879] Otherwise a script would take the run for a success. If there are only warnings, it can be `0`. `migration status` exits with `0` even if it warns, so whoever wants to know about the warnings reads `diagnostics`.

If the user presses Ctrl+C while the command is working, it exits with `130`, and at a question with `3`.[^POS-41413][^POS-22212] If the system or another program terminates it, the number is `143`. `130` and `143` follow the convention of Unix.

A script that only has to stop if something is wrong checks for any number except `0`. If it has to react to one certain cause, it reads the code of the error or the finding.[^POS-96068] The exit code can't tell it: a wrong flag and a missing file both give `2`.

## If nobody can answer, a command stops and lists the missing flags

A command doesn't ask if its input is closed or comes from a file, as is usual for agents, or if it runs in CI.[^POS-36311] If something is missing, it exits with `2`.[^POS-70180] What is missing stands in the `meta` of the error: ordinary flags in `missingFlags`, questions about a loss of data or a change of access in `unanswered`, and in `consentToken` the name that `--confirm` needs.[^POS-34231] The next steps say how to run the command again.

`--yes` accepts defaults, and never [consent to a loss of data](../command-line.md#users-consent-to-each-specific-data-loss-never-with---yes).[^POS-89215][^POS-23148] If a command would have to ask for it, it fails with `--yes` even in a terminal.[^POS-39605] A script gives each answer as a flag:

- `--delete`, `--rename` or `--convert` for data that a change to the models would lose, and `--allow` for a change to who can access data. If two changes of access concern one model, `--allow` is needed twice.[^POS-21214] These are the flags of `migration plan` and `db update`, except that `--allow` belongs only to `db update`.[^POS-77925] If the type of a field changes, only `migration plan` takes `--convert`.[^POS-70363] The other use of this flag is for both: it keeps the records of a [variant](../../glossary.md#variant), a special kind of a model, if the stored value by which it is recognized changes.[^POS-57339]
- `--confirm` for a command with a single thing at stake, such as `orm init` and `contract infer`.[^POS-26728] `migration plan` and `db update` don't accept it as an answer.[^POS-88172]

`--confirm` counts only if the command can't ask, or together with `--yes`.[^POS-97730] Otherwise the command asks all the same. So a script that is started from a terminal has to pass `--no-interactive` or `--yes` with `--confirm`, or it stops at the question.

## In a typical pipeline, only `db migrate` changes a database

The commands are the ones that a developer uses, too. In CI, they don't ask, report no usage to Prisma, and normally leave the [ref](../../glossary.md#ref-contract-ref) of the development database as it is.[^POS-32656][^POS-50413] In the pull request:

```bash
prisma contract emit            # then fail if a committed file has changed
prisma migration check
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"
```

And after the merge:

```bash
prisma db migrate --to production --db "$PRODUCTION_URL"
prisma db verify --db "$PRODUCTION_URL"
```

`--to` names the ref that says which contract the database should satisfy, and `--db` is the address of the database.

The first two lines answer whether the files in the branch are sound: does the contract match the models, and are the migrations intact? Everything that is needed for this is in the repository, so they need no database.[^POS-87424][^POS-54679] `contract emit` runs here although its files are normally committed. Somebody may have changed the models and forgotten to emit, or edited `contract.json` by hand, so CI doesn't trust the committed copies ([From a source to the files](../data-contract/emitting.md)).[^POS-31151]

The dry run answers which migrations the deploy will run, and takes exactly the same inputs.[^POS-34633] Only the production database knows which contract it satisfies and which data changes it has had. So there is no preview without a connection to it.[^POS-66222] A role is enough that may only read Prisma's own tables, because the dry run writes nothing.[^POS-35483] But the job holds a credential for production, and the code of the pull request could use it. So this line is only for pull requests whose code the team trusts, and not for those from forks.[^POS-46123] Without the preview, the deploy itself refuses what the dry run would have refused, but only after the merge ([ADR 349](../../../architecture%20docs/adrs/ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)).

A dry run that exits with `0` doesn't promise that the deploy will succeed.[^POS-81650] The data may not be as an operation expects, the database may return an error, or somebody may change the database in the meantime. The server may also lack a feature that the contract requires, which only the deploy itself checks ([Migrations](../migrations.md#prisma-orm-reports-a-mistake-as-early-as-it-can-and-says-what-to-do-next)).

`db verify` comes last, and shows whether the database has ended up where the files say.

Some projects also run other commands in a pipeline, for example `db update` to set up a database for a preview. But no command changes another database than the one for which it is run, and none sets up a temporary database for a check.[^POS-83009][^POS-46342]

## A TypeScript program updates a database with the control client

The [control client](../command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands) does the work of the commands inside a program. The program creates it with `createControlClient`, which it imports from `@prisma/orm-toolchain/cli/control-api`. It passes the family, the target, the adapter, the driver and the extensions, which a command would take from the config.[^POS-30772]

The client then has a method for each operation. To update a database, the program calls `dbUpdate`. It supplies what the command would have found out by itself, among other things the contract, the address of the database, the folder of the migrations, and whether the update is to be carried out or only planned. It also passes the function `answerQuestions`. This gets the questions about losses of data and changes of access, or an empty list if there are none. It returns an answer for each, or throws to refuse.[^POS-98101] The result says in `ok` whether the call has succeeded, and has either its `value` or the error as `failure`.[^POS-60997] At the end, the program closes the client with `close()`.
