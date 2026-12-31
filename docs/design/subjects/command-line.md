---
type: Subject Page
title: "Command line"
description: "How the commands of Prisma ORM are designed, for a person, a script and an agent alike: their names, setting up a project, the config, questions and consent, output, JSON and exit codes. Also how a program does the same work without a command, and what the commands report to Prisma. For example: `--yes` never agrees to a loss of data. Which command to use for a migration belongs to \"Migrations\", and the form of an error to \"Errors\"."
x-presents: [POS-23148]
x-belongs-to: /design/overview.md
---

# Command line

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The commands of Prisma ORM set up a project, make the contract from your models, change the schema of the database and check it. Each of them can do its whole work with nobody there, because agents and scripts use them as well as people: each question can be answered beforehand, and each result and each failure has a fixed form that a program can read. What a command prints in a terminal is made for a person, who needs a clear report.

The commands work on three things. You write your models in the *contract source*, for example a Prisma schema. From it, a command makes the *[contract](../glossary.md#contract)*, the file `contract.json`, which binds your application and its database: the database must have what the contract lists, and your application may use nothing else. Prisma ORM enforces the contract, and `prisma db verify` is the command that checks a database against it. Other commands write and run *[migrations](../glossary.md#migration-noun)*, the versioned changes to a database that you review. The queries of your application aren't run by the commands, but by the *[runtime](runtime-and-middleware.md)*, inside the application.[^POS-81790]

[^POS-81790]: **POS-81790.** No command may run the queries of the application. *Applies to:* Every command. The application's queries are run by the runtime, inside the application. A command does send statements of its own to a database, for example to read its schema or to run a migration.

The commands contain nothing that is particular to one database, and call the *[family](../glossary.md#family)* of your database, which has the code for SQL or for MongoDB, and its *[target](../glossary.md#target)*, which has the code for this one database. Your project's config names both. So if you add a database to Prisma ORM, you get the commands with it.[^POS-70429]

[^POS-70429]: **POS-70429.** Every command must work completely without a person, and serve one who is there all the same. *Applies to:* Every command of Prisma ORM. Developers, scripts and agents use the same commands.

Suppose that you remove the field `nickname` from a model. Your application is on PostgreSQL and has this model:

```prisma
model User {
  id       Int     @id
  email    String  @unique
  nickname String?
}
```

Nobody uses nicknames any more, but the column in the databases still has data. Three users of the commands deal with the change: you in a terminal, a software agent that works on the same project with a development database of its own, and the pipeline that deploys to production.

## A command's name begins with its subject, as in `prisma contract emit`

The name of a command says what it is about, because people and agents choose it by its name and its help: `prisma contract emit` writes the contract, `prisma migration plan` writes a migration, and `prisma db verify` compares a database with the contract.[^POS-85757] The words are separated by spaces, and not by a colon.[^POS-75732] Setting up a project belongs to none of these subjects, and is `prisma orm init`.

[^POS-85757]: **POS-85757.** The name of a command must begin with its subject, followed by what is done or shown. *Applies to:* Every command, such as `contract emit`, `db sign` and `migration graph`. If a subject has something of its own to work on, there is a further word, as in `migration ref set`. Setting up a project belongs to none of these subjects, and is `orm init`. *Why:* [Writing a command](command-line/writing-a-command.md#a-commands-name-begins-with-its-subject-as-in-db-sign-and-a-flag-such-as---json-means-the-same-in-all-commands)
[^POS-75732]: **POS-75732.** The words of a command's name must be separated by spaces, and never by a colon. *Applies to:* Every command. *Why:* [Writing a command](command-line/writing-a-command.md#a-commands-name-begins-with-its-subject-as-in-db-sign-and-a-flag-such-as---json-means-the-same-in-all-commands)

The program `prisma` brings together several of Prisma's tools, and contains all commands of Prisma ORM.[^POS-37876] If one of these is replaced by another, the old one goes on working until the next major version, if it was *Generally Available* ([Versioning](../../oss/versioning.md#what-stays-compatible)).[^POS-79270] Once it is removed, its name gives an error that names the new one, and does nothing else.[^POS-81037][^POS-30558]

[^POS-37876]: **POS-37876.** A program that includes the commands of Prisma ORM must include all of them. *Applies to:* `prisma`, which is developed in another repository and contains several of Prisma's tools, and every other program that includes them. *Why:* [Writing a command](command-line/writing-a-command.md#the-prisma-tool-includes-all-commands-of-prisma-orm-and-their-code-doesnt-depend-on-the-tools-name)
[^POS-79270]: **POS-79270.** A command or a flag must not be removed within a major version, and one that is replaced must go on working until the next major version, marked as deprecated. *Applies to:* Commands and flags that are Generally Available. What was replaced before Prisma 8 was released, such as `migration apply`, only gives an error. *Why:* [Writing a command](command-line/writing-a-command.md#a-removed-command-gives-an-error-that-names-its-replacement)
[^POS-81037]: **POS-81037.** If a command or a flag that was removed has a replacement, the error for the old form must name the new one. *Applies to:* Every command and flag, so that a user or a script gets more than "unknown command". *Why:* [Writing a command](command-line/writing-a-command.md#a-removed-command-gives-an-error-that-names-its-replacement)
[^POS-30558]: **POS-30558.** The error for a removed command must exit with `2` and not run the new command. *Applies to:* Every removed command and flag that has a replacement, because the error is a hint, and not a second name for the same command. *Why:* [Writing a command](command-line/writing-a-command.md#a-removed-command-gives-an-error-that-names-its-replacement)

The change to `User` takes three commands: you will use `contract emit` for the contract, `db update` for the development database, and `migration plan` for production. [The commands for migrations](migrations/commands.md) has an overview of the commands that work on contracts, migrations and databases: what each of them changes, and which one to use when.

## `prisma orm init` installs Prisma ORM in a project, and writes its config and its first models

`prisma orm init` installs the package for the database, its *[facade](../glossary.md#facade)*, such as `@prisma/orm-postgres` for PostgreSQL, with the other packages that it needs. Then it writes a config, a contract source with two models to begin with, and the file that creates the client, and emits the contract.[^POS-32544] You then give the address of your database, and replace the two models with your own.

[^POS-32544]: **POS-32544.** `orm init` must leave a project with all that its developers need to go on: the packages, a config, a contract source, the file that creates the client, and the emitted contract. *Applies to:* Every run of `orm init` that succeeds. The contract source is one with two models to begin with, or the schema of a Prisma 7 project that the team keeps. With `--skip-install`, the command installs nothing and emits no contract, and prints what the user has to run for both. In a Prisma 6 project, it changes nothing unless the user asks for a new project with flags. *Why:* [Setting up a project](command-line/setting-up-a-project.md#setting-up-a-project)

Everything that differs by database comes from the facade, such as the two models to begin with. So if you add a database, you support `orm init` in your own package, and the command needs no change for it ([ADR 325](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).[^POS-36316][^POS-98237]

[^POS-36316]: **POS-36316.** `orm init` must contain nothing that differs by database, and get it from the facade of the database. *Applies to:* The contract source to begin with, `db.ts`, the example of an environment file, the text of the short reference, the drivers and the check of the server's version. The one exception is Prisma's list of facades, which has what the command needs to know before the installation, such as the name of a facade and its drivers. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-installs-the-package-for-your-database-before-it-writes-the-projects-files)
[^POS-98237]: **POS-98237.** A facade must be able to support `orm init` without a change to the command. *Applies to:* Every facade that can create a client, whoever has written it.

The facades for PostgreSQL and MongoDB have short names, such as `postgres`. You name any other by the full name of its package, which has to have the keyword `prisma-orm-extension` ([Setting up a project](command-line/setting-up-a-project.md)).[^POS-25946][^POS-97499]

[^POS-25946]: **POS-25946.** Facades for which Prisma vouches must have a short name, and any other is given to `orm init` by the full name of its package. *Applies to:* The flag `--target` of `orm init`, and the choice that the command offers. It doesn't matter who has written a facade on the list. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-installs-an-unknown-package-for-a-database-only-if-the-package-has-the-keyword-prisma-orm-extension)
[^POS-97499]: **POS-97499.** `orm init` must refuse a facade that isn't on Prisma's list unless its package has the keyword `prisma-orm-extension`. *Applies to:* Every facade that isn't on the list, before it is installed. If the package is there already, the command reads the keywords of the installed copy. The keyword protects from a mistake and not from an attack, because every package can state it. Without the keyword, a user can still install the facade and write the config by hand. *Why:* [Setting up a project: `orm init` installs the facade before it writes the project's files](command-line/setting-up-a-project.md#orm-init-installs-the-package-for-your-database-before-it-writes-the-projects-files), [Setting up a project: `orm init` accepts a facade outside Prisma's list only with the keyword `prisma-orm-extension`](command-line/setting-up-a-project.md#orm-init-installs-an-unknown-package-for-a-database-only-if-the-package-has-the-keyword-prisma-orm-extension)

## The config names the file with your models, the database and the extensions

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

It names the contract source, the facade, and the connection. *[Extensions](extensions.md)*, packages that add something to Prisma ORM, would be in a list `extensions`. A command takes these packages from the config alone: it uses none just because it is installed, and no flag adds one.[^POS-39774] No flag names another contract source either. So the file shows what the commands work with ([ADR 150](../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)).

[^POS-39774]: **POS-39774.** A command must take the facade and the extensions only from the config: no flag adds one, and none is used just because it is installed. *Applies to:* Every command that works with a config. `orm init`, which writes the config, gets the facade from the user.

You can give what differs from one run to the next as a flag, above all another database, with `--db`. If a flag and the config both set something, the flag counts.[^POS-40420] If neither does, the default applies.

[^POS-40420]: **POS-40420.** If a flag and the config both set something, the flag must count, and if neither does, the default. *Applies to:* Every setting that can be given in both, such as the address of the database. This one has no default: a command that needs a database stops with an error if neither gives the address.

A command looks for the config in the folder in which it is started, and not in the folders above it.[^POS-20964] With `--config`, or the environment variable `PRISMA_CONFIG`, it takes another file. Paths in the config start from the folder of the config, wherever you run the command.[^POS-34271]

[^POS-20964]: **POS-20964.** A command must look for the config only in the folder in which it is started, and not in the folders above it. *Applies to:* Every command, unless `--config` or, without this flag, the environment variable `PRISMA_CONFIG` names another file. A `migration.ts` that is run with `node` is no command: without `--config`, it uses the nearest config above it if the migrations folder of this config holds the file, and otherwise the config in the folder in which it is started, if the same is true of that one. If neither holds it, it stops with an error.
[^POS-34271]: **POS-34271.** Paths in the config must start from the folder of the config, and not from the folder in which the command is run. *Applies to:* Every relative path in the config, such as those of the contract source, of the emitted files and of the migrations. A path in a flag starts from the folder in which the command is run.

The commands don't load a `.env` file by themselves.[^POS-69235] The config is code, so it can do this, as the first line of the example does.

[^POS-69235]: **POS-69235.** The commands must not load a `.env` file by themselves. *Applies to:* Every command. The config is code, so it can load one.

`prisma contract emit` turns the contract source into `contract.json`, and needs no database. You run it after you have removed `nickname` from the model.[^POS-54679] The commands that plan migrations or change a database don't read the source again. They work from `contract.json` ([From a source to the files](data-contract/emitting.md)).[^POS-26203]

[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Applies to:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [From a source to the files](data-contract/emitting.md#contract-emit-validates-the-contract-without-a-database), [Errors](errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can-in-the-editor-in-contract-emit-before-a-migration-or-before-a-query)
[^POS-26203]: **POS-26203.** Tools must read `contract.json`, and never run the contract source, also if it is in TypeScript. *Applies to:* The commands that plan migrations, or that change or check a database, such as `db update` and `db verify`, and Studio and hosted services. `contract emit` and `contract print` read the source, because this is their task. Commands still load `prisma.config.ts`, and `db migrate` evaluates `migration.ts` for a check. *Why:* [Data contract](data-contract.md#tools-read-contractjson-and-never-run-the-contract-source), [Structures that recur in the code](packages-and-layering/recurring-structures.md#opsjson-and-contractjson-are-authoritative-and-not-the-objects-in-memory)

## What differs between databases is in their families and targets, and not in the commands

To change a table in PostgreSQL, a command calls the SQL family and PostgreSQL's target, which it finds through the config. These work out the change and carry it out ([ADR 150](../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)).

A family is there for all databases with the same data model and query language. It may lack something that only certain commands need. `contract infer`, for example, writes a contract source from an existing database, and not every family needs to support this. The command then says which ability is missing. Only `orm init` runs before there is a config. It calls the package that you have named ([ADR 207](../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).[^POS-11368][^POS-22999]

[^POS-11368]: **POS-11368.** The commands must contain no code for a family or a database, and call what the packages in the config bring. *Applies to:* Every command. So their code imports nothing from a family, a target or the runtime. `orm init`, which runs before there is a config, calls the facade that the user has named. Only two lists name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Why:* [Writing a command](command-line/writing-a-command.md#what-differs-between-databases-belongs-in-a-family-or-a-target-and-not-in-a-command), [Where the code of Prisma ORM is](packages-and-layering/where-the-code-stands.md#the-framework-has-the-layers-foundation-core-authoring-and-tooling-and-each-imports-only-from-itself-and-those-before-it)
[^POS-22999]: **POS-22999.** What makes sense only for some families must be an optional interface, and the commands must ask whether it is there, and never which family they have. *Applies to:* Every command, for example `contract infer`. If the interface is missing, the error names what is missing, and not the family. *Why:* [Writing a command](command-line/writing-a-command.md#what-differs-between-databases-belongs-in-a-family-or-a-target-and-not-in-a-command), [Target descriptor, adapter and driver in detail](databases/parts.md#some-commands-such-as-contract-infer-work-only-with-some-families)

## Every question of a command can also be answered with a flag

For each question that a command can ask, there is a flag that answers it beforehand. A command that could only be answered in a terminal would be broken for a script and for an agent. So if you add a question to a command, you have to add its flag in the same change ([Writing a command](command-line/writing-a-command.md)).[^POS-34459]

[^POS-34459]: **POS-34459.** Every question of a command must also have a flag that answers it, added in the same change. *Applies to:* Every command, because a script and an agent can't answer a question. *Why:* [Writing a command](command-line/writing-a-command.md), [Writing a command: A command asks through the shared prompt, and each question has a flag](command-line/writing-a-command.md#all-commands-ask-through-one-shared-prompt-and-each-question-has-a-flag)

A command asks only if its input comes from a terminal and it isn't running in CI. The flags `--interactive` and `--no-interactive` override this. In all other cases, it doesn't wait for an answer that can't come. If a command needs an answer that it hasn't got, it stops with an *error*, which on this page means what keeps a command from doing its work. The error lists the flags that would have answered. An agent whose shell is a terminal passes `--no-interactive`, because the command would otherwise wait for it, also with `--json`.[^POS-36311][^POS-70180][^POS-22871]

[^POS-36311]: **POS-36311.** A command may ask a question only if its input comes from a terminal and it isn't running in CI. *Applies to:* Every command. `--interactive` and `--no-interactive` override this. Whether the output goes to a terminal plays no part. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-70180]: **POS-70180.** If a command needs an answer and nobody can give it, it must stop with an error, and never wait. *Applies to:* Every command, for example in CI, or if an agent has closed its input. It exits with `2`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-22871]: **POS-22871.** If a command stops because it can't ask, its error must list the flags that would have answered. *Applies to:* Every command, also if the question is about a loss of data.

`--yes` accepts the default of each question that has one.[^POS-89215] `orm init`, for example, proposes a place for the contract source, and `--yes` takes it. A question about a loss of data has no default. If one is open, the command fails with `--yes`, even in a terminal.

[^POS-89215]: **POS-89215.** `--yes` must accept the default of each question that has one, and answer no other question. *Applies to:* Every command. If a question without a default is still open, the command fails with `--yes`, even in a terminal. A question about consent has no default. When `orm init` asks whether to keep a Prisma 7 schema, `--yes` counts as "no". *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [Writing a command](command-line/writing-a-command.md#all-commands-ask-through-one-shared-prompt-and-each-question-has-a-flag)

`prisma db update` is a command that may ask. It compares the development database with `contract.json`, and changes its schema directly, without a migration. You now run it in a terminal, so it can ask.

## Consent to a loss of data is given for exactly what the question or the flag names, and never by `--yes`

The question or the flag names exactly what would be lost, such as one field, and your consent counts for this alone. `--yes` never gives it. `prisma db update` and `prisma migration plan` ask for this consent, `db update` only if the *data protection policy* of the database, which is explained after the list below, neither permits nor forbids such losses.

In the example, `db update` would drop the column `nickname`, because the new contract no longer has the field, and everything in it would be gone. So the command asks.[^POS-30974]

[^POS-30974]: **POS-30974.** The data protection policy of a database has the two settings `dataLoss` and `accessWidening`, and each has the level `forbidden`, `with-consent` or `permitted`. *Applies to:* Every target. A database and a ref file store the level with a prefix, such as `data-loss-forbidden` and `access-widening-with-consent`. `migration ref policy set` takes the short form. *Why:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

`--yes` doesn't count as consent. Agents and scripts often pass it so that nothing holds up a long run. They mean "don't stop for questions", and not "you may destroy something". So such a question has no default that `--yes` could accept, and no command has a flag that consents to whatever may be lost. It would also cover losses that you haven't seen.[^POS-23148][^POS-71024]

[^POS-23148]: **POS-23148.** `--yes` must never consent to a loss of data, a change of access or the replacement of files. *Applies to:* Every command. Agents and scripts pass this flag so that nothing holds up a long run, and not to permit a loss. *Why:* [Setting up a project](command-line/setting-up-a-project.md#orm-init-asks-for-consent-before-it-replaces-a-projects-files), [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-71024]: **POS-71024.** No command may have a flag that consents to whatever may be at stake, such as a `--force`. *Applies to:* Every command. `db sign` has a flag `--force`, but it consents to no loss. The control client can be told in advance to accept every loss. *Why:* [Writing a command](command-line/writing-a-command.md#unless-a-review-or-a-policy-decides-instead-a-command-asks-for-consent-before-it-loses-data-or-removes-row-level-security)

You consent in one of two ways:[^POS-10944][^POS-56725]

[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Applies to:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Why:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
[^POS-56725]: **POS-56725.** Consent to a loss of data must be consent to exactly this loss, which the question or the flag names. *Applies to:* `db update` and `migration plan`. With the name of a namespace that the contract no longer has, `--delete` covers all its models, but not a table there that no contract describes. A program that calls the control client can accept every loss in advance. *Why:* [Writing a command](command-line/writing-a-command.md#unless-a-review-or-a-policy-decides-instead-a-command-asks-for-consent-before-it-loses-data-or-removes-row-level-security)

- **In the terminal,** the command says that dropping the column would lose the values of the field `User.nickname`. You type `delete`.
- **In advance,** you pass `--delete User.nickname`.

The policy is a rule that you record in the database, with one of three levels. `with-consent` is the default, under which `db update` asks. Under `permitted`, it loses the data without a question. Under `forbidden`, it refuses, even if you consent ([The change policy and the data protection policy](migrations/changing-a-database.md)).[^POS-30974]

You can also keep the data. If you had only wanted another name for the field, the answer would be `rename User.nickname:User.handle`, or the flag `--rename` with the same names, and the values would stay. If several things would be lost, there are several questions. The exception is a whole namespace that the contract no longer has: its models can be answered together. The names are normally those of the contract, because you have written these.[^POS-18522][^POS-35674]

[^POS-18522]: **POS-18522.** The command must ask about each thing that would be lost and for which no flag has answered. *Applies to:* `migration plan`, and `db update` on a database with the level `with-consent` for `dataLoss`, which is the default. There is a question for each model or variant, each field, also of a value object, each enum value, and each thing in the database that no model describes. The models of a namespace that the contract no longer has can be answered together. Under the level `permitted`, `db update` doesn't ask, and under `forbidden` it refuses. A dry run asks nothing, and only lists the questions. *Why:* [Writing a command](command-line/writing-a-command.md#unless-a-review-or-a-policy-decides-instead-a-command-asks-for-consent-before-it-loses-data-or-removes-row-level-security)
[^POS-35674]: **POS-35674.** Questions about a loss, and the flags that answer them, must use the names of the contract and not those of the database. *Applies to:* `db update` and `migration plan`. If the command doesn't know the contract from before the change, or no model describes the data, it uses the names in the database.

Without a terminal, the command stops with an error that has the question and the flags that answer it. This happens when the agent runs `db update` on its own database, where the column stays for now. The agent can't know whether the nicknames may go, so it asks the person for whom it works. Then it runs `prisma db update --delete User.nickname`.

`migration plan` asks in the same way, before it writes a migration, and `db update` also asks before it removes *row-level security*, by which PostgreSQL decides who may read or change each row. [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags) has the flags for each answer ([ADR 348](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line,%20not%20in%20the%20contract.md)).[^POS-70927][^POS-21214]

[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Applies to:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Why:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-21214]: **POS-21214.** Each `--allow` must consent to a single change of who can read or write the data of the model that it names. *Applies to:* `db update`, the only command that takes this flag. If two changes concern one model, the flag is needed twice. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)

**If a command has a single thing at stake, you consent by typing its name.** If `orm init` would replace the config, the contract source, `db.ts` or the short reference of a project, you type the name of the project's folder. A "yes" would also fit in the wrong folder. A script passes the name with `--confirm` ([when this flag counts](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)).

A command that can't say what would be lost or replaced doesn't ask, but fails.[^POS-26728][^POS-81420][^POS-60019]

[^POS-26728]: **POS-26728.** A command with a single thing at stake must have the user type its name, or take the name with `--confirm`. *Applies to:* Such as `orm init`, if files of the project would be replaced, and `contract infer`, unless the file is unchanged since `orm init`. Where the plan of a command may lose several things, as in `migration plan` and `db update`, each has a question and a flag of its own. `db sign` replaces a signature without asking, because it checks the schema first. `contract print --output`, and `orm init` for `.env.example`, only warn. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [Writing a command](command-line/writing-a-command.md#unless-a-review-or-a-policy-decides-instead-a-command-asks-for-consent-before-it-loses-data-or-removes-row-level-security)
[^POS-81420]: **POS-81420.** Before `orm init` replaces the config, the contract source, `db.ts` or the short reference, the user must type the name of the project's folder, or a script must pass it with `--confirm`. *Applies to:* Every run in a project that has one of these files. `--yes` isn't enough. The settings for TypeScript and Git, `package.json` and `.env.example` need no consent. *Why:* [Setting up a project: `orm init` installs the facade before it writes the project's files](command-line/setting-up-a-project.md#orm-init-installs-the-package-for-your-database-before-it-writes-the-projects-files), [Setting up a project: `orm init` asks for consent before it replaces the config, contract source, `db.ts` or short reference](command-line/setting-up-a-project.md#orm-init-asks-for-consent-before-it-replaces-a-projects-files)
[^POS-60019]: **POS-60019.** A question about consent must say what would be lost or replaced, and a command that can't say it must fail and not ask. *Applies to:* Every such question: item by item, or in clear words, such as "this will overwrite all generated files". *Why:* [Writing a command](command-line/writing-a-command.md#unless-a-review-or-a-policy-decides-instead-a-command-asks-for-consent-before-it-loses-data-or-removes-row-level-security)

`db migrate`, which runs migrations, asks nothing, also if a migration loses data.[^POS-69727] The questions about losses were answered when `migration plan` wrote the migration, and the place to approve it is the review. If somebody has written a loss into a migration by hand, the review has to find it. The data protection policy can still stop it: if it forbids losses, `db migrate` refuses to run a migration that would lose data.[^POS-30974]

[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Applies to:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask. *Why:* [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

## Reports go to standard error, and data to standard output

The *report* is for people: headings, progress, a summary, warnings and errors. The *data lines* are for programs: plain text, with a tab between two fields.[^POS-11276][^POS-27591] `prisma migration list | cut -f2` thus gives the names of the migrations and nothing else.

[^POS-11276]: **POS-11276.** A command must write its report for people to standard error, and its data to standard output. *Applies to:* Every command. The data are the data lines, or the whole document that a command such as `contract print` prints in their place, or with `--json` the JSON document. If both outputs go to the same terminal, the data lines are left out. Help and the version are data, too, if the user has requested them. Nothing else goes to standard output, and data never goes to standard error. *Why:* [Writing a command: The reports of all commands have the same tone, symbols, colors and levels of detail](command-line/writing-a-command.md#a-report-is-short-uses-the-same-symbols-and-colors-in-all-commands-and-shows-more-with---verbose), [Writing a command: Each command defines its output for a pipe and for `--json`](command-line/writing-a-command.md#each-command-defines-its-output-for-a-pipe-and-for---json)
[^POS-27591]: **POS-27591.** Without `--json`, a command must write its result as lines of plain text, with a tab between two fields. *Applies to:* Every command that has data lines. A few print a whole document instead, such as `contract print`, and others have no data lines, such as `db verify`. If both outputs go to the same terminal, the lines are left out. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-most-commands-print-tab-separated-lines-for-programs)

Some commands have no data lines. The result of `db verify`, for example, is its exit code. The help that somebody requests with `--help` is data. If a command shows help because of a mistyped flag, it is part of the error.[^POS-39732]

[^POS-39732]: **POS-39732.** Help that the user has requested must go to standard output, and help that a command shows because of a mistake to standard error. *Applies to:* Every command and `--help`. The same applies to the version that somebody requests with `--version`.

If both outputs go to the same terminal, the data lines are left out, so that nobody reads the result twice.[^POS-61117] So a pipe or a file always receives the data lines, and never JSON, unless somebody asks for it with `--json`.[^POS-49680]

[^POS-61117]: **POS-61117.** If both outputs go to the same terminal, a command must leave out its data lines, because the report already shows the result. *Applies to:* Every command with data lines, without `--json`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-most-commands-print-tab-separated-lines-for-programs)
[^POS-49680]: **POS-49680.** Only flags may decide in which form a command writes its result, and a pipe must not switch it to another one, such as JSON. *Applies to:* Every command. The one exception is that the data lines are left out if both outputs go to the same terminal. Colors and progress indicators do depend on the terminal. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-most-commands-print-tab-separated-lines-for-programs)

A new field is added only at the end of a data line, because scripts depend on them ([What a script can rely on](command-line/what-a-script-can-rely-on.md)).[^POS-95411]

[^POS-95411]: **POS-95411.** The fields of a data line must keep their order and meaning, and a new one must be added at the end. *Applies to:* Every command with data lines that is Generally Available, within a major version. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-most-commands-print-tab-separated-lines-for-programs)

The report shows paths from the current folder, and never passwords.[^POS-55797][^POS-97948] Color and progress indicators, such as spinners, are for terminals.[^POS-83663] A banner appears only in `orm init`, where you meet Prisma ORM for the first time.[^POS-17449]

[^POS-55797]: **POS-55797.** Paths in the output of a command must start from the folder in which it was run. *Applies to:* The data lines, and normally the report. In the report, the steps of `contract print`, the notice on telemetry and the file that `prisma telemetry status` names are exceptions. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#without---json-most-commands-print-tab-separated-lines-for-programs), [Writing a command](command-line/writing-a-command.md#a-report-is-short-uses-the-same-symbols-and-colors-in-all-commands-and-shows-more-with---verbose)
[^POS-97948]: **POS-97948.** A command must never show a password or another secret. *Applies to:* Every output of a command. The address of a database is shown without its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed. *Why:* [Writing a command](command-line/writing-a-command.md#a-report-is-short-uses-the-same-symbols-and-colors-in-all-commands-and-shows-more-with---verbose), [Errors](errors.md#the-facts-in-the-field-meta-of-an-error-contain-no-secrets-but-can-contain-a-piece-of-a-stored-value)
[^POS-83663]: **POS-83663.** A command must leave out colors and progress indicators outside a terminal and in CI. *Applies to:* The report of every command. The user can force colors with `--color`, and switch them off with `NO_COLOR`. With `--json` or `--quiet`, there is no progress in a terminal either. *Why:* [Writing a command](command-line/writing-a-command.md#a-report-is-short-uses-the-same-symbols-and-colors-in-all-commands-and-shows-more-with---verbose)
[^POS-17449]: **POS-17449.** Only `orm init` may show a banner. *Applies to:* Every command. *Why:* [Writing a command](command-line/writing-a-command.md#a-report-is-short-uses-the-same-symbols-and-colors-in-all-commands-and-shows-more-with---verbose)

## With `--json`, a command prints one document with a published schema

With `--json`, standard output has a single JSON document and nothing else. This is what the agent gets if it runs `prisma db update --json` without an answer to the question, shown without some of the fields:[^POS-85162]

[^POS-85162]: **POS-85162.** With `--json`, a command must print a single JSON document, and nothing else, on standard output. *Applies to:* Every command, whether the output is a terminal or not. `--quiet` and `--verbose` don't change the document, and no progress is shown. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode)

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

The agent finds the open question in `unanswered`: which field it is about, and which flags can answer it. It doesn't have to take a sentence apart for this. The two next steps have no field with a command, because neither may be run before a person has chosen.

The fields around the result are the same for all commands.[^POS-93741] `ok` says whether the command could do its work.[^POS-33773] If so, the document has a `result`, and otherwise an `error`.[^POS-29934] Each command has its own form of `result`, which is published as a JSON Schema in the package `@prisma/orm-toolchain`.[^POS-92937]

[^POS-93741]: **POS-93741.** The fields around the result in the JSON document must be the same for all commands. *Applies to:* Every command with `--json`: `formatVersion`, `ok`, `commandId`, `exitCode`, `result` or `error`, `diagnostics` and `nextActions`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode)
[^POS-33773]: **POS-33773.** `ok` must say whether a command or a call could do its work, and not whether it has found what one would like. *Applies to:* The JSON document of every command, and the results of the control client. If a command whose job is a check has found a problem, `ok` is `true`. If `db sign` leaves a contract space unsigned, `ok` is `false`, because signing was its job. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode), [Errors](errors.md#if-the-database-doesnt-satisfy-the-contract-db-verify-reports-a-finding-and-exits-with-4-and-this-is-no-error)
[^POS-29934]: **POS-29934.** The JSON document must have a `result` if `ok` is `true`, and an `error` if it is `false`. *Applies to:* Every command with `--json`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode)
[^POS-92937]: **POS-92937.** The form of each command's result must be published as a JSON Schema in the package `@prisma/orm-toolchain`. *Applies to:* The `result` of every command with `--json`, as `cli/<command>-output.schema.json`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode)

A result has data and no sentences.[^POS-86652] The same thing has the same name in all results:[^POS-19539] a migration has `dirName`, `from` and `to`, whether `migration list` shows it or `db migrate` has run it.

[^POS-86652]: **POS-86652.** A command's result in JSON must have only data: no sentences, no times that the command took, no mere repetition of what the user has typed, and no `ok` of its own. *Applies to:* The `result` of every command. What the command did with an input is data, such as the statements that `db update` has applied, with their operations, or the place of the contract source that `orm init` has used. The text for people stands in the entries of `diagnostics`, in `error` and in `nextActions`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode)
[^POS-19539]: **POS-19539.** The same thing must have the same name in the results of all commands. *Applies to:* Every `result` in JSON. A contract space is `spaceId`, a migration has `dirName`, `from` and `to`, and a path is named as a path. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode), [Writing a command](command-line/writing-a-command.md#each-command-defines-its-output-for-a-pipe-and-for---json)

## The exit code tells a failed command from one that found a problem

A command exits with `0` if it has done its work and found no problem, with `2` if it couldn't do its work, and with `4` to `99` if it has found a problem that it was to look for:

| Exit code | Meaning |
| --- | --- |
| `0` | The command has done its work, and has found no problem. There may be warnings[^POS-49472] |
| `1` | A bug in Prisma ORM[^POS-96609] |
| `2` | The command couldn't do its work. Something about the call or its conditions has to change: a flag is wrong, consent is missing, or the database can't be reached[^POS-83095] |
| `3` | You have declined or cancelled a question, for example with Ctrl+C[^POS-22212] |
| `4` to `99` | The command has done its work, and has found a problem that it was to look for. Each command documents its numbers[^POS-85044][^POS-47716] |
| `130`, `143` | The command was ended by a signal, for example because you pressed Ctrl+C while it was working[^POS-41413] |

[^POS-49472]: **POS-49472.** Exit code `0` must mean that the command has done its work and has found no problem. *Applies to:* Every command. There may be warnings.
[^POS-96609]: **POS-96609.** Exit code `1` must mean that there is a bug in Prisma ORM. *Applies to:* Every command.
[^POS-83095]: **POS-83095.** Exit code `2` must mean that the command couldn't do its work, because something about the call or its conditions has to change. *Applies to:* Every command, for example if a flag is wrong, consent is missing, a name that the user has to type is mistyped, or the database can't be reached. It never stands for what a command was asked to look for. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)
[^POS-22212]: **POS-22212.** Exit code `3` must mean that the user has declined or cancelled a question. *Applies to:* Every command that asks, also if the user presses Ctrl+C at the question. If "no" is an answer with which the command goes on, as when `orm init` asks whether to keep a Prisma 7 schema, the question isn't declined. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)
[^POS-85044]: **POS-85044.** An exit code from `4` to `99` must mean that the command has done its work and has found a problem that it was to look for. *Applies to:* Every command whose job is a check, such as `db verify` and `migration check`. `db sign`, which changes a database and checks it on the way, has no such code. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)
[^POS-47716]: **POS-47716.** A command must declare its exit codes from `4` to `99` in its definition, and explain them in its help or in the README. *Applies to:* Every command that has one. *Why:* [Writing a command](command-line/writing-a-command.md#a-command-claims-an-exit-code-of-its-own-only-if-a-script-would-act-differently-on-it)
[^POS-41413]: **POS-41413.** If a signal ends a command, its exit code must follow the convention of Unix: `130` after Ctrl+C, and `143` if the system or another program terminates it. *Applies to:* Every command while it is working. Ctrl+C at a question gives `3`. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem)

A command that has failed ends with another number than one that has found a problem, so that a pipeline can tell them apart. For production, you have planned a migration with `migration plan`, and have consented to the same loss there. After the review, the pipeline has run it with `prisma db migrate --to production`. Here, `production` is a *[ref](../glossary.md#ref-contract-ref)*: a file in the repository that says which contract the production database should satisfy. Some weeks later, somebody drops an index in production by hand. The next deploy has no migration to run, so `db migrate` changes nothing. After it, the pipeline runs `prisma db verify`, which compares the database with the contract. It finds that the index is missing, and exits with `4`, and the pipeline stops.

What a command was asked to look for and has found is called a *finding*.[^POS-17716] It is no error, because `db verify` has done exactly its work. In the JSON, `ok` is therefore `true`, and the finding is in the list `diagnostics`, with a code of its own.[^POS-38347] If the database can't be reached, `db verify` has learned nothing about it, and exits with `2`. With one number for both, a pipeline would take a wrong password for a missing index.

[^POS-17716]: **POS-17716.** What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error. *Applies to:* Every command whose job is a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. `db sign` is no such command, although it checks the database first: if it leaves a contract space unsigned, it fails with an error. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md), [Writing a command](command-line/writing-a-command.md#a-command-claims-an-exit-code-of-its-own-only-if-a-script-would-act-differently-on-it), [Errors: Prisma ORM has errors with a code, errors from a SQL database, and errors that report a bug](errors.md#an-error-has-a-code-except-for-most-queries-that-fail-in-the-database-and-for-bugs-in-prisma-orm), [Errors: `db verify` reports a difference as a finding, and not as an error](errors.md#if-the-database-doesnt-satisfy-the-contract-db-verify-reports-a-finding-and-exits-with-4-and-this-is-no-error)
[^POS-38347]: **POS-38347.** In JSON, findings and warnings must stand in the list `diagnostics`, each with a code. *Applies to:* Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode), [Errors](errors.md#if-the-database-doesnt-satisfy-the-contract-db-verify-reports-a-finding-and-exits-with-4-and-this-is-no-error)

`4` means something else for `migration check` than for `db verify`.[^POS-43292] To tell two errors or two findings apart, compare their codes, such as `CLI.CONSENT_REQUIRED`.[^POS-96068]

[^POS-43292]: **POS-43292.** The same exit code from `4` to `99` may mean something else for another command. *Applies to:* Every command. A script reads the number together with the command that it has run.
[^POS-96068]: **POS-96068.** A program that has to tell two errors or two findings apart must compare their codes, and not the text or the exit code. *Applies to:* Every script, pipeline, agent and application that handles errors of Prisma ORM. If several failures share a code, a field in `meta`, such as `problem`, may tell them apart. For an error that a SQL database reports for a query, the application compares `sqlState` and the name of the constraint. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#exit-code-2-means-that-the-command-failed-and-4-to-99-that-it-found-a-problem), [Errors](errors.md#programs-compare-an-errors-code-and-never-its-text), [The fields of an error](errors/fields.md#inside-a-program-only-code-and-message-are-always-there)

## If an error tells you to run a command, the JSON has a field for it

The report has a line with the code and what went wrong, then the cause, and then one line for each possible next step.[^POS-31886] In JSON, the steps are the list `nextActions`. Each step has a `kind`. In the example above, both are choices that only a person can make (`user-choice`), so they are only described. If you can simply run a command (`run-command`), it is in a field of its own, so that a program finds it.[^POS-89214] A finding gives its next steps in the same form.[^POS-36863] If `db verify` meets a database that was never *[signed](../glossary.md#contract-signature)*, so that no record in it names a contract, the step is this one:

[^POS-31886]: **POS-31886.** The report of an error must have a line with the code and what went wrong, then the cause, and then a line for each possible next step. *Applies to:* Every command. The cause and the next steps are there if the error has them.
[^POS-89214]: **POS-89214.** Each next step of an error must be data, with its kind, and with a command or an address in a field of its own. *Applies to:* Every error with a code and every finding, so that a program needn't take a sentence apart. *Why:* [Errors](errors.md#an-error-with-a-code-can-also-give-the-cause-and-the-next-steps)
[^POS-36863]: **POS-36863.** A finding and a warning in JSON must have the same fields as an error, so that a program reads them with the same code. *Applies to:* Every entry of `diagnostics`. It is only data that was never thrown, so it has no stack trace. *Why:* [What a script can rely on](command-line/what-a-script-can-rely-on.md#with---json-every-command-prints-one-json-document-with-the-same-fields-around-its-result-such-as-ok-and-exitcode), [Errors](errors.md#if-the-database-doesnt-satisfy-the-contract-db-verify-reports-a-finding-and-exits-with-4-and-this-is-no-error), [The fields of an error](errors/fields.md#in-json-summary-replaces-message-and-cause-is-left-out)

```json
{ "kind": "run-command", "label": "Sign the database", "command": "prisma db sign --db <url>" }
```

What only you can know is left open in angle brackets.[^POS-13414] This includes the address of a database, because it can contain a password. [Errors](errors.md) explains what else an error contains, and what it may advise.

[^POS-13414]: **POS-13414.** In a command that a next step gives, what only the user can supply must be left open in angle brackets, and the rest must be ready to run. *Applies to:* Every error and finding. The address of a database is left open, too, because it can contain a password. *Why:* [Errors](errors.md#an-error-with-a-code-can-also-give-the-cause-and-the-next-steps), [The fields of an error](errors/fields.md#the-kind-of-a-next-step-says-what-you-have-to-do)

## A TypeScript program can call the functions behind the commands

The *control client* is an object by which a program in TypeScript does the work of the commands on a database: it initializes, updates, migrates, signs and verifies it. It is meant for a build tool, a script in a pipeline or a program of an extension's author. Such a program should prefer it to starting a command and parsing what this prints: it is faster, and gives typed results. The client also emits a contract, but only as text, so a tool that needs the files runs `prisma contract emit`. To plan a migration or to change a ref, there are only the commands.

The functions that initialize, update, migrate and sign a database return an error in their result, with the same fields as in the JSON ([Errors](errors.md#queries-throw-their-errors-and-migrate-and-dbupdate-return-theirs-in-a-result)). If the client can't connect, or was given no driver, it throws the error.[^POS-82343][^POS-74464][^POS-92493][^POS-71379][^POS-67881]

[^POS-82343]: **POS-82343.** A program must be able to initialize, update, migrate, sign and verify a database with the control client, without starting a command. *Applies to:* Programs in TypeScript, such as a build tool or a script in a pipeline.
[^POS-74464]: **POS-74464.** A program should use the control client, and not start a command and parse what this prints. *Applies to:* Programs in TypeScript, for what the client can do. A tool that needs the emitted files runs `prisma contract emit`.
[^POS-92493]: **POS-92493.** The control client emits a contract only as text, and writes no files for it. *Applies to:* The control client. A tool that needs the files runs `prisma contract emit`.
[^POS-71379]: **POS-71379.** If `migrate`, `dbInit`, `dbUpdate` or `dbSign` of the control client can't do its work, it must return its error in a result, and not throw it. *Applies to:* These four functions. Thrown are a failure of `connect()`, a call before `connect()`, a missing driver, and a bug in Prisma ORM. `bringPrismaContractSpaceUpToDate` throws its errors, too. *Why:* [Errors](errors.md#queries-throw-their-errors-and-migrate-and-dbupdate-return-theirs-in-a-result)
[^POS-67881]: **POS-67881.** The control client can't plan a migration or change a ref: a program needs the commands for this. *Applies to:* The control client. The commands are `migration plan` and `migration new`, and for a ref `migration ref` and those that move one after they have run, such as `db migrate`. A person can also edit the policies in the file of a ref by hand.

A command adds what belongs to a command line: it reads the config and the files, asks, prints, and sets the exit code.[^POS-63442] Your program does this itself if it needs it. It creates the client with `createControlClient`, from `@prisma/orm-toolchain/cli/control-api`, and passes the family, the target, the adapter, the driver and the extensions, which a command would take from the config.[^POS-30772] The client has a method for each operation. To update a database, your program calls `dbUpdate`, and supplies among other things the contract, the address of the database, the folder of the migrations, and whether the update is to be carried out or only planned. The result says in `ok` whether the call has succeeded, and has either its `value` or the error as `failure`. At the end, your program closes the client with `close()`.

[^POS-63442]: **POS-63442.** Reading the config, asking, printing and setting the exit code must be left to the command, and not be done by the control client. *Applies to:* Every operation that both can do. A program passes the packages for its database and the contract to the client directly.
[^POS-30772]: **POS-30772.** A program must pass the family, the target, the adapter, the driver and the extensions to the control client itself. *Applies to:* Every program that calls `createControlClient`. A command takes them from the config.

An update that would lose data needs consent here, too, if the policy of the database doesn't permit it. The client hands the questions, such as the one about `User.nickname`, to the function `answerQuestions` of your program, or an empty list if there are none. The function returns an answer for each, or throws to refuse.[^POS-98101] Unlike a command, the client can also be told in advance to accept every loss, with `acceptDataLoss: true`, and every removal of row-level security, with `acceptAccessChanges: true`.[^POS-52968] If the policy of the database forbids such a step, neither permits it.[^POS-67184]

[^POS-98101]: **POS-98101.** The control client must hand each question about a loss of data or a change of access to a function of the program, which answers it or stops the update. *Applies to:* `dbUpdate`, if an update is carried out, for each question that is still open. A question is answered already if the program has passed a statement for it in `statements`, or has accepted every loss or every change of access in advance. Under the level `permitted`, there is no question, and under `forbidden`, the update fails. If no question is open, the function gets an empty list. *Why:* [What a script can rely on](command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands)
[^POS-52968]: **POS-52968.** A program may accept every loss of an update in advance with `acceptDataLoss: true`, and every change of access with `acceptAccessChanges: true`. *Applies to:* `dbUpdate` of the control client. No command has such a flag.
[^POS-67184]: **POS-67184.** If the data protection policy of a database forbids a loss of data or a change of access, neither `acceptDataLoss` nor `acceptAccessChanges` may permit it. *Applies to:* `dbUpdate` of the control client. The flags of `db update` don't permit it either.

## The commands send anonymous telemetry, which you can switch off

A command sends Prisma its name, the names of its flags, the database and the extensions in the config, the operating system, versions, and the coding agent, if there is one.[^POS-61510] From this, we learn how many people use Prisma ORM, with which databases and extensions, and how much of the work is done by agents. A command sends no values of flags, no paths, nothing from the project's code or contract, and not whether the command succeeded.[^POS-85758][^POS-87155][^POS-69026][^POS-72657] Of the agent's last command, Prisma thus learns `db update` and `delete`, but not `User.nickname`. In CI, the commands report nothing, so nothing is sent about the pipeline.[^POS-32656]

[^POS-61510]: **POS-61510.** A report to Prisma must contain nothing but the command, the names of its flags, versions of the tools in use, the system, the kind of database and information on the extensions in the config, the coding agent, and the number of the installation. *Applies to:* Every command. The versions are those of Prisma ORM, the JavaScript runtime, the package manager and TypeScript, and the system is the operating system and the kind of processor. The server adds the time when the report arrives. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-85758]: **POS-85758.** A report to Prisma must never contain the values of flags or other inputs of a command. *Applies to:* Every report. The names of the flags are in it. *Why:* [Telemetry](command-line/telemetry.md), [Telemetry: A report contains the names of flags, and never their values](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-87155]: **POS-87155.** A report to Prisma must contain nothing of the source code, the contract or the migrations of a project. *Applies to:* Every report. From the config, it has only the kind of database, such as `postgres`, and information on the extensions, and not the name or the address of the database. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-69026]: **POS-69026.** A report to Prisma must contain no paths, no user name, and no name, address or other identifier of the computer. *Applies to:* Every report. The number of the installation is random, and says nothing about the computer. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-72657]: **POS-72657.** A report to Prisma must not say whether the command succeeded, or how long it took. *Applies to:* Every report, because it is sent when the command starts. *Why:* [Telemetry](command-line/telemetry.md#a-report-contains-the-names-of-flags-and-never-their-values)
[^POS-32656]: **POS-32656.** In CI, the commands must report nothing to Prisma and print no notice about it. *Applies to:* Every command, in the CI services that the commands recognize by their environment variables, unless `CI` is `false`. Such a variable doesn't count if it stands only in a `.env` file. If a service isn't recognized, `PRISMA_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` helps. *Why:* [Telemetry](command-line/telemetry.md#prisma-telemetry-disable-or-an-environment-variable-switches-telemetry-off), [What a script can rely on](command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database)

All reports of one user on one machine have the same random number, so that we can count users.[^POS-21106] It is stored in the user's own config folder, says nothing about the machine, and can be deleted.[^POS-94760][^POS-30975]

[^POS-21106]: **POS-21106.** Each user on a machine must be counted as one installation, whatever number of projects they have there. *Applies to:* Every report. *Why:* [Telemetry](command-line/telemetry.md#each-installation-has-a-random-number-which-says-nothing-about-the-machine)
[^POS-94760]: **POS-94760.** The number of an installation must be random, and never computed from anything on the machine. *Applies to:* Every installation. The command makes the number before the first report, and stores it in a file in the user's own config folder. *Why:* [Telemetry](command-line/telemetry.md#each-installation-has-a-random-number-which-says-nothing-about-the-machine)
[^POS-30975]: **POS-30975.** The number of an installation must change only if the user deletes the file in which it is stored. *Applies to:* Every installation. The commands never change it by themselves, not even if telemetry is switched off and on again. The stored choice stands in the same file, so it is deleted as well. *Why:* [Telemetry](command-line/telemetry.md#each-installation-has-a-random-number-which-says-nothing-about-the-machine)

Telemetry is on by default. If a command asked[^POS-94856] for permission first, the runs of agents and scripts, in which nobody answers, would be missing from the numbers.[^POS-93952] Before the first report, the command therefore prints a notice, with the ways to switch the reports off, such as `prisma telemetry disable`.[^POS-43514] A separate process sends the report, so the command doesn't wait for the network, and a failure there can't change its result.[^POS-12393][^POS-71183]

[^POS-94856]: **POS-94856.** Telemetry must be on until the user switches it off. *Applies to:* Every command except those under `prisma telemetry`, outside CI. Whoever said "no" when `orm init` still asked has it switched off. *Why:* [Telemetry](command-line/telemetry.md#telemetry)
[^POS-93952]: **POS-93952.** No command may ask for permission to report usage: a notice must precede the first report in place of a question. *Applies to:* Every command, also `orm init`. *Why:* [Telemetry](command-line/telemetry.md#telemetry-is-on-by-default-and-a-notice-precedes-the-first-report)
[^POS-43514]: **POS-43514.** Before the first report of an installation, the command must print a notice that says that usage is reported, where to read what and why, and how to switch it off. *Applies to:* Every command that reports, also `orm init`. If the number of the installation can't be stored, no report is sent, and the notice appears again with the next command. It also appears again if the number was deleted. Whoever has run `prisma telemetry enable` before the first report gets no notice, because this has stored a number already. The command doesn't check that anybody has seen it. *Why:* [Telemetry](command-line/telemetry.md#telemetry-is-on-by-default-and-a-notice-precedes-the-first-report)
[^POS-12393]: **POS-12393.** A separate process must send the report, and the command must not wait for it. *Applies to:* Every report. *Why:* [Telemetry](command-line/telemetry.md#a-separate-process-sends-the-report-without-delaying-the-command)
[^POS-71183]: **POS-71183.** Whatever goes wrong with a report must change neither the output nor the exit code of the command, and stay invisible to the user. *Applies to:* Every report, for example if there is no network. *Why:* [Telemetry](command-line/telemetry.md#a-separate-process-sends-the-report-without-delaying-the-command)

You decide only for yourself, and the project's config has no setting for it. Otherwise, one person would decide for everybody who works on the repository[^POS-34458] ([Telemetry](command-line/telemetry.md)).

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
