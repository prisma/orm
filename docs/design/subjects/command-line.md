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

[^POS-81790]: **POS-81790.** No command may run the queries of the application. *Applies to:* Every command. The application's queries are run by the runtime, inside the application. A command does send statements of its own to a database, for example to read its schema or to run a migration.

Developers, scripts and agents use the same commands. A person needs a clear report, and can be asked a question. A program needs a result in a fixed form, and often there is nobody who could answer. So every command has to work completely without a person, and serves one who is there all the same.[^POS-70429]

[^POS-70429]: **POS-70429.** Every command must work completely without a person, and serve one who is there all the same. *Applies to:* Every command of Prisma ORM. Developers, scripts and agents use the same commands.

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

[^POS-85757]: **POS-85757.** The name of a command must begin with its subject, followed by what is done or shown. *Applies to:* Every command, such as `contract emit`, `db sign` and `migration graph`. If a subject has something of its own to work on, there is a further word, as in `migration ref set`. Setting up a project belongs to none of these subjects, and is `orm init`. *Why:* [Writing a command](command-line/writing-a-command.md#commands-share-a-naming-pattern-and-flags-such-as---json)
[^POS-75732]: **POS-75732.** The words of a command's name must be separated by spaces, and never by a colon. *Applies to:* Every command. *Why:* [Writing a command](command-line/writing-a-command.md#commands-share-a-naming-pattern-and-flags-such-as---json)

The program `prisma` brings together several of Prisma's tools, and contains all commands of Prisma ORM.[^POS-37876] If one of these is replaced by another, the old one goes on working until the next major version, if it was *Generally Available* ([Versioning](../../oss/versioning.md#what-stays-compatible)).[^POS-79270] Once it is removed, its name gives an error that names the new one, and does nothing else.[^POS-81037][^POS-30558]

[^POS-37876]: **POS-37876.** A program that includes the commands of Prisma ORM must include all of them. *Applies to:* `prisma`, which is developed in another repository and contains several of Prisma's tools, and every other program that includes them. *Why:* [Writing a command](command-line/writing-a-command.md#a-program-such-as-prisma-includes-all-commands-of-prisma-orm)
[^POS-79270]: **POS-79270.** A command or a flag that is replaced must go on working until the next major version, marked as deprecated. *Applies to:* Commands and flags that are Generally Available. What was replaced before Prisma 8 was released, such as `migration apply`, only gives an error. *Why:* [Writing a command](command-line/writing-a-command.md#a-removed-command-gives-an-error-that-names-its-replacement)
[^POS-81037]: **POS-81037.** If a command or a flag that was removed has a replacement, the error for the old form must name the new one. *Applies to:* Every command and flag, so that a user or a script gets more than "unknown command". *Why:* [Writing a command](command-line/writing-a-command.md#a-removed-command-gives-an-error-that-names-its-replacement)
[^POS-30558]: **POS-30558.** The error for a removed command must exit with `2` and not run the new command. *Applies to:* Every removed command and flag that has a replacement, because the error is a hint, and not a second name for the same command. *Why:* [Writing a command](command-line/writing-a-command.md#a-removed-command-gives-an-error-that-names-its-replacement)

For the change to `User`, the developer will use `contract emit` for the contract, `db update` for the development database, and `migration plan` for production. [The commands for migrations](migrations/commands.md) explains what each of these changes, and which one to use when.

## `prisma orm init` sets up a project from the package for its database

This package is called the *[facade](../glossary.md#facade)* of the database, such as `@prisma/orm-postgres` for PostgreSQL. The command installs it, with the other packages that it needs. Then it writes a config, a contract source with two models to begin with, and the file that creates the client, and emits the contract.[^POS-32544] The team then gives the address of its database, and replaces the two models with its own.

[^POS-32544]: **POS-32544.** `orm init` must leave a project with all that its developers need to go on: the packages, a config, a contract source, the file that creates the client, and the emitted contract. *Applies to:* Every run of `orm init` that succeeds. The contract source is one with two models to begin with, or the schema of a Prisma 7 project that the team keeps. With `--skip-install`, the command installs nothing and emits no contract, and prints what the user has to run for both. In a Prisma 6 project, it changes nothing unless the user asks for a new project with flags. *Why:* [Setting up a project](command-line/setting-up-a-project.md#setting-up-a-project)

The contract source looks different for each database, and so does the address in the example of an environment file. The command contains none of this, and gets it from the facade.[^POS-36316] So somebody who adds a database supports `orm init` in their own package, and the command needs no change for it ([ADR 325](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).[^POS-98237]

[^POS-36316]: **POS-36316.** `orm init` must contain nothing that differs by database, and get it from the facade of the database. *Applies to:* The contract source to begin with, `db.ts`, the example of an environment file, the text of the short reference, the drivers and the check of the server's version. The one exception is Prisma's list of facades, which has what the command needs to know before the installation, such as the name of a facade and its drivers. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-installs-the-facade-before-it-writes-the-projects-files)
[^POS-98237]: **POS-98237.** A facade must be able to support `orm init` without a change to the command. *Applies to:* Every facade that can create a client, whoever has written it.

Prisma keeps a short list of facades for which it vouches, and these have short names such as `postgres`.[^POS-25946] Any other can be given by the full name of its package, which has to carry the keyword `prisma-orm-extension`.[^POS-97499] So a wrong guess doesn't install something that has nothing to do with Prisma ORM ([Setting up a project](command-line/setting-up-a-project.md)).

[^POS-25946]: **POS-25946.** Facades for which Prisma vouches must have a short name, and any other is given to `orm init` by the full name of its package. *Applies to:* The flag `--target` of `orm init`, and the choice that the command offers. It doesn't matter who has written a facade on the list. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-accepts-a-facade-outside-prismas-list-only-with-the-keyword-prisma-orm-extension)
[^POS-97499]: **POS-97499.** `orm init` must refuse a facade that isn't on Prisma's list unless its package has the keyword `prisma-orm-extension`. *Applies to:* Every facade that isn't on the list, before it is installed. If the package is there already, the command reads the keywords of the installed copy. The keyword protects from a mistake and not from an attack, because every package can state it. Without the keyword, a user can still install the facade and write the config by hand. *Why:* [Setting up a project: `orm init` installs the facade before it writes the project's files](command-line/setting-up-a-project.md#orm-init-installs-the-facade-before-it-writes-the-projects-files), [Setting up a project: `orm init` accepts a facade outside Prisma's list only with the keyword `prisma-orm-extension`](command-line/setting-up-a-project.md#orm-init-accepts-a-facade-outside-prismas-list-only-with-the-keyword-prisma-orm-extension)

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

[^POS-39774]: **POS-39774.** A command must take the facade and the extensions only from the config: no flag adds one, and none is used just because it is installed. *Applies to:* Every command that works with a config. `orm init`, which writes the config, gets the facade from the user.

What differs from one run to the next can be given as a flag, above all another database, with `--db`. If a flag and the config both set something, the flag counts.[^POS-40420] If neither does, the default applies.

[^POS-40420]: **POS-40420.** If a flag and the config both set something, the flag must count, and if neither does, the default. *Applies to:* Every setting that can be given in both, such as the address of the database.

A command looks for the config in the folder in which it is started, and not in the folders above it.[^POS-20964] With `--config`, or the environment variable `PRISMA_CONFIG`, it takes another file. Paths in the config start from the folder of the config, wherever the command is run.[^POS-34271]

[^POS-20964]: **POS-20964.** A command must look for the config only in the folder in which it is started, and not in the folders above it. *Applies to:* Every command, unless `--config` or, without this flag, the environment variable `PRISMA_CONFIG` names another file.
[^POS-34271]: **POS-34271.** Paths in the config must start from the folder of the config, and not from the folder in which the command is run. *Applies to:* Every relative path in the config, such as those of the contract source, of the emitted files and of the migrations. A path in a flag starts from the folder in which the command is run.

The commands don't load a `.env` file by themselves.[^POS-69235] The config is code, so it can do this, as the first line of the example does.

[^POS-69235]: **POS-69235.** The commands must not load a `.env` file by themselves. *Applies to:* Every command. The config is code, so it can load one.

The config also lets the commands work with any database. They contain no code for PostgreSQL, and call what the packages in the config bring.[^POS-11368] A *[family](../glossary.md#family)* of databases, such as SQL, may lack something that only certain commands need, such as a way to write a contract from an existing database. The command then says which ability is missing ([ADR 207](../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).[^POS-22999]

[^POS-11368]: **POS-11368.** The commands must contain no code for a family or a database, and call what the packages in the config bring. *Applies to:* Every command. So their code imports nothing from a family, a target or the runtime. The one place that names databases is the list from which `orm init` offers a choice. *Why:* [Writing a command](command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config), [Where the code of Prisma ORM stands](packages-and-layering/where-the-code-stands.md#the-framework-has-four-layers-from-the-types-of-a-contract-out-to-the-commands)
[^POS-22999]: **POS-22999.** What makes sense only for some families must be an optional interface, and the commands must ask whether it is there, and never which family they have. *Applies to:* Every command, for example `contract infer`. If the interface is missing, the error names what is missing, and not the family. *Why:* [Writing a command](command-line/writing-a-command.md#commands-reach-database-specific-code-only-through-the-packages-in-the-config), [Target descriptor, adapter and driver in detail](databases/parts.md#some-commands-such-as-contract-infer-work-only-with-some-families)

The developer now removes `nickname` from the model, and runs `prisma contract emit`. This command turns the contract source into `contract.json`, and needs no database.[^POS-54679] The commands that plan migrations or change a database don't read the source again. They work from `contract.json` ([From a source to the files](data-contract/emitting.md)).[^POS-26203]

[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Applies to:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Errors](errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)
[^POS-26203]: **POS-26203.** Tools must read `contract.json` without running code of the application, also if the source is in TypeScript. *Applies to:* The commands that plan migrations, or that change or check a database, such as `db update` and `db verify`, and Studio and hosted services. `contract emit` and `contract print` read the source, because this is their task. *Why:* [Data contract](data-contract.md#tools-read-contractjson-without-running-any-code-of-the-application), [Structures that recur in the code](packages-and-layering/recurring-structures.md#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory)

## Every question of a command can also be answered with a flag

A command may ask if its input comes from a terminal and it isn't running in CI.[^POS-36311] The flags `--interactive` and `--no-interactive` override this. In all other cases, it doesn't wait for an answer that can't come. If it needs one, it stops with an *error*, which on this page means what keeps a command from doing its work.[^POS-70180] The error lists the flags that would have answered.[^POS-22871]

[^POS-36311]: **POS-36311.** A command may ask a question only if its input comes from a terminal and it isn't running in CI. *Applies to:* Every command. `--interactive` and `--no-interactive` override this. Whether the output goes to a terminal plays no part. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-70180]: **POS-70180.** If a command needs an answer and nobody can give it, it must stop with an error, and never wait. *Applies to:* Every command, for example in CI, or if an agent has closed its input. It exits with `2`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-22871]: **POS-22871.** If a command stops because it can't ask, its error must list the flags that would have answered. *Applies to:* Every command, also if the question is about a loss of data.

A command that could only be answered in a terminal would be broken for a script and for an agent. So a new question needs its flag in the same change ([Writing a command](command-line/writing-a-command.md)).[^POS-34459]

[^POS-34459]: **POS-34459.** Every question of a command must also have a flag that answers it, added in the same change. *Applies to:* Every command, because a script and an agent can't answer a question. *Why:* [Writing a command](command-line/writing-a-command.md), [Writing a command: A command asks through the shared prompt, and each question has a flag](command-line/writing-a-command.md#a-command-asks-through-the-shared-prompt-and-each-question-has-a-flag)

`--yes` accepts the default of each question that has one.[^POS-89215] `orm init`, for example, proposes a place for the contract source, and `--yes` takes it.

[^POS-89215]: **POS-89215.** `--yes` must accept the default of each question that has one, and answer no other question. *Applies to:* Every command. A question about consent has no default. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [Writing a command](command-line/writing-a-command.md#a-command-asks-through-the-shared-prompt-and-each-question-has-a-flag)

The developer has emitted the new contract, and now runs `prisma db update`. This command compares the development database with `contract.json`, and changes its schema directly, without a migration. It can ask, because it runs in a terminal.

## Users consent to each specific data loss, never with `--yes`

The new contract no longer has the field `nickname`. So `db update` would drop the column, and everything in it would be gone. For such a step, the command needs the user's consent to exactly this loss.[^POS-10944][^POS-56725] Either the question names what would be lost, or the flag does:

[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)
[^POS-56725]: **POS-56725.** Consent to a loss of data must be consent to exactly this loss, which the question or the flag names. *Applies to:* `db update` and `migration plan`. With the name of a namespace that the contract no longer has, `--delete` covers all its models, but not a table there that no contract describes. A program that calls the control client can accept every loss in advance. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)

- **In the terminal,** the command says that dropping the column would lose the values of the field `User.nickname`. The developer types `delete`.
- **In advance,** the user passes `--delete User.nickname`.

If the team had only wanted another name for the field, the answer would be `rename User.nickname:User.handle`, or the flag `--rename` with the same names, and the values would stay. If several things would be lost, there are several questions.[^POS-18522] Only for a *namespace* that the contract no longer has, on PostgreSQL a schema, one `--delete` with its name covers all its models. The names are normally those of the contract, because the team has written these.[^POS-35674] If the command doesn't know the contract from before the change, or no model describes the data, it uses the names in the database.

[^POS-18522]: **POS-18522.** If several things would be lost, and no flag has answered for them, the command must ask about each of them. *Applies to:* `migration plan`, and `db update` on a database with the level `with-consent` for `dataLoss`, which is the default. There is a question for each model or variant, each field, also of a value object, each enum value, and each thing in the database that no model describes. The models of a namespace that the contract no longer has can be answered together. Under the level `permitted`, `db update` doesn't ask, and under `forbidden` it refuses. A dry run asks nothing, and only lists the questions. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)
[^POS-35674]: **POS-35674.** Questions about a loss, and the flags that answer them, must use the names of the contract and not those of the database. *Applies to:* `db update` and `migration plan`. If the command doesn't know the contract from before the change, or no model describes the data, it uses the names in the database.

`--yes` answers none of these questions.[^POS-23148] Agents and scripts often pass it so that nothing holds up a long run. They mean "don't stop for questions", and not "you may destroy something". So such a question has no default that `--yes` could accept, and there is no flag that consents to whatever may be lost.[^POS-71024] It would also cover losses that the user hasn't seen.

[^POS-23148]: **POS-23148.** `--yes` must never consent to a loss of data, a change of access or the replacement of files. *Applies to:* Every command. Agents and scripts pass this flag so that nothing holds up a long run, and not to permit a loss. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-asks-for-consent-before-it-replaces-the-config-contract-source-dbts-or-short-reference), [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-71024]: **POS-71024.** No command may have a flag that consents to whatever may be at stake, such as a `--force`. *Applies to:* Every command. `db sign` has a flag `--force`, but it consents to no loss. The control client can be told in advance to accept every loss. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)

`migration plan` asks in the same way, before it writes a migration.[^POS-70927] If the type of a field changes and values could be lost, `--convert` is a further answer: the author then writes the conversion in the migration.[^POS-70363] `db update` also asks before it changes who can read or write a model's data, and `--allow User` consents to one such change[^POS-21214] ([ADR 348](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line,%20not%20in%20the%20contract.md)).

[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)
[^POS-70363]: **POS-70363.** `--backfill`, and `--convert` for a field, may be accepted only by `migration plan`. *Applies to:* Every target that plans them. `db update` refuses both, because they need a query in a file. It accepts `--convert` for a variant. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-21214]: **POS-21214.** Each `--allow` must consent to a single change of who can read or write the data of the model that it names. *Applies to:* `db update`, the only command that takes this flag. If two changes concern one model, the flag is needed twice. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)

**Typing a name is the second form of consent.** It is for a command with a single thing at stake.[^POS-26728] If `orm init` would replace the config, the contract source, `db.ts` or the short reference of a project, the user types the name of the project's folder, or a script passes it with `--confirm`[^POS-81420] ([when this flag counts](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)). `contract infer`, which writes a contract source from an existing database, asks for the path of the file before it replaces one, unless this is still the one from `orm init`.[^POS-11215] A "yes" would also fit in the wrong folder.

[^POS-26728]: **POS-26728.** A command with a single thing at stake must have the user type its name, or take the name with `--confirm`. *Applies to:* Such as `orm init`, if files of the project would be replaced, and `contract infer`, unless the file is unchanged since `orm init`. Where the plan of a command may lose several things, as in `migration plan` and `db update`, each has a question and a flag of its own. `db sign` replaces a signature without asking, because it checks the schema first. `contract print --output`, and `orm init` for `.env.example`, only warn. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)
[^POS-81420]: **POS-81420.** Before `orm init` replaces the config, the contract source, `db.ts` or the short reference, the user must type the name of the project's folder, or a script must pass it with `--confirm`. *Applies to:* Every run in a project that has one of these files. `--yes` isn't enough. The settings for TypeScript and Git, `package.json` and `.env.example` need no consent. *Why:* [Setting up a project: `orm init` installs the facade before it writes the project's files](command-line/setting-up-a-project.md#orm-init-installs-the-facade-before-it-writes-the-projects-files), [Setting up a project: `orm init` asks for consent before it replaces the config, contract source, `db.ts` or short reference](command-line/setting-up-a-project.md#orm-init-asks-for-consent-before-it-replaces-the-config-contract-source-dbts-or-short-reference)
[^POS-11215]: **POS-11215.** Before `contract infer` replaces a contract source, the user must type the path of the file, or a script must pass it with `--confirm`. *Applies to:* Every file at the place to which the command writes, unless it is still unchanged as `orm init` has written it. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)

With both forms, the question says what would happen. If the command can't say it, it fails.[^POS-60019] A `--delete` that matches nothing is an error, too.[^POS-47219] In a script, `--delete User.nickname` therefore fails the second time, when the field is gone, because the consent was meant for one run.[^POS-32735]

[^POS-60019]: **POS-60019.** A question about consent must say what would be lost or replaced, and a command that can't say it must fail and not ask. *Applies to:* Every such question: item by item, or in clear words, such as "this will overwrite all generated files". *Why:* [Writing a command](command-line/writing-a-command.md#a-command-asks-for-consent-before-it-loses-data-or-changes-who-can-access-it)
[^POS-47219]: **POS-47219.** A consent that fits nothing in the plan must make the command fail before it writes or changes anything. *Applies to:* `--delete` in `migration plan` and `db update`, and `--allow` in `db update`, on every target.
[^POS-32735]: **POS-32735.** Consent to a loss must count for one run only. *Applies to:* `--delete`, `--rename`, `--convert` and `--allow`. So a script that passes the same `--delete` or `--rename` again fails when the old name is gone.

`db migrate`, which runs migrations, asks nothing.[^POS-69727] The questions about losses were answered when `migration plan` wrote the migration, and the place to approve it is the review. If somebody has written a loss into a migration by hand, the review has to find it. With the *data protection policy* of a database, a team can also decide whether losses are asked about there, forbidden or permitted ([Changing a database](migrations/changing-a-database.md)).[^POS-30974]

[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask.
[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Applies to:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form.

The agent runs `db update` on its own database, but has no terminal. It gets an error with the question and the two flags that answer it, and the column is still there. It can't know whether the nicknames may go, so it asks the person for whom it works. Then it runs `prisma db update --delete User.nickname`.

## Reports go to standard error, and data to standard output

The *report* is for people: headings, progress, a summary, warnings and errors. The *data lines* are for programs: plain text, with a tab between two fields.[^POS-11276][^POS-27591] `prisma migration list | cut -f2` thus gives the names of the migrations and nothing else.

[^POS-11276]: **POS-11276.** A command must write its report for people to standard error, and its data to standard output. *Applies to:* Every command. The data are the data lines, or the whole document that a command such as `contract print` prints in their place, or with `--json` the JSON document. Help and the version are data, too, if the user has requested them. Nothing else goes to standard output, and data never goes to standard error. *Why:* [Writing a command: The reports of all commands have the same tone, symbols, colors and levels of detail](command-line/writing-a-command.md#the-reports-of-all-commands-have-the-same-tone-symbols-colors-and-levels-of-detail), [Writing a command: Each command defines its output for a pipe and for `--json`](command-line/writing-a-command.md#each-command-defines-its-output-for-a-pipe-and-for---json)
[^POS-27591]: **POS-27591.** Without `--json`, a command must write its result as lines of plain text, with a tab between two fields. *Applies to:* Every command that has data lines. A few print a whole document instead, such as `contract print`, and others have no data lines, such as `db verify`. If both outputs go to the same terminal, the lines are left out. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-a-command-prints-one-tab-separated-line-for-each-result)

Some commands have no data lines. The result of `db verify`, for example, is its exit code. The help that somebody requests with `--help` is data. If a command shows help because of a mistyped flag, it is part of the error.[^POS-39732]

[^POS-39732]: **POS-39732.** Help that the user has requested must go to standard output, and help that a command shows because of a mistake to standard error. *Applies to:* Every command and `--help`. The same applies to the version that somebody requests with `--version`.

If both outputs go to the same terminal, the data lines are left out, so that nobody reads the result twice.[^POS-61117] Apart from this, only flags decide in which form a command writes.[^POS-49680] It doesn't change to another form because its output goes into a pipe.

[^POS-61117]: **POS-61117.** If both outputs go to the same terminal, a command must leave out its data lines, because the report already shows the result. *Applies to:* Every command with data lines, without `--json`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-a-command-prints-one-tab-separated-line-for-each-result)
[^POS-49680]: **POS-49680.** Only flags may decide in which form a command writes its result, and a pipe must not switch it to another one, such as JSON. *Applies to:* Every command. The one exception is that the data lines are left out if both outputs go to the same terminal. Colors and progress indicators do depend on the terminal. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-a-command-prints-one-tab-separated-line-for-each-result)

Scripts depend on the data lines, so a new field is added only at the end of a line ([What a script can rely on](command-line/what-a-script-can-rely-on.md)).[^POS-95411]

[^POS-95411]: **POS-95411.** The fields of a data line must keep their order and meaning, and a new one must be added at the end. *Applies to:* Every command with data lines that is Generally Available, within a major version. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-a-command-prints-one-tab-separated-line-for-each-result)

The report shows paths from the current folder, and never passwords.[^POS-55797][^POS-97948] Color and progress indicators, such as spinners, are for terminals.[^POS-83663] A banner appears only in `orm init`, where a user meets Prisma ORM for the first time.[^POS-17449]

[^POS-55797]: **POS-55797.** Paths in the output of a command must start from the folder in which it was run. *Applies to:* The data lines, and normally the report. In the report, the steps of `contract print`, the notice on telemetry and the file that `prisma telemetry status` names are exceptions. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-a-command-prints-one-tab-separated-line-for-each-result), [Writing a command](command-line/writing-a-command.md#the-reports-of-all-commands-have-the-same-tone-symbols-colors-and-levels-of-detail)
[^POS-97948]: **POS-97948.** A command must never show a password or another secret. *Applies to:* Every output of a command. The address of a database is shown without its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed. *Why:* [Writing a command](command-line/writing-a-command.md#the-reports-of-all-commands-have-the-same-tone-symbols-colors-and-levels-of-detail), [Errors](errors.md#meta-is-safe-to-log-but-cause-and-detail-arent-always)
[^POS-83663]: **POS-83663.** A command must leave out colors and progress indicators outside a terminal and in CI. *Applies to:* The report of every command. The user can force colors with `--color`, and switch them off with `NO_COLOR`. With `--json` or `--quiet`, there is no progress in a terminal either. *Why:* [Writing a command](command-line/writing-a-command.md#the-reports-of-all-commands-have-the-same-tone-symbols-colors-and-levels-of-detail)
[^POS-17449]: **POS-17449.** Only `orm init` may show a banner. *Applies to:* Every command. *Why:* [Writing a command](command-line/writing-a-command.md#the-reports-of-all-commands-have-the-same-tone-symbols-colors-and-levels-of-detail)

## With `--json`, a command prints one document with a published schema

The agent has run `prisma db update --json`, and standard output then has a single JSON document.[^POS-85162] This is what it got before it had an answer, without some of the fields:

[^POS-85162]: **POS-85162.** With `--json`, a command must print a single JSON document, and nothing else, on standard output. *Applies to:* Every command, whether the output is a terminal or not. `--quiet` and `--verbose` don't change the document, and no progress is shown. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result)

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

[^POS-93741]: **POS-93741.** The fields around the result in the JSON document must be the same for all commands. *Applies to:* Every command with `--json`: `formatVersion`, `ok`, `commandId`, `exitCode`, `result` or `error`, `diagnostics` and `nextActions`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result)
[^POS-33773]: **POS-33773.** `ok` must say whether a command or a call could do its work, and not whether it has found what one would like. *Applies to:* The JSON document of every command, and the results of the control client. If a check has found a problem, `ok` is `true`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result), [Errors](errors.md#db-verify-reports-a-difference-as-a-finding-and-not-as-an-error)
[^POS-29934]: **POS-29934.** The JSON document must have a `result` if `ok` is `true`, and an `error` if it is `false`. *Applies to:* Every command with `--json`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result)
[^POS-92937]: **POS-92937.** The form of each command's result must be published as a JSON Schema in the package `@prisma/orm-toolchain`. *Applies to:* The `result` of every command with `--json`, as `cli/<command>-output.schema.json`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result)

A result has data and no sentences.[^POS-86652] The same thing has the same name in all results:[^POS-19539] a migration has `dirName`, `from` and `to`, whether `migration list` shows it or `db migrate` has run it.

[^POS-86652]: **POS-86652.** A command's result in JSON must have only data: no sentences, no times that the command took, nothing that the user has typed, and no `ok` of its own. *Applies to:* The `result` of every command. The text for people stands in the entries of `diagnostics`, in `error` and in `nextActions`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result)
[^POS-19539]: **POS-19539.** The same thing must have the same name in the results of all commands. *Applies to:* Every `result` in JSON. A contract space is `spaceId`, a migration has `dirName`, `from` and `to`, and a path is named as a path. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result), [Writing a command](command-line/writing-a-command.md#each-command-defines-its-output-for-a-pipe-and-for---json)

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

[^POS-49472]: **POS-49472.** Exit code `0` must mean that the command has done its work and has found no problem. *Applies to:* Every command. There may be warnings.
[^POS-96609]: **POS-96609.** Exit code `1` must mean that there is a bug in Prisma ORM. *Applies to:* Every command.
[^POS-83095]: **POS-83095.** Exit code `2` must mean that the command couldn't do its work, because something about the call or its conditions has to change. *Applies to:* Every command, for example if a flag is wrong, consent is missing, a name that the user has to type is mistyped, or the database can't be reached. It never stands for what a command was asked to look for. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)
[^POS-22212]: **POS-22212.** Exit code `3` must mean that the user has declined or cancelled a question. *Applies to:* Every command that asks, also if the user presses Ctrl+C at the question. If "no" is an answer with which the command goes on, as when `orm init` asks whether to keep a Prisma 7 schema, the question isn't declined. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)
[^POS-85044]: **POS-85044.** An exit code from `4` to `99` must mean that the command has done its work and has found a problem that it was to look for. *Applies to:* Every command whose job includes a check, such as `db verify` and `migration check`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)
[^POS-47716]: **POS-47716.** A command must declare its exit codes from `4` to `99` in its definition, and explain them in its help or in the README. *Applies to:* Every command that has one. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-claims-an-exit-code-of-its-own-only-if-a-script-would-act-differently-on-it)
[^POS-41413]: **POS-41413.** If a signal ends a command, its exit code must follow the convention of Unix: `130` after Ctrl+C, and `143` if the system or another program terminates it. *Applies to:* Every command while it is working. Ctrl+C at a question gives `3`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)

For production, the developer has planned a migration with `migration plan`, and has consented to the same loss there. The team has reviewed it, and the pipeline has run it with `prisma db migrate --to production`. Here, `production` is a *[ref](../glossary.md#ref-contract-ref)*: a file in the repository that says which contract the production database should satisfy. Some weeks later, somebody drops an index in production by hand. The next deploy has no migration to run, so `db migrate` changes nothing. After it, the pipeline runs `prisma db verify`, which compares the database with the contract. It finds that the index is missing, and exits with `4`, and the pipeline stops.

What a command was asked to look for and has found is called a *finding*.[^POS-17716] It is no error, because `db verify` has done exactly its work. In the JSON, `ok` is therefore `true`, and the finding stands in the list `diagnostics`, with a code of its own.[^POS-38347] If the database can't be reached, `db verify` has learned nothing about it, and exits with `2`. With one number for both, a pipeline would take a wrong password for a missing index.

[^POS-17716]: **POS-17716.** What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error. *Applies to:* Every command whose job includes a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md), [Writing a command](command-line/writing-a-command.md#a-command-claims-an-exit-code-of-its-own-only-if-a-script-would-act-differently-on-it), [Errors: Prisma ORM has errors with a code, errors from a SQL database, and errors that report a bug](errors.md#prisma-orm-has-errors-with-a-code-errors-from-a-sql-database-and-errors-that-report-a-bug), [Errors: `db verify` reports a difference as a finding, and not as an error](errors.md#db-verify-reports-a-difference-as-a-finding-and-not-as-an-error)
[^POS-38347]: **POS-38347.** In JSON, findings must stand in the list `diagnostics`, each with a code. *Applies to:* Every command whose job includes a check. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result), [Errors](errors.md#db-verify-reports-a-difference-as-a-finding-and-not-as-an-error)

`4` means something else for `migration check` than for `db verify`.[^POS-43292] Whoever has to tell two errors or two findings apart compares their codes, such as `CLI.CONSENT_REQUIRED`.[^POS-96068]

[^POS-43292]: **POS-43292.** The same exit code from `4` to `99` may mean something else for another command. *Applies to:* Every command. A script reads the number together with the command that it has run.
[^POS-96068]: **POS-96068.** A program that has to tell two errors or two findings apart must compare their codes, and not the text or the exit code. *Applies to:* Every script, pipeline, agent and application that handles errors of Prisma ORM. If several failures share a code, a field in `meta`, such as `problem`, may tell them apart. For an error that a SQL database reports for a query, the application compares `sqlState` and the name of the constraint. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem), [Errors](errors.md#programs-compare-an-errors-code-and-never-its-text), [The fields of an error](errors/fields.md#only-code-and-message-are-always-there)

## An error says why it happened and what the user can do next

The report has a line with the code and what went wrong, then the cause, and then one line for each possible next step.[^POS-31886] In JSON, the steps are the list `nextActions`. In the example, each step is a choice that only the user can make. If a command helps, it stands in a field of its own, so that a program finds it.[^POS-89214] A finding gives its next steps in the same form.[^POS-36863] If `db verify` meets a database that was never *[signed](../glossary.md#contract-signature)*, which means that it doesn't record which contract it satisfies, the step is this one:

[^POS-31886]: **POS-31886.** The report of an error must have a line with the code and what went wrong, then the cause, and then a line for each possible next step. *Applies to:* Every command. The cause and the next steps are there if the error has them.
[^POS-89214]: **POS-89214.** Each next step of an error must be data, with its kind, and with a command or an address in a field of its own. *Applies to:* Every error with a code and every finding, so that a program needn't take a sentence apart. *Why:* [Errors](errors.md#an-error-with-a-code-can-also-give-the-cause-and-the-next-steps)
[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Applies to:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-the-same-envelope-around-its-result), [Errors](errors.md#db-verify-reports-a-difference-as-a-finding-and-not-as-an-error), [The fields of an error](errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out)

```json
{ "kind": "run-command", "label": "Sign the database", "command": "prisma db sign --db <url>" }
```

What only the user can know is left open in angle brackets.[^POS-13414] This includes the address of a database, because it can contain a password. [Errors](errors.md) explains what else an error contains, and what it may advise.

[^POS-13414]: **POS-13414.** In a command that a next step gives, what only the user can supply must be left open in angle brackets, and the rest must be ready to run. *Applies to:* Every error and finding. The address of a database is left open, too, because it can contain a password. *Why:* [Errors](errors.md#an-error-with-a-code-can-also-give-the-cause-and-the-next-steps), [The fields of an error](errors/fields.md#the-kind-of-a-next-step-says-what-the-reader-has-to-do)

## A TypeScript program can call the functions behind the commands

These functions belong to the *control client*. A build tool, a script in a pipeline or the author of an extension can initialize a database with it, update, migrate, sign and verify it.[^POS-82343] Such programs should prefer it to starting a command and parsing what this prints:[^POS-74464] it is faster, and gives typed results ([an example](command-line/what-a-script-can-rely-on.md#a-typescript-program-updates-a-database-with-the-control-client)). The client also emits a contract, but only as text.[^POS-92493] A tool that needs the files runs `prisma contract emit`. An operation that fails returns an error with the same fields as in the JSON.[^POS-71379] If the client can't connect, or was given no driver, it throws the error. To plan a migration or to change a ref, there are only the commands.[^POS-67881]

[^POS-82343]: **POS-82343.** A program must be able to initialize, update, migrate, sign and verify a database with the control client, without starting a command. *Applies to:* Programs in TypeScript, such as a build tool or a script in a pipeline.
[^POS-74464]: **POS-74464.** A program should use the control client, and not start a command and parse what this prints. *Applies to:* Programs in TypeScript, for what the client can do. A tool that needs the emitted files runs `prisma contract emit`.
[^POS-92493]: **POS-92493.** The control client emits a contract only as text, and writes no files for it. *Applies to:* The control client. A tool that needs the files runs `prisma contract emit`.
[^POS-71379]: **POS-71379.** If an operation of the control client that changes a database fails, it must return its error in a result, and not throw it. *Applies to:* `migrate`, `dbInit`, `dbUpdate` and `dbSign`. `connect()` throws if the database can't be reached, and a missing driver and a bug in Prisma ORM are thrown, too. *Why:* [Errors](errors.md#queries-throw-their-errors-and-migrate-and-dbupdate-return-theirs-in-a-result)
[^POS-67881]: **POS-67881.** The control client can't plan a migration or change a ref: a program needs the commands for this. *Applies to:* The control client. The commands are `migration plan` and `migration new`, and for a ref `migration ref` and those that move one after they have run, such as `db migrate`. A person can also edit the policies in the file of a ref by hand.

A command adds what belongs to a command line: it reads the config and the files, asks, prints, and sets the exit code.[^POS-63442] The program passes the packages for its database and the contract directly, and does the rest itself if it needs it.

[^POS-63442]: **POS-63442.** Reading the config, asking, printing and setting the exit code must be left to the command, and not be done by the control client. *Applies to:* Every operation that both can do. A program passes the packages for its database and the contract to the client directly.

An update that would lose data needs consent here, too. The client hands the questions, such as the one about `User.nickname`, to a function of the program.[^POS-98101] This function answers them, or stops the update. Unlike a command, the client can also be told in advance to accept every loss, with `acceptDataLoss: true`, and every change of access, with `acceptAccessChanges: true`.[^POS-52968] If the policy of the database forbids such a step, neither permits it.[^POS-67184]

[^POS-98101]: **POS-98101.** The control client must hand each question about a loss of data or a change of access to a function of the program, which answers it or stops the update. *Applies to:* `dbUpdate`, if an update is carried out, for each question that is still open. A question is answered already if the program has passed a statement for it in `statements`, or has accepted every loss or every change of access in advance. Under the level `permitted`, there is no question, and under `forbidden`, the update fails. If no question is open, the function gets an empty list. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#a-typescript-program-updates-a-database-with-the-control-client)
[^POS-52968]: **POS-52968.** A program may accept every loss of an update in advance with `acceptDataLoss: true`, and every change of access with `acceptAccessChanges: true`. *Applies to:* `dbUpdate` of the control client. No command has such a flag.
[^POS-67184]: **POS-67184.** If the data protection policy of a database forbids a loss of data or a change of access, neither `acceptDataLoss` nor `acceptAccessChanges` may permit it. *Applies to:* `dbUpdate` of the control client. The flags of `db update` don't permit it either.

## The commands neither run the application's queries nor install packages themselves

The application's queries are run by the runtime, and the *[adapter](../glossary.md#adapter)* of a database writes them in its SQL dialect, or on MongoDB as commands ([Databases](databases.md)).[^POS-81790][^POS-25954] Packages are installed by the project's own package manager, such as npm or pnpm, which `orm init` calls.[^POS-37038]

[^POS-25954]: **POS-25954.** The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter. *Applies to:* Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it. *Why:* [Databases](databases.md), [Databases: A database target consists of a target descriptor, an adapter and a driver](databases.md#a-database-target-consists-of-a-target-descriptor-an-adapter-and-a-driver), [Databases: The adapter turns each plan into exactly one statement](databases.md#the-adapter-turns-each-plan-into-exactly-one-statement), [Queries](queries.md#a-plan-describes-exactly-one-statement-and-can-be-read-before-it-runs), [The ORM client](queries/orm-client.md#the-orm-client), [Plans, and new ways to write a query](queries/plans.md), [Plans, and new ways to write a query: A new way to write queries is free in its form, but its plans follow the rules of all plans](queries/plans.md#a-new-way-to-write-queries-is-free-in-its-form-but-its-plans-follow-the-rules-of-all-plans), [Runtime and middleware](runtime-and-middleware.md#the-runtime-takes-each-plan-through-the-same-steps-and-sends-at-most-one-statement-for-it)
[^POS-37038]: **POS-37038.** Prisma ORM must leave every installation to the project's own package manager. *Applies to:* Every command. Only `orm init` installs packages, and calls the package manager for it.

If the package manager reports a failure, the installation has failed.[^POS-53864] Prisma ORM doesn't try again with a check switched off, approve a script that the package manager has stopped, or take another package manager.[^POS-93682] To do so, Prisma ORM would have to know better than the package manager why the installation failed, and whether this matters for the project. Before it installs, `orm init` may write a setting that Prisma's own packages need.[^POS-10562] It never allows a package's script to run in this way, and says what it has written[^POS-73886][^POS-31791] ([ADR 323](../../architecture%20docs/adrs/ADR%20323%20-%20Prisma%208%20is%20not%20a%20package%20manager%20and%20does%20not%20second-guess%20one.md), [ADR 352](../../architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)).

[^POS-53864]: **POS-53864.** If the package manager reports a failure, Prisma ORM must report the installation as failed. *Applies to:* Every installation, even if the files of the packages are there.
[^POS-93682]: **POS-93682.** After a failed installation, Prisma ORM must not try again with a check switched off, approve a script that the package manager has stopped, or take another package manager. *Applies to:* Every installation, also in `orm init`. *Why:* [Setting up a project](command-line/setting-up-a-project.md#if-orm-init-fails-it-says-what-it-has-already-changed)
[^POS-10562]: **POS-10562.** Only `orm init` may write a setting of the package manager, and only one that Prisma's own packages need. *Applies to:* Every command. It writes the setting before the installation, and never as an answer to a failure, and keeps every choice that the project has already made. So far, there is one setting, for esbuild with pnpm from version 11 on. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-tells-pnpm-to-skip-the-install-script-of-esbuild)
[^POS-73886]: **POS-73886.** `orm init` must never write that a package's install script may run, but only that it is skipped. *Applies to:* Every setting of the package manager that `orm init` writes, and only for a package that Prisma brings and that we have tested without its script. Whether to allow a script is for the owner of the project to decide. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-tells-pnpm-to-skip-the-install-script-of-esbuild)
[^POS-31791]: **POS-31791.** `orm init` must say which setting of the package manager it has written, and how to change it. *Applies to:* Every such setting. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-tells-pnpm-to-skip-the-install-script-of-esbuild)

No command creates a second database to try a migration in.[^POS-46342] To plan one, `migration plan` needs none, because the contracts in the repository already say which schema a migration leads to. The commands don't include a service that tries out migrations before a deploy.[^POS-43763] That is a task for an extension or for the support for a database[^POS-40453] ([Migrations](migrations.md#prisma-orm-reports-a-mistake-as-early-as-it-can-and-says-what-to-do-next)).

[^POS-46342]: **POS-46342.** No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out. *Applies to:* Every command and every target. Users may run `db migrate` against a copy of a database that they have made themselves. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database)
[^POS-43763]: **POS-43763.** Neither the command line nor Prisma ORM may provide a preflight service, which evaluates before a deploy whether an operation of a migration would fail. *Applies to:* Every target. `db migrate --dry-run` is no preflight service: of the possible failures, it shows only what the run would refuse before its first operation.
[^POS-40453]: **POS-40453.** Only an extension or the support for a database may provide a service that tries out migrations before a deploy. *Applies to:* Every target. Prisma ORM hands the migration to such a service, and has none itself.

## The commands send anonymous telemetry, which each user can switch off

We want to know how many people use Prisma ORM, with which databases and extensions, and how much of the work is done by agents. So a command sends Prisma its name, the names of its flags, the database and the extensions in the config, the operating system, versions, and the coding agent, if there is one.[^POS-61510] It sends no values of flags, no paths, nothing from the project's code or contract, and not whether the command succeeded.[^POS-85758][^POS-87155][^POS-69026][^POS-72657] Of the agent's last command, Prisma thus learns `db update` and `delete`, but not `User.nickname`. The pipeline reports nothing.[^POS-32656]

[^POS-61510]: **POS-61510.** A report to Prisma must contain nothing but the command, the names of its flags, versions of the tools in use, the system, the kind of database and information on the extensions in the config, the coding agent, and the number of the installation. *Applies to:* Every command. The versions are those of Prisma ORM, the JavaScript runtime, the package manager and TypeScript, and the system is the operating system and the kind of processor. The server adds the time when the report arrives. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-85758]: **POS-85758.** A report to Prisma must never contain the values of flags or other inputs of a command. *Applies to:* Every report. The names of the flags are in it. *Why:* [Telemetry](command-line/telemetry.md), [Telemetry: A report contains the names of flags, and never their values](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-87155]: **POS-87155.** A report to Prisma must contain nothing of the source code, the contract or the migrations of a project. *Applies to:* Every report. From the config, it has only the kind of database, such as `postgres`, and information on the extensions, and not the name or the address of the database. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-69026]: **POS-69026.** A report to Prisma must contain no paths, no user name and no address of the computer. *Applies to:* Every report. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-72657]: **POS-72657.** A report to Prisma must not say whether the command succeeded, or how long it took. *Applies to:* Every report, because it is sent when the command starts. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-32656]: **POS-32656.** In CI, the commands must report nothing to Prisma and print no notice about it. *Applies to:* Every command, in the CI services that it recognizes by their environment variables. If a service isn't recognized, `PRISMA_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` helps. A variable that stands only in a `.env` file doesn't count. *Why:* [Telemetry](command-line/telemetry.md#prisma-telemetry-disable-or-an-environment-variable-switches-telemetry-off), [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database)

So that we can count users, the reports of one user on one machine have the same random number.[^POS-21106] It is stored in the user's own config folder, says nothing about the machine, and can be deleted.[^POS-94760][^POS-30975]

[^POS-21106]: **POS-21106.** Each user on a machine must be counted as one installation, whatever number of projects they have there. *Applies to:* Every report. *Why:* [Telemetry](command-line/telemetry.md#each-installation-has-a-random-number-which-says-nothing-about-the-machine)
[^POS-94760]: **POS-94760.** The number of an installation must be random, and never computed from anything on the machine. *Applies to:* Every installation. The command makes the number before the first report, and stores it in a file in the user's own config folder. *Why:* [Telemetry](command-line/telemetry.md#each-installation-has-a-random-number-which-says-nothing-about-the-machine)
[^POS-30975]: **POS-30975.** The number of an installation must change only if the user deletes the file in which it is stored. *Applies to:* Every installation. The commands never change it by themselves, not even if telemetry is switched off and on again. The stored choice stands in the same file, so it is deleted as well. *Why:* [Telemetry](command-line/telemetry.md#each-installation-has-a-random-number-which-says-nothing-about-the-machine)

This is on by default.[^POS-94856] If a command asked for permission first, the runs of agents and scripts, in which nobody answers, would be missing from the numbers.[^POS-93952] Before the first report, the command therefore prints a notice, with the ways to switch the reports off, such as `prisma telemetry disable`.[^POS-43514] A separate process sends the report, so the command doesn't wait for the network, and a failure there can't change its result.[^POS-12393][^POS-71183]

[^POS-94856]: **POS-94856.** Telemetry must be on until the user switches it off. *Applies to:* Every command except those under `prisma telemetry`, outside CI. Whoever said "no" when `orm init` still asked has it switched off. *Why:* [Telemetry](command-line/telemetry.md#telemetry)
[^POS-93952]: **POS-93952.** No command may ask for permission to report usage: a notice must precede the first report in place of a question. *Applies to:* Every command, also `orm init`. *Why:* [Telemetry](command-line/telemetry.md#telemetry-is-on-by-default-and-a-notice-precedes-the-first-report)
[^POS-43514]: **POS-43514.** Before the first report of an installation, the command must print a notice that says that usage is reported, where to read what and why, and how to switch it off. *Applies to:* Every command that reports, also `orm init`. The notice appears again if the number of the installation couldn't be stored or was deleted. Whoever has run `prisma telemetry enable` before the first report gets no notice, because this has stored a number already. The command doesn't check that anybody has seen it. *Why:* [Telemetry](command-line/telemetry.md#telemetry-is-on-by-default-and-a-notice-precedes-the-first-report)
[^POS-12393]: **POS-12393.** A separate process must send the report, and the command must not wait for it. *Applies to:* Every report. *Why:* [Telemetry](command-line/telemetry.md#a-separate-process-sends-the-report-without-delaying-the-command)
[^POS-71183]: **POS-71183.** Whatever goes wrong with a report must change neither the output nor the exit code of the command, and stay invisible to the user. *Applies to:* Every report, for example if there is no network. *Why:* [Telemetry](command-line/telemetry.md#a-separate-process-sends-the-report-without-delaying-the-command)

Each user decides for themselves, and the project's config has no setting for it.[^POS-34458] Otherwise, one member of a team would decide for everybody who works on the repository ([Telemetry](command-line/telemetry.md)).

[^POS-34458]: **POS-34458.** The config of a project must have no setting for telemetry. *Applies to:* Every project, because one member of a team would otherwise decide for all others. Each user decides for themselves. *Why:* [Telemetry](command-line/telemetry.md#prisma-telemetry-disable-or-an-environment-variable-switches-telemetry-off)

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Setting up a project](command-line/setting-up-a-project.md): What `prisma orm init` writes and installs, in which order, what it asks, how a package supports it, what happens if it fails or is run again, and what it does in a project that has used Prisma 6 or 7. For example: the package for the database is installed first, because the project's files come from it. Taking over an existing database belongs to "Migrations".
- [Telemetry](command-line/telemetry.md): What the commands of Prisma ORM report to Prisma and what they don't, when the user is told, how a user switches the reports off, how installations are counted, and why a report can't disturb a command. For example: a report has the names of the flags, and no values. What a running application can report about its queries belongs to "Runtime and middleware".
- [What a script can rely on](command-line/what-a-script-can-rely-on.md): The commands of Prisma ORM as an interface for scripts, pipelines and agents: which data each output receives, the form of the JSON and what a result never contains, exit codes, what stays the same between releases, and the commands in a pipeline. For example: a finding isn't an error, so `ok` is `true` when `db verify` finds a difference. The codes of errors belong to "Errors".
- [Writing a command](command-line/writing-a-command.md): The rules for whoever adds a command to Prisma ORM or changes one: names and flags, questions and consent, the report for people, data for programs, exit codes, the config and the packages that it names, interruption, and commands that are given up. For example: a new question needs a flag in the same change. What a user can expect from the output belongs to "What a script can rely on".

**ADR**

- [ADR 323: Prisma 8 is not a package manager and does not second-guess one](../../architecture%20docs/adrs/ADR%20323%20-%20Prisma%208%20is%20not%20a%20package%20manager%20and%20does%20not%20second-guess%20one.md)
- [ADR 325: `init` gets everything about a database from its facade](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)
- [ADR 352: `init` writes the package manager settings its packages need](../../architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)

**Undivided Page**

- [Prisma 8 CLI Style Guide](../../CLI%20Style%20Guide.md): Decides what all commands have in common: which output goes to stdout and stderr, JSON results, exit codes, flags, questions to the user, consent to destructive changes, error layout and redirects for removed commands. Also explains how `init`, `db verify` and `db sign` run, and how the code for this is built. The part on the code names helpers that were deleted.

**Pages of other subjects that concern this one**

- [ADR 150: Family‑Agnostic CLI and Pack Entry Points](../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md) (Databases): An application names its family, target, adapter and extensions only in `prisma.config.ts`. No flag adds them, and nothing is discovered. The command line imports no code for a family, and calls what the config supplies. Each package has separate entry points: `/control` for tools and `/runtime` for execution. The helper functions that the record names may be out of date.
- [ADR 207: Family-instance capability views for the framework CLI](../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md) (Databases): What only some database families can do, such as inferring a contract, is an optional capability that a family implements, and not part of the interface that all must have. The command line asks through `ControlClient` whether it is there, and never checks which family it has. If it is missing, the error names the capability, not the family. The contract store departs from this in recorded ways.
- [ADR 239: Errors are structural envelopes with dotted namespace codes](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md) (Errors): Every error for users has a code such as `MIGRATION.HASH_MISMATCH`, from a closed list of namespaces, and is recognized by its fields and not its class. It advises by typed `nextActions`, not prose. Problems that a command was asked to find are results with an exit code from 4 to 99, not errors. Bugs throw `InvariantError` and exit 1. A published code is removed only with a record.
- [ADR 329: An application lists the platform packages, and our packages name each other as peers](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md) (Packages and layering): Our packages name each other as peer dependencies, never as ordinary ones, and the application lists them all, so that it has one copy of each. `prisma orm init` writes the lines. An extension names the platform packages, not a facade, except Supabase's. The engine of the `prisma` tool isn't listed. The tool refuses ORM commands if its copy of our packages isn't the application's.

**Pages that aren't binding**

- [Commander.js friction points in `@internal/cli`](../../architecture%20docs/research/commander-friction-points.md): Where did the library Commander.js get in the way of our command line in April 2026, and by which criteria should a replacement be chosen? It has been replaced since, by `@prisma/cli-engine`.
- [CLI](../../architecture%20docs/subsystems/11.%20CLI.md): How is the command line built? Which package holds it and how it reaches users, which commands there are and where their code is, how `init` works inside, what programs can call instead of a command, and which packages it imports.
- [CLI E2E Test Fixture Patterns](../../reference/cli-e2e-test-patterns.md): How to test a command of the CLI: when to run it in the same process and when as a separate one, and how a test gets its own folder with a config and a contract. Most examples use helpers that were deleted. Only the section "In-Process Command Tests" says how it is done today, with `createTestCli`.

<!-- recall:end -->
