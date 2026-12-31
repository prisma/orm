---
type: Subject Page
title: "Command line"
description: "What all commands have in common: input, output, questions to the user, exit codes. Also `init`. For example: no command approves a build script for the user. A rule on the commands for one subject belongs to that subject."
x-belongs-to: /design/overview.md
---

# Command line

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The command line is the entry point for users to the tools of Prisma ORM. It wraps emitting a contract, creating, verifying and signing a database, and working with migrations. This section explains the design. The [CLI Style Guide](../../CLI%20Style%20Guide.md) has the rules for how commands behave and look, and [CLI](../../architecture%20docs/subsystems/11.%20CLI.md) describes how the command line is built.

## The design

**What it is responsible for:**

- It runs the operations of the control plane that a developer starts: emitting contracts, creating, verifying and signing databases, planning and applying migrations, and setting up a project.
- It offers the same operations to programs. Build tools, CI scripts and authors of extensions can drive them without starting another process, and get typed results instead of text to parse. They can rely on this interface: it is stable.
- It is the bridge between the files that an author has, such as `contract.json` and the migrations, and the databases.

**What it is not for.** It executes no queries, which belongs to the [runtime](runtime-and-middleware.md), and renders none for a database, which belongs to the [adapter](databases.md). It invokes other subsystems and doesn't own them. It belongs to the framework, so it knows no database, and imports neither a family nor a runtime. It reads the config and calls what the family provides. What is specific to a target reaches it in this way. The only place that names databases is a short list of the packages for which Prisma vouches, from which `init` offers a choice.

**How it reaches users.** There is one command, `prisma`, and it is built in a repository of its own. This repository publishes no command, only the family of ORM commands, which `prisma` includes as a whole. So no ORM command knows under which name it is called, and other tools can include the family in the same way. The command and the application have to use the same copy of our packages, because two copies could disagree ([ADR 329](../../architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md)).

### Principles

- **Human-first in a terminal, and parseable for programs.** Output is made for people first. CI and agents get output that is deterministic and that they can parse, whenever they ask for it.
- **Behavior is deterministic:** stable exit codes, structured error codes, and schemas for JSON.
- **Every error explains itself.** It tells the user why it happened, and what to do next, if there is something that they would do there.
- **No question without an equivalent flag.** A command that needs an input which only a prompt can give is broken wherever nobody can answer it.
- **Consent to a loss is given by name,** and never by accepting defaults. Agents and scripts routinely pass `--yes`, so skipping questions must not mean agreeing to destroy something. Naming the thing also avoids agreeing to the right operation on the wrong database.
- **Boundaries are respected:** between the migration plane and the runtime plane, and between what all databases share and what one of them needs.
- **Minimal ceremony.** Color and symbols are used tastefully, and only `init`, the first experience of a new user, has a banner.

## More rules

- **`prisma orm init` gets everything that differs by database from the package of that database,** and the command line holds no templates ([ADR 325](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).
- **An install that fails is reported as failed.** No command works around the package manager ([ADR 323](../../architecture%20docs/adrs/ADR%20323%20-%20Prisma%208%20is%20not%20a%20package%20manager%20and%20does%20not%20second-guess%20one.md)).

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Telemetry](command-line/telemetry.md): What the commands report to us, and how users switch it off. For example: there is no toggle for a project.

**ADR**

- [ADR 323: Prisma 8 is not a package manager and does not second-guess one](../../architecture%20docs/adrs/ADR%20323%20-%20Prisma%208%20is%20not%20a%20package%20manager%20and%20does%20not%20second-guess%20one.md): If the package manager says that an install failed, it failed. No command ignores the error, switches a check off, approves a build script or tries another package manager. Use the package manager's own command, such as `pnpm approve-builds`. Only `prisma orm init` may write package manager settings, before it installs. Our packages carry no dependency with a build script, except `prisma`.
- [ADR 325: `init` gets everything about a database from its facade](../../architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md): `prisma orm init` installs the package for the chosen database first, and gets from its `init` entry point all that differs by database: starter contract, `db.ts`, drivers and more. The command line holds no templates. Any package can be named, but one outside our short list needs the keyword `prisma-orm-extension`. Our packages are installed at versions that fit the running one.
- [ADR 352: `init` writes the package manager settings its packages need](../../architecture%20docs/adrs/ADR%20352%20-%20init%20writes%20the%20package%20manager%20settings%20its%20packages%20need.md): Before it installs, `prisma orm init` may write the package manager settings that its packages need, and says so. No other command does. Today it tells pnpm 11 and later to skip esbuild's build script. It never allows a script to run, and never replaces a choice of the project. If an install fails, `init` reports it and works around nothing.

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
