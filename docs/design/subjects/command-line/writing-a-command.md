---
type: Subject Page
title: "Writing a command"
description: "The rules for whoever adds a command to Prisma ORM or changes one: names and flags, questions and consent, the report for people, data for programs, exit codes, the config and the packages that it names, interruption, and commands that are given up. For example: a new question needs a flag in the same change. What a user can expect from the output belongs to \"What a script can rely on\"."
x-presents: [POS-34459]
x-belongs-to: /design/subjects/command-line.md
---

# Writing a command

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

[Command line](../command-line.md) explains the ideas behind the commands. This page has the rules that follow from them, for whoever adds a command to Prisma ORM or changes one. They exist so that all commands behave and look alike.

## Commands share a naming pattern, and flags such as `--json`

In the name of a command, the subject comes first, and then what is done or shown: `contract emit`, `db sign`, `migration graph`.[^POS-85757] The parts are separated by spaces.[^POS-75732] The first word is short, `db` and not `database`.[^POS-99452] If a subject has something of its own to work on, there is a further word, as in `migration ref set`.

- A long flag is written in small letters with hyphens, such as `--dry-run`.[^POS-65589] A flag that switches something on can be switched off with `--no-`, as in `--no-interactive`.[^POS-13456]
- Only flags that are used all the time have a short form: `-v`, `-q`, `-y`, `-h` and `-V`.[^POS-17821]
- A number is given without a unit. For a duration, the unit is in the name of the flag, as in `--timeout-ms`.[^POS-55193]
- These flags have the same meaning in all commands: `--json`, `--quiet`, `--verbose`, `--trace`, `--interactive`, `--yes`, `--color` and `--config`, and `--db` in those that connect to a database.[^POS-53389]
- A flag counts more than an environment variable that means the same.[^POS-51774]

The help of a command says what the command does, names its flags with their short forms and defaults, and shows one or two examples that can be copied.[^POS-99506] If somebody mistypes a command, the error suggests those that are written nearly the same.[^POS-37215]

## A removed command gives an error that names its replacement

A command or a flag that is Generally Available isn't removed within a major version. If another one replaces it, both work until the next major version, and the old one is marked as deprecated ([Versioning](../../../oss/versioning.md#what-stays-compatible)).[^POS-79270] After it has been removed, a user who types it, or a script that still has it, gets more than "unknown command": the error names the new form.[^POS-81037] It exits with `2`, and doesn't run the new command.[^POS-30558] It is a hint, and not a second name for the same command.

`migration apply`, for example, was replaced by `db migrate --to <contract>` before Prisma 8 was released, and its error says so.

## A command asks through the shared prompt, and each question has a flag

A command doesn't find out by itself whether it runs in a terminal. All commands ask through one shared part, and this part decides whether somebody can answer, and what happens if not.[^POS-76087] So all commands behave alike here.

A question and its flag are added in the same change.[^POS-34459] If the answer has a sensible default, the question declares it, and `--yes` accepts it.[^POS-89215] If the command fails because an input is missing, the error lists the missing flags in `meta.missingFlags`.[^POS-34231]

Many commands need no questions at all, such as `contract emit`, `db verify`, `db migrate` and `migration check`.

## A command asks for consent before it loses data or changes who can access it

[Command line](../command-line.md#users-consent-to-each-specific-data-loss-never-with---yes) explains why. Which form the consent takes depends on what is at stake:

- **Several things can be at stake,** because the plan of the command may lose more than one, or change access more than once. The command asks about each before it writes or runs anything.[^POS-18522][^POS-10944][^POS-70927] It allows the answers that fit: `--delete` accepts the loss, `--rename` or `--convert` keeps the data, and `--allow` accepts a change of access. Each flag names what it is about.[^POS-56725] In a terminal, the question has named it already, so the user only types the answer.
- **Only one thing is at stake.** The user types its name, or passes it with `--confirm`.[^POS-26728] If the command could ask, this flag counts only together with `--no-interactive` or `--yes`.[^POS-97730]

In both cases, an answer names what it is about. This can also be a whole namespace, if the contract no longer has it: `--delete` or `--rename` with its name covers its models. There is no flag that consents to whatever may be at stake, such as a `--force`.[^POS-71024] `db sign` has a flag of this name, but it consents to no loss. It signs a database although its [change policy](../migrations/changing-a-database.md) permits only migrations, and still checks the schema first.[^POS-74780]

A question about consent has to meet three conditions:

- **It says what will be lost,** item by item, or in clear words, such as "this will overwrite all generated files". A command that can't say this reports an error instead of asking.[^POS-60019]
- **A name that the user types belongs to exactly this thing,** as far as the call allows. The name of the folder does, for a new `orm init`. The name of the product or the kind of database doesn't, because the same answer would then permit a loss in every project.[^POS-66637]
- **One `--confirm` answers one question.** A command that asks twice needs two.[^POS-82959]

**Overwriting or removing the generated files of a project needs consent as well,** as when `orm init` is run again, and so does replacing the contract source, as in `contract infer`.[^POS-70798] In these cases, the commands don't ask:

- `contract infer` replaces the contract source that `orm init` has written, if it is unchanged.[^POS-11215]
- `contract print --output` replaces the file that the user has named, and `orm init` replaces an existing `.env.example`. Both warn of it.[^POS-90983] `contract print` refuses if the file is the contract source, the config or an emitted file.[^POS-39393]

**`db sign` is an exception on purpose.** It replaces the signature of a database without asking.[^POS-56644] It has checked before that the schema satisfies the contract, so the new signature can only say what is true of the database, and the report names the old one.

## The reports of all commands have the same tone, symbols, colors and levels of detail

A report goes to standard error, and is written for somebody who wants to go on with their work:[^POS-11276]

- **It is friendly, polished and short.** Symbols such as `✔`, `✖` and `⚠` are used, and no emojis.[^POS-38928] Each color has a fixed meaning: green for success, red for an error, yellow for a warning.[^POS-90775] Only `orm init` has a banner.[^POS-17449]
- **Colors and progress indicators, such as spinners, are left out where they can't be shown,** which means outside a terminal and in CI.[^POS-83663] With `--json` or `--quiet`, there is no progress either. The user can switch colors off with `NO_COLOR`, and force them with `--color`.
- **Progress is shown for work that may take long,** such as connecting to a database, and only after a tenth of a second.[^POS-56730] Otherwise it would flicker during fast work. Afterwards, the report says how long it took.
- **It has levels.** Normally it says the most important things. `--quiet` is for errors only, `--verbose` adds times and the config that was found, and `--trace` internals such as stack traces.[^POS-50336]
- **Paths normally start from the current folder,** because they are easier to read.[^POS-55797]
- **It has no secrets.** The address of a database is never shown with its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed.[^POS-97948]

A command that plans changes shows first what they are about: the target, how many operations there are, and which tables they concern. Then follows a line for each operation.[^POS-40180] The SQL is shown only if the user asks for it, with `--show-sql` or `--verbose`.[^POS-33615]

## Each command defines its output for a pipe and for `--json`

A run gives either the data lines or, with `--json`, the document with the result. Whoever writes a command defines both, beside the report:

- **Its data lines,** or, if it has none, the reason why. The definition of the command has to state one of the two.[^POS-22376]
- **Its result for `--json`,** as a type from which the published schema is written.[^POS-79007] The tests compare the real output with it.[^POS-77370] If the result contains something that another command has already, it takes over the name.[^POS-19539]

Data never goes to standard error, and nothing else to standard output.[^POS-11276] Decoration there would end up in every pipe and file that receives the output. [What a script can rely on](what-a-script-can-rely-on.md) has the rules for the content.

## A command claims an exit code of its own only if a script would act differently on it

The numbers up to `3` mean the same in all commands, and no command gives them another meaning.[^POS-38231] For what a command was asked to look for, it may claim a number from `4` to `99`. It declares the number in its definition, and explains it in its help or in the README.[^POS-47716]

- **Every other failure exits with `2`.** A number of its own is only useful if somebody would react to it in another way.[^POS-69851]
- **The number stands for a kind of outcome,** such as "the check has found differences", and not for a single cause. Causes have codes.[^POS-68679]
- **Findings are returned as data, and never thrown as an error.**[^POS-17716] A command that has found something hasn't failed.
- **From `100` on, the numbers belong to the operating system.**[^POS-45566]

If the same kind of outcome appears in many commands, it can get a number that all share. This breaks the scripts that rely on the old number. For commands that are Generally Available, it is therefore possible only in a new major version, and the release notes have to announce it.[^POS-64520]

## Commands reach database-specific code only through the packages in the config

The commands belong to the *framework*, which knows no database. So a command imports nothing from a family, a target or the runtime.[^POS-11368] What it needs of these, it calls through the packages that the config names. Such a package normally has separate entry points for the commands, `/control`, and for the application, `/runtime`.[^POS-35739] [Databases](../databases.md) explains what a family and a target are, and [Target descriptor, adapter and driver in detail](../databases/parts.md) which part has which task ([ADR 150](../../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)). Only two lists in the commands name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release.

**If a command needs something that not every family can do,** such as drawing a schema as a tree, this is an optional ability. A family normally declares it by implementing it.[^POS-22999] The command asks through the [control client](../command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands) whether the ability is there, and never which family it is.[^POS-20470] If it is missing, the error names the ability, because another family can get it at any time. One such ability, storing contracts in the database, depends on the target as well, and some operations look for it without the client ([ADR 344](../../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md), [ADR 207](../../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).

**If the contract uses an extension that the config doesn't name,** the command says so, and which one it is.[^POS-13123]

**What two commands need is a function that both use.**[^POS-92381] The interface of a family has two kinds of functions. An *action* does what a user has asked for, such as `verify` for `db verify`, and returns a report on it. A *primitive* does one step and returns only data. An action is made up of primitives, and never calls another action.[^POS-40798] When `db migrate` compares the schema with the contract at the end, it uses the same primitive as `db verify`, and not the action. Otherwise, one request of the user would be reported as two, for example in a log ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md)).

## A command that is interrupted closes its connections before it ends

If the user presses Ctrl+C, or the system asks the command to end, running work is stopped. The command then has three seconds to close its connections.[^POS-92107] If the user presses Ctrl+C a second time, it ends at once.[^POS-67072]

## A program such as `prisma` includes all commands of Prisma ORM

Prisma ORM doesn't publish a program of its own.[^POS-93628] `prisma` is developed in another repository, and includes the set of commands. Another program can include it, too, but only the whole of it.[^POS-37876] So the code of a command says neither where the command stands in the program nor how the program is called.[^POS-15383] If an error names a command to run, the name of the program is filled in when the error is shown.[^POS-45951]

`prisma` needs the packages with the commands in one exact version.[^POS-31848] If the application lists the same version, a package manager normally installs one copy for both. If `prisma` has a copy of its own beside the application's, it refuses the commands of Prisma ORM, also if both copies have the same version.[^POS-92231] The config is made with the application's copy, and Prisma ORM doesn't recognize the values that another copy of it has made. In addition, a newer copy could write files that the older one can't read. The error names both copies and says how to get to a single one. Usually this means to install `prisma` in the project, and to update it together with the other packages ([ADR 329](../../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md), [Packages and layering](../packages-and-layering.md)).
