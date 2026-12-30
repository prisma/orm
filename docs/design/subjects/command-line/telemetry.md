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

## A report contains the names of flags, and never their values

If somebody runs `prisma db update --delete User.nickname`, the report says `db update` and `delete`.[^POS-85758] This is all that a report contains:

- the command, and the names of its flags
- the version of Prisma ORM
- the JavaScript runtime with its version, the operating system and the kind of processor
- the package manager, and the version of TypeScript that the project's `package.json` names
- the database and information on the extensions from the config, if there is one
- the coding agent that runs the command, if it can be recognized
- the random number of the [installation](#each-installation-has-a-random-number-which-says-nothing-about-the-machine)[^POS-61510]

When the report arrives, the server adds the time. What isn't known is reported as unknown.[^POS-16582]

The values of flags are left out, and so are all other inputs of a command.[^POS-85758] A report also has no paths, no user name and no address of the computer.[^POS-69026] It has nothing of the source code, the contract or the migrations.[^POS-87155] And it doesn't say whether the command succeeded, or how long it took.[^POS-72657] Environment variables are read to find out the package manager and the agent, but their values aren't sent as they are. The one exception is `AI_AGENT`, which exists only to say the agent's name.[^POS-50568]

An agent is recognized by the environment variables that coding agents set. This doesn't find every agent. If none is found, the report says so, and we don't take this for proof that a person was there.[^POS-42322]

## Telemetry is on by default, and a notice precedes the first report

Before a command sends the first report of an installation, it prints a notice. It says that usage is reported, where the user can read what and why, and how to switch it off.[^POS-43514] The notice goes to standard error, so it can't get into the data of a command.[^POS-28281] It is the same for each command, also for `orm init`.[^POS-45195] Normally it is printed once. It appears again if the number of the installation couldn't be stored or was deleted. The command doesn't check that anybody has seen the notice, because it would have to wait for this. So if standard error is discarded, the page for users is the place to read it.

Prisma ORM asked for permission at first, in `orm init`, and reported nothing without a "yes". But a question reaches only those who set up a project in a terminal. It never reached agents and scripts, which can't answer it, or anybody who started without `orm init`. So the numbers described only a small part of the users, and least of all the agents about whom we wanted to know. Other tools, such as Next.js and Homebrew, work with a notice as well.[^POS-93952]

This has a price. Somebody who would have said "no" to the question now sends one report, unless they have switched telemetry off beforehand. We accept this because they are told before it is sent, and need only one command to stop all further ones. Whoever had said "no" at the time of the question isn't asked again: that answer still counts[^POS-85295] ([ADR 223](../../../architecture%20docs/adrs/ADR%20223%20-%20CLI%20telemetry%20defaults%20to%20opt-out%20with%20a%20first-run%20notice.md)).

## `prisma telemetry disable` or an environment variable switches telemetry off

Each of these is enough:

[^POS-65219]

- **`prisma telemetry disable`** stores the choice in a file in the user's own config folder. `prisma telemetry enable` changes it back. `prisma telemetry status` says whether telemetry is on, why, and where the file is.[^POS-96601]
- **`PRISMA_DISABLE_TELEMETRY=1`** or **`DO_NOT_TRACK=1`** in the environment. `DO_NOT_TRACK` is a convention that several tools share. A variable counts more than the stored choice, and never changes the file.[^POS-15876] When it is gone, the stored choice applies again. On a machine on which no command has run yet, such as a new container image, a variable is the simplest way.

The commands under `prisma telemetry` report nothing themselves.[^POS-73747] So whoever looks up the state, or switches telemetry off, sends nothing by that.

In CI, nothing is reported, and no notice is printed.[^POS-32656] The commands recognize the usual CI services by their environment variables.[^POS-51767] If a service isn't recognized, one of the two variables above helps.

The config of the project has no setting for telemetry, on purpose.[^POS-34458] It is in the repository, so whoever changed it there would decide for everybody who works on the project. The user's own file concerns only them, and never appears in a pull request.

## Each installation has a random number, which says nothing about the machine

To count users, we have to recognize that two reports come from the same installation. For this, the command makes a random number, a UUID, before the first report, and stores it in the same file as the choice. So an *installation* is one user on one machine, and not a project in which Prisma ORM is installed.[^POS-21106] The number isn't computed from anything on the machine, such as the address of the network card.[^POS-94760]

A number that is computed from the machine would count more exactly, because it would survive if the file is deleted. But it would identify the machine, and a user could hardly get rid of it. We want to count installations, and not to recognize machines. So the user can delete the file and gets another number. The commands never change it by themselves, not even if telemetry is switched off and on again.[^POS-30975] With the file, the stored choice is deleted as well. Whoever wants to keep telemetry off uses `prisma telemetry disable`, and doesn't delete the file.

A number for each project was rejected, too.[^POS-21106] It would count somebody with several repositories several times, and would easily be committed ([ADR 216](../../../architecture%20docs/adrs/ADR%20216%20-%20CLI%20telemetry%20installation%20ID%20is%20a%20stored%20random%20UUID%20not%20a%20system%20fingerprint.md)).

## A separate process sends the report without delaying the command

When a command starts, it starts a second process, gives it what it knows already, such as its own name, and goes on with its work. The second process finds out the rest, sends the report, and ends.[^POS-12369] The command doesn't wait for it.[^POS-12393] Whatever goes wrong there, such as a network without a connection, changes neither the output of the command nor its exit code, and the user doesn't see it.[^POS-71183] If the report can't be sent, it is lost. It is neither stored nor sent again.[^POS-61280]

If the command sent the report itself, it would either have to wait for the network, or a short command would often end before the report is on its way, and be missing from the numbers.

The process starts at the beginning of the command, and not at its end.[^POS-70169] So starting it takes no extra time after the work is done, and a command that crashes is counted, too. This is also why a report can't say how the command ended. Reports of crashes would need another design, because they have to be sent before the program ends ([ADR 217](../../../architecture%20docs/adrs/ADR%20217%20-%20CLI%20telemetry%20runs%20in%20a%20detached%20subprocess%20spawned%20at%20command%20start.md)).

## Individual reports are visible only to the product team

Totals, such as the number of users of a database, may be shared more widely. The single reports are restricted to the product team.[^POS-87330] The code that sends the reports and the code that receives them are open source, so everybody can check what is sent.[^POS-37890]

The page for users, [Telemetry](../../../Telemetry.md), has every field with an example, and the place of the file on each operating system.
