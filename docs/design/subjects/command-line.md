---
type: Subject Page
title: "Command line"
description: "How the commands of Prisma ORM are designed, for a person, a script and an agent alike: their names, setting up a project, the config, questions and consent, output, JSON and exit codes. Also how a program does the same work without a command, what the commands leave to others, and what they report to Prisma. For example: `--yes` never agrees to a loss of data. Which command to use for a migration belongs to \"Migrations\", and the form of an error to \"Errors\"."
x-presents: [POS-23148]
x-belongs-to: /design/overview.md
---

# Command line

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

With the commands of Prisma ORM, a team sets up a project, prepares changes to its data model, and changes and checks its databases. The team writes its models in the *contract source*, for example a Prisma schema. A command makes the *[contract](../glossary.md#contract)* from it: the file `contract.json`, which describes the data that the application needs. Other commands write *[migrations](../glossary.md#migration-noun)*, the versioned changes to a database that the team reviews, and run them. The application's queries aren't run by the commands, but by the *[runtime](runtime-and-middleware.md)*, inside the application.[^POS-81790]

Developers, scripts and agents use the same commands. A person needs a clear report, and can be asked a question. A program needs a result in a fixed form, and often there is nobody who could answer. So every command has to work completely without a person, and serves one who is there all the same.[^POS-70429]

This page follows one change. An application on PostgreSQL has this model:

```prisma
model User {
  id       Int     @id
  email    String  @unique
  nickname String?
}
```

Nobody uses nicknames any more, so the team removes the field. The column in the databases still holds data. Three users of the commands deal with the change: a developer in a terminal, a software agent that works on the same project with a development database of its own, and the pipeline that deploys to production.

## A command's name begins with its subject, as in `prisma contract emit`

People and agents choose a command by its name and its help. So the name says what the command is about: `prisma contract emit` writes the contract, `prisma migration plan` writes a migration, and `prisma db verify` compares a database with the contract.[^POS-85757] The words are separated by spaces, and not by a colon.[^POS-75732] Setting up a project belongs to none of these subjects, and is `prisma orm init`.

The program `prisma` brings together several of Prisma's tools, and contains all commands of Prisma ORM.[^POS-37876] If one of these is replaced by another, the old one goes on working until the next major version, if it was *Generally Available* ([Versioning](../../oss/versioning.md#what-stays-compatible)).[^POS-79270] Once it is removed, its name gives an error that names the new one, and does nothing else.[^POS-81037][^POS-30558]

For the change to `User`, the developer will use `contract emit` for the contract, `db update` for the development database, and `migration plan` for production. [The commands for migrations](migrations/commands.md) explains what each of these changes, and which one to use when.

## `prisma orm init` sets up a project from the package for its database

This package is called the *[facade](../glossary.md#facade)* of the database, such as `@prisma/orm-postgres` for PostgreSQL. The command installs it, with the other packages that it needs. Then it writes a config, a contract source with two models to begin with, and the file that creates the client, and emits the contract.[^POS-32544] The team then gives the address of its database, and replaces the two models with its own.

The contract source looks different for each database, and so does the address in the example of an environment file. The command contains none of this, and gets it from the facade.[^POS-36316] So somebody who adds a database supports `orm init` in their own package, and the command needs no change for it ([ADR 325](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).[^POS-98237]

Prisma keeps a short list of facades for which it vouches, and these have short names such as `postgres`.[^POS-25946] Any other can be given by the full name of its package, which has to carry the keyword `prisma-orm-extension`.[^POS-97499] So a wrong guess doesn't install something that has nothing to do with Prisma ORM ([Setting up a project](command-line/setting-up-a-project.md)).

## The config names the contract source, the database and the extensions

The config is the file `prisma.config.ts`. This is the one of the example:

```ts
import 'dotenv/config';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

It names the contract source, the facade, and the connection. *[Extensions](extensions.md)*, packages that add something to Prisma ORM, would stand in a list `extensions`. A command takes these packages from the config alone: it uses none just because it is installed, and no flag adds one.[^POS-39774] No flag names another contract source either. So the file shows what the commands work with ([ADR 150](../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)).

What differs from one run to the next can be given as a flag, above all another database, with `--db`. If a flag and the config both set something, the flag counts.[^POS-40420] If neither does, the default applies.

A command looks for the config in the folder in which it is started, and not in the folders above it.[^POS-20964] With `--config`, or the environment variable `PRISMA_CONFIG`, it takes another file. Paths in the config start from the folder of the config, wherever the command is run.[^POS-34271]

The commands don't load a `.env` file by themselves.[^POS-69235] The config is code, so it can do this, as the first line of the example does.

The config also lets the commands work with any database. They contain no code for PostgreSQL, and call what the packages in the config bring.[^POS-11368] A *[family](../glossary.md#family)* of databases, such as SQL, may lack something that only certain commands need, such as a way to write a contract from an existing database. The command then says which ability is missing ([ADR 207](../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).[^POS-22999]

The developer now removes `nickname` from the model, and runs `prisma contract emit`. This command turns the contract source into `contract.json`, and needs no database.[^POS-54679] The commands that plan migrations or change a database don't read the source again. They work from `contract.json` ([From a source to the files](data-contract/emitting.md)).[^POS-26203]

## Every question of a command can also be answered with a flag

A command may ask if its input comes from a terminal and it isn't running in CI.[^POS-36311] The flags `--interactive` and `--no-interactive` override this. In all other cases, it doesn't wait for an answer that can't come. If it needs one, it stops with an *error*, which on this page means what keeps a command from doing its work.[^POS-70180] The error lists the flags that would have answered.[^POS-22871]

A command that could only be answered in a terminal would be broken for a script and for an agent. So a new question needs its flag in the same change ([Writing a command](command-line/writing-a-command.md)).[^POS-34459]

`--yes` accepts the default of each question that has one.[^POS-89215] `orm init`, for example, proposes a place for the contract source, and `--yes` takes it.

The developer has emitted the new contract, and now runs `prisma db update`. This command compares the development database with `contract.json`, and changes its schema directly, without a migration. It can ask, because it runs in a terminal.

## Users consent to each specific data loss, never with `--yes`

The new contract no longer has the field `nickname`. So `db update` would drop the column, and everything in it would be gone. For such a step, the command needs the user's consent to exactly this loss.[^POS-10944][^POS-56725] Either the question names what would be lost, or the flag does:

- **In the terminal,** the command says that dropping the column would lose the values of the field `User.nickname`. The developer types `delete`.
- **In advance,** the user passes `--delete User.nickname`.

If the team had only wanted another name for the field, the answer would be `rename User.nickname:User.handle`, or the flag `--rename` with the same names, and the values would stay. If several things would be lost, there are several questions.[^POS-18522] Only for a *namespace* that the contract no longer has, on PostgreSQL a schema, one `--delete` with its name covers all its models. The names are normally those of the contract, because the team has written these.[^POS-35674] If the command doesn't know the contract from before the change, or no model describes the data, it uses the names in the database.

`--yes` answers none of these questions.[^POS-23148] Agents and scripts often pass it so that nothing holds up a long run. They mean "don't stop for questions", and not "you may destroy something". So such a question has no default that `--yes` could accept, and there is no flag that consents to whatever may be lost.[^POS-71024] It would also cover losses that the user hasn't seen.

`migration plan` asks in the same way, before it writes a migration.[^POS-70927] If the type of a field changes and values could be lost, `--convert` is a further answer: the author then writes the conversion in the migration.[^POS-70363] `db update` also asks before it changes who can read or write a model's data, and `--allow User` consents to one such change[^POS-21214] ([ADR 348](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line,%20not%20in%20the%20contract.md)).

**Typing a name is the second form of consent.** It is for a command with a single thing at stake.[^POS-26728] If `orm init` would replace the config, the contract source, `db.ts` or the short reference of a project, the user types the name of the project's folder, or a script passes it with `--confirm`[^POS-81420] ([when this flag counts](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)). `contract infer`, which writes a contract source from an existing database, asks for the path of the file before it replaces one, unless this is still the one from `orm init`.[^POS-11215] A "yes" would also fit in the wrong folder.

With both forms, the question says what would happen. If the command can't say it, it fails.[^POS-60019] A `--delete` that matches nothing is an error, too.[^POS-47219] In a script, `--delete User.nickname` therefore fails the second time, when the field is gone, because the consent was meant for one run.[^POS-32735]

`db migrate`, which runs migrations, asks nothing.[^POS-69727] The questions about losses were answered when `migration plan` wrote the migration, and the place to approve it is the review. If somebody has written a loss into a migration by hand, the review has to find it. With the *data protection policy* of a database, a team can also decide whether losses are asked about there, forbidden or permitted ([Changing a database](migrations/changing-a-database.md)).[^POS-30974]

The agent runs `db update` on its own database, but has no terminal. It gets an error with the question and the two flags that answer it, and the column is still there. It can't know whether the nicknames may go, so it asks the person for whom it works. Then it runs `prisma db update --delete User.nickname`.

## Reports go to standard error, and data to standard output

The *report* is for people: headings, progress, a summary, warnings and errors. The *data lines* are for programs: plain text, with a tab between two fields.[^POS-11276][^POS-27591] `prisma migration list | cut -f2` thus gives the names of the migrations and nothing else.

Some commands have no data lines. The result of `db verify`, for example, is its exit code. The help that somebody requests with `--help` is data. If a command shows help because of a mistyped flag, it is part of the error.[^POS-39732]

If both outputs go to the same terminal, the data lines are left out, so that nobody reads the result twice.[^POS-61117] Apart from this, only flags decide in which form a command writes.[^POS-49680] It doesn't change to another form because its output goes into a pipe.

Scripts depend on the data lines, so a new field is added only at the end of a line ([What a script can rely on](command-line/what-a-script-can-rely-on.md)).[^POS-95411]

The report shows paths from the current folder, and never passwords.[^POS-55797][^POS-97948] Color and progress indicators, such as spinners, are for terminals.[^POS-83663] A banner appears only in `orm init`, where a user meets Prisma ORM for the first time.[^POS-17449]

## With `--json`, a command prints one document with a published schema

The agent has run `prisma db update --json`, and standard output then has a single JSON document.[^POS-85162] This is what it got before it had an answer, without some of the fields:

```json
{
  "ok": false,
  "exitCode": 2,
  "error": {
    "code": "CLI.CONSENT_REQUIRED",
    "severity": "error",
    "why": "Drop column \"nickname\" from \"User\" would lose the values of field \"User.nickname\".",
    "nextActions": [
      { "kind": "user-choice", "label": "Run the command again with --rename 'User.nickname:User.<new name>'" },
      { "kind": "user-choice", "label": "Run the command again with --delete User.nickname" }
    ],
    "meta": {
      "unanswered": [{ "subject": "User.nickname", "verbs": ["rename", "delete"] }]
    }
  }
}
```

The agent finds the open question in `unanswered`: which field it is about, and which flags can answer it. It doesn't have to take a sentence apart for this.

The fields around the result are the same for all commands.[^POS-93741] `ok` says whether the command could do its work.[^POS-33773] If so, the document has a `result`, and otherwise an `error`.[^POS-29934] Each command has its own form of `result`, which is published as a JSON Schema in the package `@prisma/orm-toolchain`.[^POS-92937]

A result has data and no sentences.[^POS-86652] The same thing has the same name in all results:[^POS-19539] a migration has `dirName`, `from` and `to`, whether `migration list` shows it or `db migrate` has run it.

## The exit code tells a failed command from one that found a problem

The numbers form a few classes:

| Exit code | Meaning |
| --- | --- |
| `0` | The command has done its work, and has found no problem. There may be warnings[^POS-49472] |
| `1` | A bug in Prisma ORM[^POS-96609] |
| `2` | The command couldn't do its work. Something about the call or its conditions has to change: a flag is wrong, consent is missing, or the database can't be reached[^POS-83095] |
| `3` | The user has declined or cancelled a question, for example with Ctrl+C[^POS-22212] |
| `4` to `99` | The command has done its work, and has found a problem that it was to look for. Each command documents its numbers[^POS-85044][^POS-47716] |
| `130`, `143` | The command was ended by a signal, for example because the user pressed Ctrl+C while it was working[^POS-41413] |

For production, the developer has planned a migration with `migration plan`, and has consented to the same loss there. The team has reviewed it, and the pipeline has run it with `prisma db migrate --to production`. Here, `production` is a *[ref](../glossary.md#ref-contract-ref)*: a file in the repository that says which contract the production database should satisfy. Some weeks later, somebody drops an index in production by hand. The next deploy has no migration to run, so `db migrate` changes nothing. After it, the pipeline runs `prisma db verify`, which compares the database with the contract. It finds that the index is missing, and exits with `4`, and the pipeline stops.

What a command was asked to look for and has found is called a *finding*.[^POS-17716] It is no error, because `db verify` has done exactly its work. In the JSON, `ok` is therefore `true`, and the finding stands in the list `diagnostics`, with a code of its own.[^POS-38347] If the database can't be reached, `db verify` has learned nothing about it, and exits with `2`. With one number for both, a pipeline would take a wrong password for a missing index.

`4` means something else for `migration check` than for `db verify`.[^POS-43292] Whoever has to tell two errors or two findings apart compares their codes, such as `CLI.CONSENT_REQUIRED`.[^POS-96068]

## An error says why it happened and what the user can do next

The report has a line with the code and what went wrong, then the cause, and then one line for each possible next step.[^POS-31886] In JSON, the steps are the list `nextActions`. In the example, each step is a choice that only the user can make. If a command helps, it stands in a field of its own, so that a program finds it.[^POS-89214] A finding gives its next steps in the same form.[^POS-36863] If `db verify` meets a database that was never *[signed](../glossary.md#contract-signature)*, which means that it doesn't record which contract it satisfies, the step is this one:

```json
{ "kind": "run-command", "label": "Sign the database", "command": "prisma db sign --db <url>" }
```

What only the user can know is left open in angle brackets.[^POS-13414] This includes the address of a database, because it can contain a password. [Errors](errors.md) explains what else an error contains, and what it may advise.

## A TypeScript program can call the functions behind the commands

These functions belong to the *control client*. A build tool, a script in a pipeline or the author of an extension can initialize a database with it, update, migrate, sign and verify it.[^POS-82343] Such programs should prefer it to starting a command and parsing what this prints:[^POS-74464] it is faster, and gives typed results ([an example](command-line/what-a-script-can-rely-on.md#a-typescript-program-updates-a-database-with-the-control-client)). The client also emits a contract, but only as text.[^POS-92493] A tool that needs the files runs `prisma contract emit`. An operation that fails returns an error with the same fields as in the JSON.[^POS-71379] If the client can't connect, or was given no driver, it throws the error. To plan a migration or to change a ref, there are only the commands.[^POS-67881]

A command adds what belongs to a command line: it reads the config and the files, asks, prints, and sets the exit code.[^POS-63442] The program passes the packages for its database and the contract directly, and does the rest itself if it needs it.

An update that would lose data needs consent here, too. The client hands the questions, such as the one about `User.nickname`, to a function of the program.[^POS-98101] This function answers them, or stops the update. Unlike a command, the client can also be told in advance to accept every loss, with `acceptDataLoss: true`, and every change of access, with `acceptAccessChanges: true`.[^POS-52968] If the policy of the database forbids such a step, neither permits it.[^POS-67184]

## The commands neither run the application's queries nor install packages themselves

The application's queries are run by the runtime, and the *[adapter](../glossary.md#adapter)* of a database writes them in its SQL dialect, or on MongoDB as commands ([Databases](databases.md)).[^POS-81790][^POS-25954] Packages are installed by the project's own package manager, such as npm or pnpm, which `orm init` calls.[^POS-37038]

If the package manager reports a failure, the installation has failed.[^POS-53864] Prisma ORM doesn't try again with a check switched off, approve a script that the package manager has stopped, or take another package manager.[^POS-93682] To do so, Prisma ORM would have to know better than the package manager why the installation failed, and whether this matters for the project. Before it installs, `orm init` may write a setting that Prisma's own packages need.[^POS-10562] It never allows a package's script to run in this way, and says what it has written[^POS-73886][^POS-31791] ([ADR 323](../../architecture%20docs/adrs/ADR%20323%20-%20Prisma%208%20is%20not%20a%20package%20manager%20and%20does%20not%20second-guess%20one.md), [ADR 352](../../architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)).

No command creates a second database to try a migration in.[^POS-46342] To plan one, `migration plan` needs none, because the contracts in the repository already say which schema a migration leads to. The commands don't include a service that tries out migrations before a deploy.[^POS-43763] That is a task for an extension or for the support for a database[^POS-40453] ([Migrations](migrations.md#prisma-orm-reports-a-mistake-as-early-as-it-can-and-says-what-to-do-next)).

## The commands send anonymous telemetry, which each user can switch off

We want to know how many people use Prisma ORM, with which databases and extensions, and how much of the work is done by agents. So a command sends Prisma its name, the names of its flags, the database and the extensions in the config, the operating system, versions, and the coding agent, if there is one.[^POS-61510] It sends no values of flags, no paths, nothing from the project's code or contract, and not whether the command succeeded.[^POS-85758][^POS-87155][^POS-69026][^POS-72657] Of the agent's last command, Prisma thus learns `db update` and `delete`, but not `User.nickname`. The pipeline reports nothing.[^POS-32656]

So that we can count users, the reports of one user on one machine have the same random number.[^POS-21106] It is stored in the user's own config folder, says nothing about the machine, and can be deleted.[^POS-94760][^POS-30975]

This is on by default.[^POS-94856] If a command asked for permission first, the runs of agents and scripts, in which nobody answers, would be missing from the numbers.[^POS-93952] Before the first report, the command therefore prints a notice, with the ways to switch the reports off, such as `prisma telemetry disable`.[^POS-43514] A separate process sends the report, so the command doesn't wait for the network, and a failure there can't change its result.[^POS-12393][^POS-71183]

Each user decides for themselves, and the project's config has no setting for it.[^POS-34458] Otherwise, one member of a team would decide for everybody who works on the repository ([Telemetry](command-line/telemetry.md)).
