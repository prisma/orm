---
type: Subject Page
title: "Setting up a project"
description: "How `prisma orm init` sets up a project for a database without any code of its own for that database: what it gets from the package for the database, in which order it installs and writes, which packages it accepts, what it may tell the package manager, what happens if a step fails, what it asks before it replaces files, and what it does in a project that has used Prisma 6 or 7. For example: the package for the database is installed first, because the project's files come from it. Taking over an existing database belongs to \"Migrations\"."
x-belongs-to: /design/subjects/command-line.md
---

# Setting up a project

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

`prisma orm init` is the command that adds Prisma ORM to a project. It installs the packages and writes the files that you need to go on:

- a config, `prisma.config.ts`
- a *contract source*, the file with the models, with two models to begin with
- `contract.json`, which the command has made from it
- `db.ts`, which creates the client for queries
- a short reference, `prisma-8.md`, and an example of an environment file, `.env.example`
- the settings for TypeScript and Git that Prisma ORM needs

The command takes everything in these files that differs by database from the package for your database, which it installs first. So if you write the support for a database, you can make `orm init` work with it, and we don't have to change the command.

`orm init` changes no database. A command with a similar name, `prisma db init`, creates in a database what the contract describes.

## `orm init` takes the first models, `db.ts` and an example of the connection string from the package for your database

The *[facade](../../glossary.md#facade)*, the package from which an application imports Prisma ORM for its database, describes for `orm init` what a new project needs. The one for PostgreSQL is `@prisma/orm-postgres`. The description is in its entry point `init`: the contract source in each language that it supports, `db.ts`, the connection string for `.env.example`, the text of the short reference, and the drivers. It may also name the oldest supported version of the server, with a check for it. No facade has to support `orm init`. If yours doesn't, the command stops, and you write the config by hand.

Everything else is the same for every database, and the command does it itself. It decides which files there are and where they are, writes the settings for TypeScript and Git, asks the questions, and reports what it has done. Once a facade is installed, the command writes the project from it in the same way, whoever has written it.

The command contains no templates of its own, because it could then set up only databases that it knows, and if you wrote the support for another one, you would have to wait for us. The price is that a run begins with an installation, and that the command runs code from the facade ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).

## `orm init` installs the package for your database before it writes the project's files

The facade comes first because the content of the files comes from it. A run of `prisma orm init --target postgres` has this order:

1. The command checks the flags. If it finds a schema of Prisma 7, it asks whether to [keep it](#orm-init-can-keep-your-prisma-7-schema-as-the-file-with-your-models). If you haven't named the database yet, it asks for it.
2. If the facade isn't on the list of those that it knows, it [checks its keywords](#orm-init-installs-an-unknown-package-for-a-database-only-if-the-package-has-the-keyword-prisma-orm-extension).
3. If the project needs it, it writes [a setting of the package manager](#orm-init-may-tell-pnpm-to-skip-a-packages-install-script-but-never-to-run-one).
4. It installs `@prisma/orm-postgres` with its driver, and the packages that this one requires.
5. It reads the facade's description of a new project.
6. It asks whether the contract source is to be written in the Prisma Schema Language or in TypeScript, and where. If a Prisma 7 schema is kept instead, it checks that Prisma 8 can read it, and asks for consent to [the changes to the Prisma 7 setup](#orm-init-can-keep-your-prisma-7-schema-as-the-file-with-your-models). If files would be replaced, it asks for [consent](#orm-init-asks-for-consent-before-it-replaces-a-projects-files).
7. It writes the files. If a Prisma 7 schema is kept, it also renames the config of Prisma 7 and changes the scripts.
8. It installs the rest, and moves the packages of Prisma 7 if there are any. The rest includes the `prisma` tool, so that the project has a version of its own.
9. It emits the contract, which means that it makes `contract.json` from the contract source.

The questions about the contract source come only after the installation, because they depend on what the facade supports. If it supports only one language, the command doesn't ask for that. Nor does it ask whether it may install the facade, because you have chosen the database.

The command installs Prisma's own packages in the versions that were released together with it, and not simply the latest. With a mixture of releases, your project could have two copies of some packages, and `prisma` refuses to work with that ([Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-prisma-command-stops-if-it-finds-a-second-copy)). A facade from somebody else has versions of its own, and the package manager chooses one.

Two flags change the course of a run. With `--probe-db`, the command also connects to the database once, and checks whether the server is new enough. With `--skip-install`, it installs nothing and doesn't emit the contract. The facade and what it requires must then be there already, and the command prints what you have to run afterwards.

## `orm init` installs an unknown package for a database only if the package has the keyword `prisma-orm-extension`

If a facade isn't on the list of those that `orm init` knows, the command reads the keywords of its package before it installs it, and refuses it unless `prisma-orm-extension` is one of them. You name such a facade by the full name of its package. For SQLite, for example, you type `--target @prisma/orm-sqlite`.

The keyword protects you from a mistake. You might simply try `--target sqlite`, and there is a package with this name that has nothing to do with Prisma. It doesn't protect you from an attack, because every package can state the keyword. If the command can't read the keywords, for example because the package is in a private registry, it says so. You then install the package first, and run the command again.

The list has the facades for PostgreSQL and MongoDB. You can name them by the short names `postgres` and `mongodb`, and in a terminal, the command offers them for selection. A facade needn't come from Prisma to be on the list. The list says only what the command has to know before the installation, such as the name of the package and its drivers.

## `orm init` may tell pnpm to skip a package's install script, but never to run one

If your project uses pnpm from version 11 on, `orm init` writes one setting for it: the script that the package esbuild runs when it is installed is skipped. These versions of pnpm stop an installation until the project has said for each package with such a script whether it may run. `prisma` brings esbuild, which works without its script. Without the setting, you would see your first command fail, over a package that you may never have heard of.

It may write such a setting because its task is to leave a project that works. No other command does this. If you run `contract emit`, you haven't asked for a change to your package manager. Four limits apply ([ADR 352](../../../architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)):

- The command writes only that a script is skipped, and only for a package that Prisma brings and that we have tested without its script. To skip a script is safe, because no code runs. Whether one may run on your machine is for you to decide.
- It says what it has written, and how to change it.
- It keeps every decision that the project has made already.
- It writes the setting before the installation, and never as an answer to a failure.

Any other setting would have to meet the same conditions, and be tested with Prisma's packages first.

## If a step fails, `orm init` stops, doesn't try another way, and says what it has changed

If the project's package manager reports a failure, `orm init` stops, whether this is npm, pnpm or another. It doesn't try again with a check switched off, approve a script that the package manager has stopped, or take another package manager. To do so, Prisma ORM would have to know better than the package manager why the installation failed, and whether this matters for the project. This applies to all commands of Prisma ORM, and not only to `orm init` ([ADR 323](../../../architecture%20docs/adrs/ADR%20323%20-%20Prisma%208%20is%20not%20a%20package%20manager%20and%20does%20not%20second-guess%20one.md)).

What a failed run leaves behind depends on the step:

- **A flag is wrong, or two contradict each other,** such as `--from-prisma7-schema` and `--schema-path`. The command reports this before it installs or writes anything.
- **The first installation fails, or the package doesn't support `orm init` or what you want,** such as a contract source in TypeScript. None of the project's files has been written, except perhaps the setting of the package manager. But the package manager may have changed `package.json` and its lockfile.
- **You cancel a question after the first installation, or don't give the consent for which the command asks.** None of the project's files has been written or replaced, and the Prisma 7 setup is as it was. But the packages stay installed, and so does the setting of the package manager. The command says how to remove the packages.
- **The second installation fails, or the contract can't be emitted.** The files are there, and a part of the work is missing. If a Prisma 7 schema is kept, its config is already renamed and the scripts are changed, but the packages of Prisma 7 may not have been moved yet.

The command exits with `3` if you have cancelled a question, and with `2` if it couldn't do its work, also because the consent is missing or you have typed another name. The error says which files it has written, removed or renamed, what it has installed as far as it knows, and what you can do next.

## `orm init` asks for consent before it replaces a project's files

Four files are replaced only with your consent: the config, the contract source, `db.ts` and the short reference. If one of them is there already, you have to type the name of the project's folder first, or a script passes it with `--confirm` ([when this flag counts](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)). `--yes` isn't enough, as with [a loss of data](../command-line.md#consent-to-a-loss-of-data-is-given-for-exactly-what-the-question-or-the-flag-names-and-never-by---yes). The command then writes these files anew. If your models are in the file that it writes, they are lost, because the new contract source has only the two models to begin with. If you choose another place for the new one, the old one stays as it is. The command also removes files that were emitted from the contract source, such as `contract.json`, and emits them again, except with `--skip-install`.

You can change to another database in this way, or from one language for the contract to the other. You have to write your models anew, because the command translates nothing. If you change the database, the command also offers to remove the old facade, provided that this one is on Prisma's list.

The other files need no consent. In the settings for TypeScript and Git and in `package.json`, the command changes only what Prisma ORM needs. It doesn't touch an existing `.env` file. It replaces `.env.example` without a question, and warns of it.

## `orm init` can keep your Prisma 7 schema as the file with your models

If your project has used Prisma 7, it can go on using its schema. If the command finds one, it asks, and if you agree, Prisma 8 reads [this schema](../data-contract/emitting.md#a-postgresql-project-can-start-from-its-database-or-its-prisma-7-schema-and-a-mongodb-project-from-its-prisma-6-schema), while Prisma 7 goes on changing the database. The command first checks that Prisma 8 can read it. It then renames the config of Prisma 7, moves Prisma 7's packages, so that its command-line tool is installed as `@prisma/prisma7` beside the `prisma` of Prisma 8, and points the project's scripts to Prisma 7's own command, because both versions would otherwise claim the same names. It asks for your consent to all of this at once. It never changes the schema or the migrations of Prisma 7.

A script says with `--from-prisma7-schema` that the schema is to be kept. This flag isn't yet the consent to the changes, so the script also passes `--confirm` with the name of the project's folder. With some other flags, the command doesn't ask, and sets up a new project without the old schema: with `--authoring` or `--schema-path`, which describe a new contract source, with a `--target` for another database, and with `--yes`. A config that is there already is still replaced only with your consent.

If the schema is for a database that Prisma 7 didn't support, such as MongoDB, it comes from Prisma 6. The command then changes nothing, and prints how the two versions can be set up beside each other. You can still ask for a new project there, with `--target` and `--authoring`, and are then warned that this breaks the commands of Prisma 6. `--yes` alone doesn't start one.

A Prisma 6 project on PostgreSQL is treated like one of Prisma 7. The command goes only by the provider that the schema names, such as `postgresql`, and Prisma 7 supported this one, too. So it offers to keep the schema, and asks for the same consent. This consent covers the packages, too, so your project doesn't stay on Prisma 6: its scripts then call Prisma 7's command.

Projects of Prisma 6 or 7 are recognized only if the facade for their provider is on Prisma's list, because only the list says which facade this is.
