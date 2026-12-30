---
type: Subject Page
title: "Setting up a project"
description: "What `prisma orm init` writes and installs, in which order, what it asks, how a package supports it, what happens if it fails or is run again, and what it does in a project that has used Prisma 6 or 7. For example: the package for the database is installed first, because the project's files come from it. Taking over an existing database belongs to \"Migrations\"."
x-presents: [POS-59755]
x-belongs-to: /design/subjects/command-line.md
---

# Setting up a project

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

`prisma orm init` adds Prisma ORM to the folder in which it is run. Afterwards, the project has what its developers need to go on: the packages, a config, a *contract source* with two models to begin with, the emitted `contract.json`, and `db.ts`, which creates the client.[^POS-32544] It also has a short reference, an example of an environment file, and the settings for TypeScript and Git that Prisma ORM needs.

The command isn't the same as `prisma db init`. That one works on a database, and creates in it what the contract describes.[^POS-92757]

## `orm init` installs the facade before it writes the project's files

What the config imports, how the contract source looks and which driver is needed depends on the database. The package for the database, its *[facade](../../glossary.md#facade)*, knows this, and the command doesn't.[^POS-36316] So a run of `prisma orm init --target postgres` has this order:

1. It checks the flags.[^POS-27244] If it finds a schema of Prisma 7, it asks whether to keep it.
2. If the facade isn't on Prisma's list, the command [checks its keywords](#orm-init-accepts-a-facade-outside-prismas-list-only-with-the-keyword-prisma-orm-extension).[^POS-97499]
3. If the project needs it, the command writes [a setting of the package manager](#orm-init-tells-pnpm-to-skip-the-install-script-of-esbuild).
4. It installs `@prisma/orm-postgres` with its driver, and the packages that this one requires.
5. It gets from the facade [a description](#a-facade-supports-orm-init-by-describing-what-a-new-project-needs) of what the project needs.[^POS-59755]
6. It asks whether the contract source is to be written in the Prisma Schema Language or in TypeScript, and where. If the facade supports only one language, it doesn't ask for that. If files would be replaced, it asks for [consent](#orm-init-asks-for-consent-before-it-replaces-the-config-contract-source-dbts-or-short-reference).[^POS-81420]
7. It writes the files.
8. It installs the rest, among it `prisma` itself.
9. It emits the contract.

If neither a flag nor a schema of Prisma 7 that is to be kept names the database, the command asks for it after the check of the flags.[^POS-64228] It doesn't ask whether it may install the facade, because the user has just named it.[^POS-31513] The questions about the contract source come only after the installation, because they depend on what the facade supports.[^POS-20238]

Of Prisma's own packages, the command installs the versions that were released together with the running one, and not simply the latest.[^POS-95239] The commands and the application have to use [the same copy](writing-a-command.md#a-program-such-as-prisma-includes-all-commands-of-prisma-orm) of Prisma ORM's packages, so a mixture of releases would stop at the first command. A facade from somebody else has versions of its own, and the package manager chooses one.

With `--probe-db`, the command also connects to the database once, and checks whether the server is new enough.[^POS-24338] With `--skip-install`, it installs nothing.[^POS-29023] The facade and what it requires must then be there already, and the command prints what the user has to run afterwards.

## `orm init` accepts a facade outside Prisma's list only with the keyword `prisma-orm-extension`

Prisma keeps a list of facades for which it vouches.[^POS-25946] Each has a short name, such as `postgres` or `mongodb`, and an interactive run offers them for selection.[^POS-67246] It doesn't matter who has written one that is on the list. The list says only what the command has to know before the installation, such as its name and its drivers.[^POS-49281]

Any other facade is given by the full name of its package. Somebody who wants to use SQLite may try `--target sqlite`. There is a package with this name, but it has nothing to do with Prisma. So before it installs a package that isn't on the list, the command reads its keywords, and refuses it unless `prisma-orm-extension` is one of them.[^POS-97499] This protects from a mistake, and not from an attack, because every package can state the keyword.

If the command can't read the keywords, for example because the package is in a private registry, it says so. The user then installs the package first, and runs the command again.[^POS-27508]

## `orm init` tells pnpm to skip the install script of esbuild

Some packages run a script when they are installed. pnpm, from version 11 on, stops an installation until the project has said for each of these packages whether its script may run. `prisma` brings such a package, esbuild, which works without its script. A new user would therefore see their first command fail, over a package that they have never heard of. So `orm init` writes into the settings of pnpm that this script is skipped.[^POS-38554]

It may write such settings because its task is to leave a project that works. No other command does this.[^POS-10562] Whoever runs `contract emit` hasn't asked for a change to their package manager. Any further setting has to be tested in the same way.[^POS-89121] Four limits apply ([ADR 352](../../../architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)):

- The command says what it has written, and how to change it.[^POS-31791]
- It keeps every decision that the project has made already.[^POS-28161]
- It writes that a script is skipped, and never that it is allowed.[^POS-73886] It does this only for a package that Prisma brings, and that we have tested without its script. A skipped script runs no code on the user's machine, so the only risk is that the package doesn't work without it. Whether to allow a script is for the owner of the project to decide.
- It writes before the installation, and never as an answer to a failure.[^POS-53503]

## A facade supports `orm init` by describing what a new project needs

The description supplies whatever differs by database: the contract source in each language that the facade supports, `db.ts`, the example of an environment file, the text of the short reference, the drivers, and, if its author wants, the oldest supported version of the server with a check for it. It is the default export of the facade's entry point `init`.[^POS-22634]

The command keeps what is the same everywhere: which files there are and where they lie, the settings for TypeScript and Git, the questions, and the output.[^POS-46760] After the installation, it treats all facades alike, whoever has written them.[^POS-17641]

The command could instead have contained the templates for all databases that Prisma supports. It would then work before anything is installed. But only databases that the command knows could be set up in this way, and somebody who writes the support for another one would have to wait for us. The price of the present way is that the first step is an installation, and that the command runs code from the facade. The config loads the same package a moment later ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).

## `orm init` asks for consent before it replaces the config, contract source, `db.ts` or short reference

If the config, the contract source, `db.ts` or the short reference is there already, the user has to type the name of the folder first, or a script passes it with `--confirm`[^POS-81420] ([when this flag counts](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)). The command then removes the files that it generated earlier, and writes new ones.[^POS-24295] `--yes` isn't enough, as with [a loss of data](../command-line.md#users-consent-to-each-specific-data-loss-never-with---yes).[^POS-23148] Other files are treated according to what is in them. In the settings for TypeScript and Git and in `package.json`, the command changes only what Prisma ORM needs.[^POS-25175] A `.env` file isn't touched.[^POS-17291] An existing `.env.example` is replaced without a question, and the command warns of it.[^POS-64205] This is how a team changes to another database, or from one language for the contract to the other. The command translates nothing: the team writes its models anew.[^POS-67289]

## If `orm init` fails, it says what it has already changed

A flag that is wrong in itself is reported before anything is installed or written.[^POS-27244] Whether the facade supports what a flag asks for, such as TypeScript, shows only after the installation. If the first installation fails, or the package turns out not to support `orm init`, none of the project's files has been written, except perhaps [a setting of the package manager](#orm-init-tells-pnpm-to-skip-the-install-script-of-esbuild).[^POS-98495] But the package manager may have changed `package.json` and its lockfile. If the second installation fails, or the contract can't be emitted, the files are there, and a part of the work is missing.

In each of these cases, the command exits with `2`. The error says which files the command has written, removed or renamed, what it has installed as far as it knows, and what the user can do next.[^POS-22203] It doesn't try another way to install,[^POS-93682] because a failure that the package manager reports [is a failure](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves).

## `orm init` can keep a Prisma 7 schema as the contract source

If the command finds the schema file of Prisma 7, and somebody can answer, it asks whether to use it.[^POS-84633] A script says so with `--from-prisma7-schema`. Prisma 8 then reads [this schema](../data-contract/emitting.md#prisma-8-can-use-a-prisma-7-schema-as-its-contract-source), while Prisma 7 goes on changing the database. The command first checks that Prisma 8 can read the schema.[^POS-78195] It then renames the config of Prisma 7, and points the project's scripts to Prisma 7's own command, because both versions would otherwise claim the same names.[^POS-33980] It asks for consent to all of this at once.[^POS-62799] It never changes the schema or the migrations of Prisma 7, and changes nothing in the database.[^POS-38598]

A schema for a database that Prisma 7 didn't support, such as MongoDB, comes from Prisma 6. In such a project, the command changes nothing, and prints how the two versions can be set up beside each other.[^POS-24278] With flags, the user can still ask for a new project there, and is then warned that this breaks the commands of Prisma 6.

Both cases are recognized only for facades on Prisma's list,[^POS-71759] because the command recognizes the database by the provider that the old schema names.
