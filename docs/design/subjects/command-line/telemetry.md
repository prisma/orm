---
type: Subject Page
title: "Telemetry"
description: "What the commands of Prisma ORM report to Prisma and what they don't, when the user is told, how a user switches the reports off, how installations are counted, and why a report can't disturb a command. For example: a report has the names of the flags, and no values. What a running application can report about its queries belongs to \"Runtime and middleware\"."
x-presents: [POS-85758]
x-belongs-to: /design/subjects/command-line.md
---

# Telemetry

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

The commands of Prisma ORM send Prisma a small report when they are run. This is called *telemetry*. We want to know how many people use Prisma ORM, which databases, extensions and versions they use, and how often it is an agent that runs a command. So we can work on what is used, and see whom it concerns when we give something up. Telemetry is on until the user switches it off.[^POS-94856] The running application isn't part of this: only the commands report.[^POS-13516]

[^POS-94856]: **POS-94856.** Telemetry must be on until the user switches it off. *Applies to:* Every command except those under `prisma telemetry`, outside CI. Whoever said "no" when `orm init` still asked has it switched off. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-13516]: **POS-13516.** Only the commands may report usage to Prisma, and never the running application. *Applies to:* Every application. What an application reports about its queries, and to whom, is up to a middleware that its team adds.

## A report contains the names of flags, and never their values

If somebody runs `prisma db update --delete User.nickname`, the report says `db update` and `delete`.[^POS-85758] This is all that a report contains:

[^POS-85758]: **POS-85758.** A report to Prisma must never contain the values of flags or other inputs of a command. *Applies to:* Every report. The names of the flags are in it. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)

- the command, and the names of its flags
- the version of Prisma ORM
- the JavaScript runtime with its version, the operating system and the kind of processor
- the package manager, and the version of TypeScript that the project's `package.json` names
- the database and information on the extensions from the config, if there is one
- the coding agent that runs the command, if it can be recognized
- the random number of the [installation](#each-installation-has-a-random-number-which-says-nothing-about-the-machine)[^POS-61510]

[^POS-61510]: **POS-61510.** A report to Prisma must contain nothing but the command, the names of its flags, versions of the tools in use, the system, the kind of database and information on the extensions in the config, the coding agent, and the number of the installation. *Applies to:* Every command. The versions are those of Prisma ORM, the JavaScript runtime, the package manager and TypeScript, and the system is the operating system and the kind of processor. The server adds the time when the report arrives. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)

When the report arrives, the server adds the time. What isn't known is reported as unknown.[^POS-16582]

[^POS-16582]: **POS-16582.** What the command can't find out for a report must be reported as unknown. *Applies to:* The package manager, the version of TypeScript, the kind of database and the coding agent, for example if no config was loaded or no agent is recognized. Without the number of the installation, for example because it couldn't be stored, no report is sent.

The values of flags are left out, and so are all other inputs of a command.[^POS-85758] A report also has no paths, no user name and no address of the computer.[^POS-69026] It has nothing of the source code, the contract or the migrations.[^POS-87155] And it doesn't say whether the command succeeded, or how long it took.[^POS-72657] Environment variables are read to find out the package manager and the agent, but their values aren't sent as they are. The one exception is `AI_AGENT`, which exists only to say the agent's name.[^POS-50568]

[^POS-69026]: **POS-69026.** A report to Prisma must contain no paths, no user name, and no name, address or other identifier of the computer. *Applies to:* Every report. The number of the installation is random, and says nothing about the computer. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-87155]: **POS-87155.** A report to Prisma must contain nothing of the source code, the contract or the migrations of a project. *Applies to:* Every report. From the config, it has only the kind of database, such as `postgres`, and information on the extensions, and not the name or the address of the database. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-72657]: **POS-72657.** A report to Prisma must not say whether the command succeeded, or how long it took. *Applies to:* Every report, because it is sent when the command starts. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-50568]: **POS-50568.** The value of an environment variable must not be sent as it is. *Applies to:* Every report. Some variables are read to find out the package manager and the agent. The one exception is `AI_AGENT`, which exists only to say the agent's name.

An agent is recognized by the environment variables that coding agents set. This doesn't find every agent. If none is found, the report says so, and we don't take this for proof that a person was there.[^POS-42322]

[^POS-42322]: **POS-42322.** A report without a coding agent must not be taken as proof that a person has run the command. *Applies to:* Every evaluation of the reports, because not every agent sets an environment variable that the command recognizes.

## Telemetry is on by default, and a notice precedes the first report

Before a command sends the first report of an installation, it prints a notice. It says that usage is reported, where the user can read what and why, and how to switch it off.[^POS-43514] The notice goes to standard error, so it can't get into the data of a command.[^POS-28281] It is the same for each command, also for `orm init`.[^POS-45195] Normally it is printed once. It appears again if the number of the installation couldn't be stored or was deleted. Without a stored number, no report is sent. The command doesn't check that anybody has seen the notice, because it would have to wait for this. So if standard error is discarded, the page for users is the place to read it.

[^POS-43514]: **POS-43514.** Before the first report of an installation, the command must print a notice that says that usage is reported, where to read what and why, and how to switch it off. *Applies to:* Every command that reports, also `orm init`. If the number of the installation can't be stored, no report is sent, and the notice appears again with the next command. It also appears again if the number was deleted. Whoever has run `prisma telemetry enable` before the first report gets no notice, because this has stored a number already. The command doesn't check that anybody has seen it. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-28281]: **POS-28281.** The notice about telemetry must go to standard error. *Applies to:* Every command that prints it.
[^POS-45195]: **POS-45195.** The notice about telemetry must be the same for every command. *Applies to:* Every command, also `orm init`. Those under `prisma telemetry` never print it.

Prisma ORM asked for permission at first, in `orm init`, and reported nothing without a "yes". But a question reaches only those who set up a project in a terminal. It never reached agents and scripts, which can't answer it, or anybody who started without `orm init`. So the numbers described only a small part of the users, and least of all the agents about whom we wanted to know. Other tools, such as Next.js and Homebrew, work with a notice as well.[^POS-93952]

[^POS-93952]: **POS-93952.** No command may ask for permission to report usage: a notice must precede the first report in place of a question. *Applies to:* Every command, also `orm init`. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)

This has a price. Somebody who would have said "no" to the question now sends one report, unless they have switched telemetry off beforehand. We accept this because they are told before it is sent, and need only one command to stop all further ones. Whoever had said "no" at the time of the question isn't asked again: that answer still counts[^POS-85295] ([ADR 223](../../../architecture%20docs/adrs/ADR%20223%20-%20CLI%20telemetry%20defaults%20to%20opt-out%20with%20a%20first-run%20notice.md)).

[^POS-85295]: **POS-85295.** Whoever said "no" when `orm init` still asked about telemetry must still have it switched off, without doing anything. *Applies to:* Every user whose stored choice comes from that time.

## `prisma telemetry disable` or an environment variable switches telemetry off

Each of these is enough:

[^POS-65219]

[^POS-65219]: **POS-65219.** `prisma telemetry disable`, `PRISMA_DISABLE_TELEMETRY=1` and `DO_NOT_TRACK=1` must each be enough to switch telemetry off. *Applies to:* Every command. `prisma telemetry disable` stores the choice for the user, and a variable counts for the environment in which it is set.

- **`prisma telemetry disable`** stores the choice in a file in the user's own config folder. `prisma telemetry enable` changes it back. `prisma telemetry status` says whether telemetry is on, why, and where the file is.[^POS-96601]
- **`PRISMA_DISABLE_TELEMETRY=1`** or **`DO_NOT_TRACK=1`** in the environment. `DO_NOT_TRACK` is a convention that several tools share. A variable counts more than the stored choice, and never changes the file.[^POS-15876] When it is gone, the stored choice applies again. On a machine on which no command has run yet, such as a new container image, a variable is the simplest way.

[^POS-96601]: **POS-96601.** `prisma telemetry status` must say whether telemetry is on, why, and in which file the choice is stored. *Applies to:* This command. It doesn't show the number of the installation.
[^POS-15876]: **POS-15876.** An environment variable that switches telemetry off must count more than the stored choice, and never change it. *Applies to:* `PRISMA_DISABLE_TELEMETRY` and `DO_NOT_TRACK`. When the variable is gone, the stored choice applies again.

The commands under `prisma telemetry` report nothing themselves.[^POS-73747] So whoever looks up the state, or switches telemetry off, sends nothing by that.

[^POS-73747]: **POS-73747.** The commands under `prisma telemetry` must report nothing themselves. *Applies to:* `prisma telemetry enable`, `disable` and `status`, so that nobody sends a report by looking up the state or switching telemetry off.

In CI, nothing is reported, and no notice is printed.[^POS-32656] The commands recognize the usual CI services by their environment variables.[^POS-51767] If a service isn't recognized, one of the two variables above helps.

[^POS-32656]: **POS-32656.** In CI, the commands must report nothing to Prisma and print no notice about it. *Applies to:* Every command, in the CI services that the commands recognize by their environment variables, unless `CI` is `false`. Such a variable doesn't count if it stands only in a `.env` file. If a service isn't recognized, `PRISMA_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` helps. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off), [What a script can rely on](what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database)
[^POS-51767]: **POS-51767.** The command line detects CI if `CI` or a variable that CI services set isn't empty, unless `CI` is `false`. *Applies to:* Every command that behaves differently in CI, such as for refs, prompts and telemetry. *Why:* [Refs](../migrations/refs.md#db-init-db-update-and-db-migrate)

The config of the project has no setting for telemetry, on purpose.[^POS-34458] It is in the repository, so whoever changed it there would decide for everybody who works on the project. The user's own file concerns only them, and never appears in a pull request.

[^POS-34458]: **POS-34458.** The config of a project must have no setting for telemetry. *Applies to:* Every project, because one member of a team would otherwise decide for all others. Each user decides for themselves. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)

## Each installation has a random number, which says nothing about the machine

To count users, we have to recognize that two reports come from the same installation. For this, the command makes a random number, a UUID, before the first report, and stores it in the same file as the choice. So an *installation* is one user on one machine, and not a project in which Prisma ORM is installed.[^POS-21106] The number isn't computed from anything on the machine, such as the address of the network card.[^POS-94760]

[^POS-21106]: **POS-21106.** Each user on a machine must be counted as one installation, whatever number of projects they have there. *Applies to:* Every report. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-94760]: **POS-94760.** The number of an installation must be random, and never computed from anything on the machine. *Applies to:* Every installation. The command makes the number before the first report, and stores it in a file in the user's own config folder. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)

A number that is computed from the machine would count more exactly, because it would survive if the file is deleted. But it would identify the machine, and a user could hardly get rid of it. We want to count installations, and not to recognize machines. So the user can delete the file and gets another number. The commands never change it by themselves, not even if telemetry is switched off and on again.[^POS-30975] With the file, the stored choice is deleted as well. Whoever wants to keep telemetry off uses `prisma telemetry disable`, and doesn't delete the file.

[^POS-30975]: **POS-30975.** The number of an installation must change only if the user deletes the file in which it is stored. *Applies to:* Every installation. The commands never change it by themselves, not even if telemetry is switched off and on again. The stored choice stands in the same file, so it is deleted as well. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)

A number for each project was rejected, too.[^POS-21106] It would count somebody with several repositories several times, and would easily be committed ([ADR 216](../../../architecture%20docs/adrs/ADR%20216%20-%20CLI%20telemetry%20installation%20ID%20is%20a%20stored%20random%20UUID%20not%20a%20system%20fingerprint.md)).

## A separate process sends the report without delaying the command

When a command starts, it starts a second process, gives it what it knows already, such as its own name, and goes on with its work. The second process finds out the rest, sends the report, and ends.[^POS-12369] The command doesn't wait for it.[^POS-12393] Whatever goes wrong there, such as a network without a connection, changes neither the output of the command nor its exit code, and the user doesn't see it.[^POS-71183] If the report can't be sent, it is lost. It is neither stored nor sent again.[^POS-61280] Tests of the commands must never start the second process.[^POS-12051]

[^POS-12369]: **POS-12369.** The command must hand the separate process only what it knows already, and that process must find out the rest of the report. *Applies to:* Every report. The command knows its own name, the names of its flags, the version of Prisma ORM, the number of the installation, and what it has loaded from the config. The separate process finds out the system, the JavaScript runtime, the package manager, the version of TypeScript and the coding agent.
[^POS-12393]: **POS-12393.** A separate process must send the report, and the command must not wait for it. *Applies to:* Every report. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-71183]: **POS-71183.** Whatever goes wrong with a report must change neither the output nor the exit code of the command, and stay invisible to the user. *Applies to:* Every report, for example if there is no network. *Why:* [Command line](../command-line.md#the-commands-send-anonymous-telemetry-which-each-user-can-switch-off)
[^POS-61280]: **POS-61280.** A report that can't be sent must be lost, and neither stored nor sent again. *Applies to:* Every report.
[^POS-12051]: **POS-12051.** Tests must never start the process that sends reports. *Applies to:* Every test that runs a command of Prisma ORM.

If the command sent the report itself, it would either have to wait for the network, or a short command would often end before the report is on its way, and be missing from the numbers.

The process starts at the beginning of the command, and not at its end.[^POS-70169] So starting it takes no extra time after the work is done, and a command that crashes is counted, too. This is also why a report can't say how the command ended. Reports of crashes would need another design, because they have to be sent before the program ends ([ADR 217](../../../architecture%20docs/adrs/ADR%20217%20-%20CLI%20telemetry%20runs%20in%20a%20detached%20subprocess%20spawned%20at%20command%20start.md)).

[^POS-70169]: **POS-70169.** The process that sends the report must start at the beginning of the command, and not at its end. *Applies to:* Every report. So a command that crashes is counted, too, and a report can't say how the command ended. Reports of crashes would need another design.

## Individual reports are visible only to the product team

Totals, such as the number of users of a database, may be shared more widely. The single reports are restricted to the product team.[^POS-87330] The code that sends the reports and the code that receives them are open source, so everybody can check what is sent.[^POS-37890]

[^POS-87330]: **POS-87330.** Only the product team may see single reports. *Applies to:* Every report. Totals, such as the number of users of a database, may be shared more widely.
[^POS-37890]: **POS-37890.** The code that sends the reports and the code that receives them must be open source. *Applies to:* Telemetry of the commands.

The page for users, [Telemetry](../../../Telemetry.md), has every field with an example, and the place of the file on each operating system.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 216: CLI telemetry installation ID is a stored random UUID, not a system fingerprint](../../../architecture%20docs/adrs/ADR%20216%20-%20CLI%20telemetry%20installation%20ID%20is%20a%20stored%20random%20UUID%20not%20a%20system%20fingerprint.md)
- [ADR 217: CLI telemetry runs in a detached subprocess spawned at command start](../../../architecture%20docs/adrs/ADR%20217%20-%20CLI%20telemetry%20runs%20in%20a%20detached%20subprocess%20spawned%20at%20command%20start.md)
- [ADR 223: CLI telemetry defaults to opt-out with a first-run notice](../../../architecture%20docs/adrs/ADR%20223%20-%20CLI%20telemetry%20defaults%20to%20opt-out%20with%20a%20first-run%20notice.md)

**Pages that aren't binding**

- [Telemetry](../../../Telemetry.md): What the commands report to Prisma and what they don't, where the preference and the installation ID are stored, how users switch telemetry off, and what Prisma does with the data.

<!-- recall:end -->
