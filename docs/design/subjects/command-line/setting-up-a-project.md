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

[^POS-32544]: **POS-32544.** `orm init` must leave a project with all that its developers need to go on: the packages, a config, a contract source, the file that creates the client, and the emitted contract. *Applies to:* Every run of `orm init` that succeeds. The contract source is one with two models to begin with, or the schema of a Prisma 7 project that the team keeps. With `--skip-install`, the command installs nothing and emits no contract, and prints what the user has to run for both. In a Prisma 6 project, it changes nothing unless the user asks for a new project with flags. *Why:* [Command line](../command-line.md#prisma-orm-init-sets-up-a-project-from-the-package-for-its-database)

The command isn't the same as `prisma db init`. That one works on a database, and creates in it what the contract describes.[^POS-92757]

[^POS-92757]: **POS-92757.** `orm init` must never change a database. *Applies to:* Every run. Only with `--probe-db` does it connect to one, and reads the version of the server.

## `orm init` installs the facade before it writes the project's files

What the config imports, how the contract source looks and which driver is needed depends on the database. The package for the database, its *[facade](../../glossary.md#facade)*, knows this, and the command doesn't.[^POS-36316] So a run of `prisma orm init --target postgres` has this order:

[^POS-36316]: **POS-36316.** `orm init` must contain nothing that differs by database, and get it from the facade of the database. *Applies to:* The contract source to begin with, `db.ts`, the example of an environment file, the text of the short reference, the drivers and the check of the server's version. The one exception is Prisma's list of facades, which has what the command needs to know before the installation, such as the name of a facade and its drivers. *Why:* [Command line](../command-line.md#prisma-orm-init-sets-up-a-project-from-the-package-for-its-database)

1. It checks the flags.[^POS-27244] If it finds a schema of Prisma 7, it asks whether to keep it.
2. If the facade isn't on Prisma's list, the command [checks its keywords](#orm-init-accepts-a-facade-outside-prismas-list-only-with-the-keyword-prisma-orm-extension).[^POS-97499]
3. If the project needs it, the command writes [a setting of the package manager](#orm-init-tells-pnpm-to-skip-the-install-script-of-esbuild).
4. It installs `@prisma/orm-postgres` with its driver, and the packages that this one requires.
5. It gets from the facade [a description](#a-facade-supports-orm-init-by-describing-what-a-new-project-needs) of what the project needs.[^POS-59755]
6. It asks whether the contract source is to be written in the Prisma Schema Language or in TypeScript, and where. If the facade supports only one language, it doesn't ask for that. If files would be replaced, it asks for [consent](#orm-init-asks-for-consent-before-it-replaces-the-config-contract-source-dbts-or-short-reference).[^POS-81420]
7. It writes the files.
8. It installs the rest, among it `prisma` itself.
9. It emits the contract.

[^POS-27244]: **POS-27244.** A flag of `orm init` that is wrong in itself must be reported before anything is installed or written. *Applies to:* Every flag. Whether the facade supports what a flag asks for, such as TypeScript, shows only after its installation.
[^POS-97499]: **POS-97499.** `orm init` must refuse a facade that isn't on Prisma's list unless its package has the keyword `prisma-orm-extension`. *Applies to:* Every facade that isn't on the list, before it is installed. If the package is there already, the command reads the keywords of the installed copy. The keyword protects from a mistake and not from an attack, because every package can state it. Without the keyword, a user can still install the facade and write the config by hand. *Why:* [Command line](../command-line.md#prisma-orm-init-sets-up-a-project-from-the-package-for-its-database)
[^POS-59755]: **POS-59755.** `orm init` must install the facade before it writes the project's files, because they come from it. *Applies to:* Every run, except with `--skip-install`: the facade must then be installed already. Only a setting of the package manager is written before the installation.
[^POS-81420]: **POS-81420.** Before `orm init` replaces the config, the contract source, `db.ts` or the short reference, the user must type the name of the project's folder, or a script must pass it with `--confirm`. *Applies to:* Every run in a project that has one of these files. `--yes` isn't enough. The settings for TypeScript and Git, `package.json` and `.env.example` need no consent. *Why:* [Command line](../command-line.md#users-consent-to-each-specific-data-loss-never-with---yes)

If neither a flag nor a schema of Prisma 7 that is to be kept names the database, the command asks for it after the check of the flags.[^POS-64228] It doesn't ask whether it may install the facade, because the user has just named it.[^POS-31513] The questions about the contract source come only after the installation, because they depend on what the facade supports.[^POS-20238]

[^POS-64228]: **POS-64228.** If neither a flag nor a Prisma 7 schema that is to be kept names the database, `orm init` must ask for it. *Applies to:* Every run in which somebody can answer, except in a Prisma 6 project, where the command stops without a question. If nobody can answer, or with `--yes`, it stops with an error that lists the missing flag.
[^POS-31513]: **POS-31513.** `orm init` must not ask whether it may install the facade, because the user has just named it. *Applies to:* Every facade, also one that isn't on Prisma's list.
[^POS-20238]: **POS-20238.** `orm init` must ask the questions about the contract source only after the facade is installed. *Applies to:* The language and the place of a new contract source, and consent to replace files. If the facade supports only one language, the command doesn't ask for it. Whether to keep a Prisma 7 schema as the contract source is asked before the installation.

Of Prisma's own packages, the command installs the versions that were released together with the running one, and not simply the latest.[^POS-95239] The commands and the application have to use [the same copy](writing-a-command.md#a-program-such-as-prisma-includes-all-commands-of-prisma-orm) of Prisma ORM's packages, so a mixture of releases would stop at the first command. A facade from somebody else has versions of its own, and the package manager chooses one.

[^POS-95239]: **POS-95239.** `orm init` must install Prisma's own packages in the versions that were released together with the running command, and not simply the latest. *Applies to:* Every package of Prisma ORM 8 that the command adds, and `prisma` itself. If the facade was built for another release and doesn't accept such a version, the command asks for the range that the facade names. If the project already lists a package that the facade requires, the command leaves this line and warns if it doesn't fit. A facade from somebody else has versions of its own, and the package manager chooses one. The packages of Prisma 7 in a project that keeps its schema stay at version 7.

With `--probe-db`, the command also connects to the database once, and checks whether the server is new enough.[^POS-24338] With `--skip-install`, it installs nothing, and doesn't emit the contract.[^POS-29023] The facade and what it requires must then be there already, and the command prints what the user has to run afterwards.

[^POS-24338]: **POS-24338.** `orm init` may connect to the database only with `--probe-db`, to check whether the server is new enough. *Applies to:* Every facade whose description has such a check.
[^POS-29023]: **POS-29023.** With `--skip-install`, `orm init` must install nothing and emit no contract, and say what the user has to run for both. *Applies to:* Every run with this flag. The facade and the packages that it requires must be installed already, and otherwise the command stops before it changes anything.

## `orm init` accepts a facade outside Prisma's list only with the keyword `prisma-orm-extension`

Prisma keeps a list of facades for which it vouches.[^POS-25946] Each has a short name, such as `postgres` or `mongodb`, and an interactive run offers them for selection.[^POS-67246] It doesn't matter who has written one that is on the list. The list says only what the command has to know before the installation, such as its name and its drivers.[^POS-49281]

[^POS-25946]: **POS-25946.** Facades for which Prisma vouches must have a short name, and any other is given to `orm init` by the full name of its package. *Applies to:* The flag `--target` of `orm init`, and the choice that the command offers. It doesn't matter who has written a facade on the list. *Why:* [Command line](../command-line.md#prisma-orm-init-sets-up-a-project-from-the-package-for-its-database)
[^POS-67246]: **POS-67246.** If somebody can answer, `orm init` must offer the facades on Prisma's list for selection. *Applies to:* Every run in which neither a flag nor a Prisma 7 schema that is to be kept names the database, with two exceptions: with `--yes`, the command stops with an error that lists the missing flag, and in a Prisma 6 project, it stops without a question. The user can also type the name of another package.
[^POS-49281]: **POS-49281.** Prisma's list of facades may contain only what `orm init` has to know before the installation. *Applies to:* The name of the facade and its short names, its drivers, and how an older Prisma schema names the database. The list has no template, and after the installation, the project is written in the same way for every facade.

Any other facade is given by the full name of its package. Somebody who wants to use SQLite may try `--target sqlite`. There is a package with this name, but it has nothing to do with Prisma. So before it installs a package that isn't on the list, the command reads its keywords, and refuses it unless `prisma-orm-extension` is one of them.[^POS-97499] This protects from a mistake, and not from an attack, because every package can state the keyword.

If the command can't read the keywords, for example because the package is in a private registry, it says so. The user then installs the package first, and runs the command again.[^POS-27508]

[^POS-27508]: **POS-27508.** If `orm init` can't read the keywords of a facade, it must say so and not install the package. *Applies to:* Every facade that isn't on Prisma's list, for example one in a private registry. The user installs the package first and runs the command again, which then reads the installed copy.

## `orm init` tells pnpm to skip the install script of esbuild

Some packages run a script when they are installed. pnpm, from version 11 on, stops an installation until the project has said for each of these packages whether its script may run. `prisma` brings such a package, esbuild, which works without its script. A new user would therefore see their first command fail, over a package that they have never heard of. So `orm init` writes into the settings of pnpm that this script is skipped.[^POS-38554]

[^POS-38554]: **POS-38554.** `orm init` must write into the settings of pnpm that the install script of esbuild is skipped. *Applies to:* pnpm from version 11 on, also with `--skip-install`, unless the project has decided on this script already or has switched pnpm's check off, in both cases in the `pnpm-workspace.yaml` that the command would change. If the command can't tell which version of pnpm is used, if the project has decided only for some versions of esbuild, or if the edit would change another value in the file, it writes nothing and warns. If it can't read the file as valid settings, it stops before it installs or writes anything.

It may write such settings because its task is to leave a project that works. No other command does this.[^POS-10562] Whoever runs `contract emit` hasn't asked for a change to their package manager. Any further setting has to be tested in the same way.[^POS-89121] Four limits apply ([ADR 352](../../../architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md)):

[^POS-10562]: **POS-10562.** Only `orm init` may write a setting of the package manager, and only one that Prisma's own packages need. *Applies to:* Every command. It writes the setting before the installation, and never as an answer to a failure, and keeps every choice that the project has already made. So far, there is one setting, for esbuild with pnpm from version 11 on. *Why:* [Command line](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves)
[^POS-89121]: **POS-89121.** Another setting of the package manager may be added to `orm init` only after a test has shown that Prisma's packages work with it. *Applies to:* Every such setting. The command must also say what it has written and how to change it, keep what the project has decided already, write the setting before the installation and never after a failure, and never allow a package's install script to run.

- The command says what it has written, and how to change it.[^POS-31791]
- It keeps every decision that the project has made already.[^POS-28161]
- It writes that a script is skipped, and never that it is allowed.[^POS-73886] It does this only for a package that Prisma brings, and that we have tested without its script. A skipped script runs no code on the user's machine, so the only risk is that the package doesn't work without it. Whether to allow a script is for the owner of the project to decide.
- It writes before the installation, and never as an answer to a failure.[^POS-53503]

[^POS-31791]: **POS-31791.** `orm init` must say which setting of the package manager it has written, and how to change it. *Applies to:* Every such setting. *Why:* [Command line](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves)
[^POS-28161]: **POS-28161.** `orm init` must keep every decision about the settings of the package manager that the project has made already. *Applies to:* Every setting that the command would write.
[^POS-73886]: **POS-73886.** `orm init` must never write that a package's install script may run, but only that it is skipped. *Applies to:* Every setting of the package manager that `orm init` writes, and only for a package that Prisma brings and that we have tested without its script. Whether to allow a script is for the owner of the project to decide. *Why:* [Command line](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves)
[^POS-53503]: **POS-53503.** `orm init` must write a setting of the package manager before the installation, and never as an answer to a failure. *Applies to:* Every such setting. With `--skip-install`, it writes the setting for the user's own installation.

## A facade supports `orm init` by describing what a new project needs

The description supplies whatever differs by database: the contract source in each language that the facade supports, `db.ts`, the example of an environment file, the text of the short reference, the drivers, and, if its author wants, the oldest supported version of the server with a check for it. It is the default export of the facade's entry point `init`.[^POS-22634]

[^POS-22634]: **POS-22634.** A facade that is to support `orm init` must describe what a new project needs, in the default export of its entry point `init`. *Applies to:* Every facade that can create a client, whoever has written it. Supporting `orm init` isn't an obligation: without this description, the command stops, and the user can still write the config by hand.

The command keeps what is the same everywhere: which files there are and where they lie, the settings for TypeScript and Git, the questions, and the output.[^POS-46760] After the installation, it treats all facades alike, whoever has written them.[^POS-17641]

[^POS-46760]: **POS-46760.** What is the same for every database must be done by `orm init` itself, and not by the facade's description. *Applies to:* Which files there are and where they lie, the settings for TypeScript and Git, the questions and the output.
[^POS-17641]: **POS-17641.** After the installation, `orm init` must treat all facades alike, whoever has written them. *Applies to:* Loading the facade's description and writing the project from it. Two things work only for facades on Prisma's list: recognizing a project that has used Prisma 6 or 7, and offering to remove the old facade when a project changes to another database.

The command could instead have contained the templates for all databases that Prisma supports. It would then work before anything is installed. But only databases that the command knows could be set up in this way, and somebody who writes the support for another one would have to wait for us. The price of the present way is that the first step is an installation, and that the command runs code from the facade. The config loads the same package a moment later ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).

## `orm init` asks for consent before it replaces the config, contract source, `db.ts` or short reference

If the config, the contract source, `db.ts` or the short reference is there already, the user has to type the name of the folder first, or a script passes it with `--confirm`[^POS-81420] ([when this flag counts](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)). The command then removes the files that it generated earlier, and writes new ones.[^POS-24295] `--yes` isn't enough, as with [a loss of data](../command-line.md#users-consent-to-each-specific-data-loss-never-with---yes).[^POS-23148] Other files are treated according to what is in them. In the settings for TypeScript and Git and in `package.json`, the command changes only what Prisma ORM needs.[^POS-25175] A `.env` file isn't touched.[^POS-17291] An existing `.env.example` is replaced without a question, and the command warns of it.[^POS-64205] This is how a team changes to another database, or from one language for the contract to the other. The command translates nothing: the team writes its models anew.[^POS-67289]

[^POS-24295]: **POS-24295.** With the user's consent, `orm init` must remove the files that it generated earlier and write new ones. *Applies to:* Every run in a project that has been set up already, for example to change to another database.
[^POS-23148]: **POS-23148.** `--yes` must never consent to a loss of data, a change of access or the replacement of files. *Applies to:* Every command. Agents and scripts pass this flag so that nothing holds up a long run, and not to permit a loss. *Why:* [Command line](../command-line.md), [Command line: Users consent to each specific data loss, never with `--yes`](../command-line.md#users-consent-to-each-specific-data-loss-never-with---yes), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-25175]: **POS-25175.** In the settings for TypeScript and Git and in `package.json`, `orm init` must change only what Prisma ORM needs. *Applies to:* Every project.
[^POS-17291]: **POS-17291.** `orm init` must never change an existing `.env` file, and may create one only if the user asks for it. *Applies to:* Every project. The user asks for it with `--write-env`, or by saying "yes" to the question. The new file has the same content as `.env.example`, with a placeholder for the address of the database. If the user asks for it and there is a `.env` already, the command leaves it as it is and warns.
[^POS-64205]: **POS-64205.** `orm init` must replace an existing `.env.example` without a question, and warn of it. *Applies to:* Every project.
[^POS-67289]: **POS-67289.** `orm init` must not translate a contract source into another language or for another database. *Applies to:* Every change to another database or language. The team writes its models anew.

## If `orm init` fails, it says what it has already changed

A flag that is wrong in itself is reported before anything is installed or written.[^POS-27244] Whether the facade supports what a flag asks for, such as TypeScript, shows only after the installation. If the first installation fails, or the package turns out not to support `orm init`, none of the project's files has been written, except perhaps [a setting of the package manager](#orm-init-tells-pnpm-to-skip-the-install-script-of-esbuild).[^POS-98495] But the package manager may have changed `package.json` and its lockfile. If the second installation fails, or the contract can't be emitted, the files are there, and a part of the work is missing.

[^POS-98495]: **POS-98495.** If the first installation fails, or `orm init` refuses to go on after it, the command must have written none of the project's files. *Applies to:* Every run, except for a setting of the package manager. The command refuses, for example, if the package doesn't support `orm init`, doesn't offer the chosen language, or can't read the Prisma 7 schema that is to be kept. The package manager may have changed `package.json` and its lockfile. If the second installation or emitting fails, the files are there.

In each of these cases, the command exits with `2`. The error says which files the command has written, removed or renamed, what it has installed as far as it knows, and what the user can do next.[^POS-22203] It doesn't try another way to install,[^POS-93682] because a failure that the package manager reports [is a failure](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves).

[^POS-22203]: **POS-22203.** If `orm init` fails, its error must say which files it has written, removed or renamed, what it has installed as far as it knows, and what the user can do next. *Applies to:* Every failure after something was changed. The command then exits with `2`. If the user cancels a question after the first installation, it exits with `3`, and says how to remove the packages. If a signal ends it, such as Ctrl+C during an installation, this information can be missing.
[^POS-93682]: **POS-93682.** After a failed installation, Prisma ORM must not try again with a check switched off, approve a script that the package manager has stopped, or take another package manager. *Applies to:* Every installation, also in `orm init`. *Why:* [Command line](../command-line.md#the-commands-neither-run-the-applications-queries-nor-install-packages-themselves)

## `orm init` can keep a Prisma 7 schema as the contract source

If the command finds the schema file of Prisma 7, and somebody can answer, it asks whether to use it.[^POS-84633] A script says so with `--from-prisma7-schema`. Without this flag, the command doesn't ask if `--yes`, `--authoring` or `--schema-path` is passed, or if `--target` names another database, and goes on as for a new project. If the schema is kept, Prisma 8 reads [this schema](../data-contract/emitting.md#prisma-8-can-use-a-prisma-7-schema-as-its-contract-source), while Prisma 7 goes on changing the database. The command first checks that Prisma 8 can read the schema.[^POS-78195] It then renames the config of Prisma 7, and points the project's scripts to Prisma 7's own command, because both versions would otherwise claim the same names.[^POS-33980] It asks for consent to all of this at once.[^POS-62799] It never changes the schema or the migrations of Prisma 7, and changes nothing in the database.[^POS-38598]

[^POS-84633]: **POS-84633.** If `orm init` finds a Prisma 7 schema and somebody can answer, it must ask whether to keep it as the contract source, and keep it only if the user agrees or passes `--from-prisma7-schema`. *Applies to:* Schemas for a database that has a facade on Prisma's list. The command doesn't ask if `--from-prisma7-schema`, `--yes`, `--authoring` or `--schema-path` is passed, or if `--target` names another database than the schema or a facade that isn't on the list. Without `--from-prisma7-schema`, it goes on as for a new project if it doesn't ask or if the user declines, and stops with an error if a flag is then missing and it can't ask for it. If the facade turns out not to read such a schema, the command warns and sets up a new project after a "yes", and stops with an error after the flag. `--yes` never agrees to keep the schema, and doesn't cancel the flag.
[^POS-78195]: **POS-78195.** Before `orm init` changes the files of a Prisma 7 project, it must check that Prisma 8 can read the schema. *Applies to:* Every run that keeps a Prisma 7 schema. The facade is installed before this check.
[^POS-33980]: **POS-33980.** In a project that keeps its Prisma 7 schema, `orm init` must rename the config of Prisma 7 and point the project's scripts to Prisma 7's own command. *Applies to:* Every run that keeps a Prisma 7 schema, because both versions would otherwise claim the same names.
[^POS-62799]: **POS-62799.** `orm init` must ask only once for consent to the changes that it makes to the Prisma 7 setup of a project. *Applies to:* Every run that keeps a Prisma 7 schema. The consent covers renaming the config, changing its import, pointing the scripts to Prisma 7's own command, and moving the packages of Prisma 7. The user types the name of the project's folder, or a script passes it with `--confirm`. The facade is installed before the question. The additions to the settings for TypeScript and Git and to `package.json` need no consent, as in every project.
[^POS-38598]: **POS-38598.** `orm init` must never change the schema or the migrations of Prisma 7. *Applies to:* Every project that has used Prisma 7.

A schema for a database that Prisma 7 didn't support, such as MongoDB, comes from Prisma 6. In such a project, the command changes nothing, and prints how the two versions can be set up beside each other.[^POS-24278] With flags, the user can still ask for a new project there, and is then warned that this breaks the commands of Prisma 6.

[^POS-24278]: **POS-24278.** In a Prisma 6 project, `orm init` must change nothing, and print how the two versions can be set up beside each other. *Applies to:* A schema for a database that Prisma 7 didn't support, such as MongoDB. With flags, the user can still ask for a new project there, and is warned that this breaks the commands of Prisma 6.

Both cases are recognized only for facades on Prisma's list,[^POS-71759] because the command recognizes the database by the provider that the old schema names.

[^POS-71759]: **POS-71759.** A project that has used Prisma 6 or 7 is recognized only for a facade on Prisma's list. *Applies to:* `orm init`, because it recognizes the database by the provider that the old schema names.
